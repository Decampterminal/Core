// Local model of the shared vault. A batch has one registration, one keeper
// claim and at most one verified reward. Replay must never invoke an effect.
import {validBatchHeader,pageSize} from "./batches.mjs";
import {positiveAmount} from "./credits.mjs";
import {coversBatch} from "./reserves.mjs";
import {validId} from "./wallets.mjs";
import {batchAllocations,vaultSummary,walStatement} from "./wal-accounting.mjs";

const check=(ok,message)=>{if(!ok) throw new Error(message);};
const epoch=n=>Number.isSafeInteger(n) && n>=0;
export function openVault(policy,ports,{pages,wallets,funding,exclusive,assertCurrent,append}) {
  const {walPerCredit,maxWrite,reward,minEpochs,walChainId,walVaultId,walCoinType}=policy;
  check(coversBatch({maxWrite,reward,walPerCredit},pageSize) && epoch(minEpochs) && minEpochs>0,"unsafe policy");
  const jobs=new Map(),objects=new Set(),legacy=new Set();
  const manifests=new Map(),receipts=new Map(),paymentIds=new Set();
  const current=()=>jobs.get(manifests.size+1)?.job??null;
  const batchBudgetWal=walPerCredit*BigInt(pageSize);
  function requireBacking(number) {
    const required=BigInt(number)*batchBudgetWal;
    const backing=ports.pledgedWal();
    check(typeof backing==="bigint" && backing>=required && funding().pledgedWal>=required,
      "insufficient credit backing");
  }
  const matchesVault=receipt=>receipt.chainId===walChainId && receipt.vaultId===walVaultId &&
    receipt.coinType===walCoinType;
  let fees=0n,pending=null,registering=false;

  function registerUpload({number,digest},fee,replayProof,old=false,legacyFee=false) {
    const page=pages.batch(number),header=page?.header;
    check(header && number===jobs.size+1 && header.digest===digest,"stale batch");
    const {rows}=pages.verify(number,page);
    const allocations=batchAllocations(rows,wallets,walPerCredit);
    check(funding().pledgedWal>=BigInt(number)*batchBudgetWal,"insufficient credit backing");
    let job,active=true;
    function record(proof) {
      check(active && proof!=null,"invalid registration callback");
      active=false; // Consume before verification, even if the adapter re-enters.
      const verified={...ports.verifiedRegistration(proof)};
      const {objectId}=verified;
      check(verified.finalized===true && verified.digest===digest && validId(objectId) &&
        !objects.has(objectId) && positiveAmount(fee) && fee<=maxWrite && verified.fee===fee &&
        verified.minEpochs===minEpochs,"registration failed");
      // Previous journal formats have no fee payment ID. Preserve their
      // original hash and fee without dispatching any new transfer.
      const subject=old?{number,digest,fee}:{number,digest,fee,reward};
      const result=[number,digest,objectId,String(fee),minEpochs];
      const storagePaymentId=legacyFee?null:verified.paymentId;
      if (legacyFee) {
        check((verified.chainId===undefined && verified.vaultId===undefined && verified.coinType===undefined) ||
          matchesVault(verified),"invalid storage receipt");
      } else {
        check(matchesVault(verified) && validId(storagePaymentId) && !paymentIds.has(storagePaymentId),
          "invalid storage receipt");
        subject.storagePaymentId=storagePaymentId;
        result.push(walChainId,walVaultId,walCoinType,storagePaymentId);
      }
      if (replayProof===undefined) requireBacking(number);
      append(["upload",subject,proof],result);
      job=Object.freeze({header,objectId,fee});
      pages.lock(page);
      objects.add(objectId);
      if (storagePaymentId!==null) paymentIds.add(storagePaymentId);
      jobs.set(number,{job,storagePaymentId,allocations});
      if (old) legacy.add(number);
      fees+=fee;
    }
    if (replayProof!==undefined) record(replayProof);
    else {
      // Verify again after quoting and immediately before the external call.
      // The synchronous registration adapter must abort if record throws.
      requireBacking(number);
      assertCurrent();
      try {ports.reserveAndRegister(header,fee,minEpochs,record);}
      finally {active=false;}
    }
    check(job,"registration failed");
    return job;
  }
  const registerCurrent=exclusive(registerUpload);
  function register(certificate) {
    check(!registering,"vault busy");
    registering=true;
    try {
      assertCurrent();
      const h=Object.freeze({...ports.sealedHeader(certificate)});
      check(validBatchHeader(h,h.digest) && h.number===manifests.size+1 &&
        h.previous===(manifests.get(manifests.size)?.digest??"genesis"),"bad seal");
      const job=current();
      if (job) {
        check(job.header.digest===h.digest,"conflicting batch");
        return job;
      }
      requireBacking(h.number);
      const fee=ports.quoteWal(h);
      check(positiveAmount(fee) && fee<=maxWrite,"price out of range");
      // Quoting can race a deletion. Recheck the exact batch at the commit.
      return registerCurrent(h,fee);
    } finally {registering=false;}
  }

  function commit(paymentId) {
    const {number}=pending;
    manifests.set(number,pending);
    if (paymentId!==null) {
      receipts.set(number,paymentId);
      paymentIds.add(paymentId);
    }
    const manifest=pending;
    pending=null;
    return manifest;
  }
  function claim(number,proof,now,dispatch=false) {
    const job=current();
    check(!pending && job && job.header.number===number,"no matching registration");
    const {objectId,header}=job;
    check(proof!=null,"blob not certified for term");
    const b={...ports.verifiedBlob(objectId,proof)};
    check(b.objectId===objectId && b.blobId===header.blobId && b.size===header.size && b.deletable===false &&
      epoch(now) && epoch(b.certifiedEpoch) && b.certifiedEpoch<=now && epoch(b.endEpoch) && b.endEpoch-now>=minEpochs,
      "blob not certified for term");
    const keeper=ports.certifier(proof);
    check(validId(keeper),"missing keeper");
    // Pin the time of certification. Reopening later must not re-price the
    // claim or authorize a second payout when the original term has expired.
    if (dispatch) requireBacking(number);
    append(["reward-request",{number,now},proof],[header.digest,objectId,b.certifiedEpoch,b.endEpoch,keeper,
      String(reward),walChainId,walVaultId,walCoinType]);
    pending=Object.freeze({...header,objectId,endEpoch:b.endEpoch,keeper});
    if (reward===0n) commit(null);
  }
  function settle(number,proof) {
    check(pending && pending.number===number,"no pending reward");
    const {digest,objectId,keeper}=pending;
    check(proof!=null && typeof ports.verifiedReward==="function","reward pending");
    const r={...ports.verifiedReward(proof)};
    check(r.finalized===true && validId(r.paymentId) && !paymentIds.has(r.paymentId) &&
      matchesVault(r) &&
      r.digest===digest && r.objectId===objectId && r.keeper===keeper && r.amount===reward,
      "invalid reward receipt");
    append(["reward",{number},proof],[digest,objectId,keeper,String(reward),r.paymentId]);
    return commit(r.paymentId);
  }
  function certify(number,proof) {
    assertCurrent();
    if (manifests.has(number)) return manifests.get(number);
    const job=current();
    check(job && job.header.number===number,"no matching registration");
    const dispatch=!pending && !legacy.has(number) && reward>0n;
    if (dispatch) check(typeof ports.rewardOnce==="function" && typeof ports.verifiedReward==="function","missing reward adapter");
    if (!pending) claim(number,proof,ports.epoch(),dispatch);
    if (!pending) return manifests.get(number); // Zero-reward policy.
    // Dispatch only from the call which committed a fresh claim. Timeout,
    // re-entry, restart and a missing receipt all take the read-only path.
    const {digest,keeper,objectId}=pending;
    const receipt=dispatch?ports.rewardOnce(digest,keeper,reward,objectId):ports.rewardReceipt?.(digest);
    return settle(number,receipt);
  }
  function confirmReward(number,receipt) {
    assertCurrent();
    return manifests.get(number)??settle(number,receipt);
  }
  function payment(number) {
    assertCurrent();
    const job=jobs.get(number)?.job;
    if (!job) return null;
    const manifest=manifests.get(number);
    const claim=pending?.number===number?pending:null;
    const state=manifest?"settled":claim?"pending":legacy.has(number)?"unverified":"registered";
    return Object.freeze({number,digest:job.header.digest,objectId:job.objectId,state,fee:job.fee,
      keeper:(manifest??claim)?.keeper??null,reward,paymentId:receipts.get(number)??null,
      paidWal:job.fee+(manifest?reward:0n)});
  }
  function summary() {
    assertCurrent();
    return vaultSummary(funding(),walPerCredit,reward,jobs.size,manifests.size,fees,pending);
  }
  function settlement(number) {
    const item=payment(number);
    if (!item) return null;
    const {allocations,storagePaymentId}=jobs.get(number);
    const settled=item.state==="settled";
    const amounts=walStatement(batchBudgetWal,item.fee,settled?reward:0n,settled?0n:reward);
    return Object.freeze({number,state:item.state,digest:item.digest,objectId:item.objectId,keeper:item.keeper,
      storagePaymentId,rewardPaymentId:item.paymentId,budgetWal:batchBudgetWal,...amounts,allocations});
  }
  // Only the room's journal reader has access to replay.
  function replay(type,subject,proof) {
    if (type==="upload") {
      const old=!Object.hasOwn(subject,"reward");
      check(old || subject.number===manifests.size+1,"unsettled previous batch");
      registerUpload(subject,subject.fee,proof,old,!Object.hasOwn(subject,"storagePaymentId"));
    } else if (type==="reward-request") claim(subject.number,proof,subject.now);
    else if (type==="reward") settle(subject.number,proof);
    else throw Error("invalid journal command");
  }
  const vault=Object.freeze({register,certify:exclusive(certify),confirmReward:exclusive(confirmReward),
    summary:exclusive(summary),settlement:exclusive(settlement),
    payment:exclusive(payment),get current(){return current();},get paidWal(){return fees+BigInt(manifests.size)*reward;},
    manifest:n=>manifests.get(n),get latest(){return manifests.size;}});
  return {vault,replay};
}
