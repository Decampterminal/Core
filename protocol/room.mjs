// Executable specification only. A caller cannot turn a v1 demo credit into a v2 ticket.
// The ports below represent finalized proofs and a quorum-ordered log, not RPC responses.
import {hash,room,validBody,validSlot,validRetryKey,signable,messageId,outgoingPosts,postSender,deletionSender} from "./messages.mjs";
import {openOutbox} from "./outbox.mjs";
import {walletIndex,validId as id} from "./wallets.mjs";
import {creditRules,creditQuantity,quoteCredits,creditChange,creditStatus} from "./credits.mjs";
import {openJournal} from "./journal.mjs";
import {depositDomain,depositKeys} from "./deposits.mjs";
import {paymentRequests} from "./payments.mjs";
import {reservePolicy,reserveRequirement,verifyReserve,reserveDigest} from "./reserves.mjs";
import {uploadQueue,pageSize,validBatchHeader,readPage,batchIndex} from "./batches.mjs";
import {openVault} from "./vault.mjs";

export {pageSize,readPage};
export {verifyBatchChain} from "./batches.mjs";
export {room,hash,signable,messageId};
export {postRequestKey} from "./messages.mjs";
const requireState=(ok,label)=>{if(!ok) throw new Error(label);};
// Only checkpoints constructed from this reducer's own verified tail can enter history().
const checkpoints=new WeakSet();
// A reader that has not yet returned a deleted pending row must refresh.
const redactedRows=new WeakSet();

// The model is a deterministic reducer for *committed* order. Candidate P2P messages
// are kept outside it until signature, storage receipts and ordering are verified.
export function createRoom(policy,ports,{database,expectedHead}={}) {
  const {mint,unitPrice,walPerCredit,version}=policy;
  requireState(id(mint) && id(version),"bad policy");
  const rules=creditRules({mint,version,unitPrice,walPerCredit});
  const domain=depositDomain(policy);
  const destination=reservePolicy(policy,pageSize);
  const wallets=walletIndex();
  const pages=uploadQueue(ports);
  let orderHead=hash(room),position=0,issued=0n,lockedWal=0n,posted=0n,deleted=0n;
  let journal,outbox,outgoing,closed=false,busy=false;
  // Proof adapters run synchronously. A nested write could otherwise reuse a slot or order.
  const exclusive=operation=>(input,proof)=>{
    requireState(!closed && !busy,"room closed or busy");
    busy=true;
    try {return operation(input,proof);}
    finally {busy=false;}
  };

  function sender(store) {
    outbox=store;
    outgoing=outgoingPosts(wallets,ports,store);
  }
  const local=method=>exclusive((input,second)=>{
    if (!outgoing) sender(openOutbox());
    const operation=()=>outgoing[method](input,second);
    return journal?journal.local(operation):operation();
  });

  const append=(command,result)=>journal?.append(command,result);
  const payments=paymentRequests(domain,rules,wallets,append);
  const paymentStatus=exclusive(input=>{
    journal?.assertCurrent();
    return payments.find(input);
  });
  const startPayment=exclusive((input,submit)=>{
    journal?.assertCurrent();
    return payments.start(input,submit);
  });
  async function payOnce(input,submit) {
    const {payment,created}=startPayment(input,submit);
    if (!created) return payment;
    // Submit outside the synchronous lock. Re-entry can only observe the
    // durable pending request, even if the first call has not resolved.
    await submit(payment);
    return paymentStatus(payment);
  }

  function inspectDeposit(receiptProof) {
    // Snapshot the verified fields before a subsequent adapter can change its inputs.
    requireState(receiptProof!=null && typeof ports.finalizedDeposit==="function","invalid deposit proof");
    const r={...ports.finalizedDeposit(receiptProof)};
    requireState(r.finalized===true && r.room===room && r.mint===mint && r.version===version &&
      id(r.wallet) && id(r.grant),"invalid deposit");
    const quantity=creditQuantity(unitPrice,r.netTokens);
    const keys=depositKeys(r,domain);
    payments.validate(keys.requestKey,r);
    const prior=wallets.existing({grant:r.grant,wallet:r.wallet,quantity,...keys});
    const requirement=reserveRequirement(destination,r,keys.depositId,quantity,walPerCredit);
    return {r,keys,prior,requirement};
  }
  function lookup(proof) {
    const deposit=inspectDeposit(proof);
    journal?.assertCurrent();
    return deposit;
  }
  function inspectFunding(receiptProof,fundingProof) {
    const {r,keys,prior,requirement}=inspectDeposit(receiptProof);
    const previousReserve=prior && wallets.walReserve(r.wallet,r.grant);
    const reserve=verifyReserve(ports,fundingProof,requirement,previousReserve);
    if (!prior) wallets.checkFunding(reserve);
    return {r,keys,prior,reserve};
  }
  function previewActivation(receiptProof,fundingProof) {
    const {r,prior,reserve}=inspectFunding(receiptProof,fundingProof);
    journal?.assertCurrent();
    const {wallet,grant}=r;
    const {quantity,requiredWal}=reserve;
    const totals=wallets.walletStats(wallet);
    const {delta,balanceAfter}=prior?{delta:0n,balanceAfter:totals.balance}:creditChange(totals,"charge",quantity);
    return Object.freeze({wallet,grant,quantity,requiredWal,alreadyIssued:!!prior,delta,balanceAfter});
  }
  function activate(receiptProof,fundingProof,format="funded") {
    const {r,keys,prior,reserve}=inspectFunding(receiptProof,fundingProof);
    if (prior) return prior;
    const {funding,quantity,settledWal,requiredWal,lockId}=reserve;
    const grant=Object.freeze({grant:r.grant,wallet:r.wallet,quantity,funding,depositId:keys.depositId});
    const credit=wallets.planCharge(grant,keys.requestKey,reserve,r.netTokens);
    // Only replay can select older formats. All formats pass the same reserve
    // checks before the durable commit or any change to spendable credit.
    if (journal) {
      const digest=reserveDigest(reserve);
      const result=[r.wallet,r.grant,String(r.netTokens),funding,String(settledWal)];
      if (format!=="charge") result.push(keys.depositId,keys.requestKey);
      if (format==="funded") result.push(digest);
      journal.append([format,receiptProof,fundingProof],result,{keys,reserve:{funding,lockId,digest}});
    }
    credit();
    payments.complete(keys.requestKey);
    issued+=requiredWal;
    lockedWal+=reserve.lockedWal;
    return grant;
  }
  const {vault,replay:replayVault}=openVault(policy,ports,{pages,wallets,exclusive,append,
    funding:()=>({pledgedWal:issued,lockedWal,posted,deleted}),
    assertCurrent() {
      requireState(!closed,"room closed");
      journal?.assertCurrent();
    }
  });

  function accept(input,orderProof,replayFormat,previewOnly=false) {
    const replaying=replayFormat!==undefined,legacy=replayFormat==="event";
    const {kind,wallet,grant,slot,value,signature,body,retryKey}=input??{};
    const e={kind,wallet,grant,slot,value,signature};
    if (retryKey!==undefined) {
      requireState(kind==="post" && validRetryKey(retryKey),"bad post request key");
      e.retryKey=retryKey;
    }
    requireState(["post","delete"].includes(e.kind) && id(e.signature) && id(e.value) &&
      id(e.wallet) && id(e.grant) && validSlot(e.slot),"bad event");
    const record=wallets.ticket(e);
    const msg=messageId(e);
    requireState(ports.verifySignature(wallet,signable(e),signature)===true,"bad signature");
    if (e.kind==="post") {
      // A redacted post must be followed by a verified delete before a seal or the end of replay.
      if (replaying && body===null) requireState(/^[a-f0-9]{64}$/.test(value),"invalid body hash");
      else requireState(validBody(body) && hash(body)===value,"invalid body");
      // Authenticate the complete retry before returning an existing result.
      // A replacement ticket is neither spent nor allowed to change the text.
      const prior=wallets.posted(wallet,retryKey);
      if (prior) {
        requireState(prior.value===value,"post request conflict");
        return prior.id;
      }
      if (record) {
        requireState(record.id===msg,"ticket already spent");
        return record.id;
      }
    } else {
      requireState(body==null && record && record.id===e.value,"wrong delete target");
      if (record.deleted) return msg;
      requireState(pages.has(record.id),"batch sealed for upload");
    }
    if (previewOnly) return {index:position+1,parent:orderHead,id:msg};
    requireState(orderProof!=null && ports.verifyOrder(orderProof,position+1,msg,orderHead,signature)===true,"missing order or storage proof");
    const post=kind==="post";
    if (replaying && !post) requireState(body===null && pages.get(value)[3]===null,"unredacted delete");
    const row=post?Object.freeze(retryKey===undefined?[wallet,grant,slot,body,signature]:
      [wallet,grant,slot,body,signature,retryKey]):null;
    // Old journals committed full pages at the 1,000th post. New journals
    // bind page bytes only at registration, so interim bodies can be redacted.
    const preview=post && (!replaying || legacy)?pages.preview(row):null;
    const ticket=post?{wallet,grant,slot,messageId:msg,retryKey}:null;
    const result=[position+1,msg];
    if (legacy) result.push(preview?.header.digest??null);
    const commit=wallets.planEvent(e,post?msg:value,position+1);
    const journalRow=journal?.append([replayFormat??"message",e,orderProof],result,
      {body:post?body:null,redactSeq:record?.journalRow,ticket});
    if (post && !journal) outbox?.retire(ticket);
    commit(journalRow);
    position++;
    orderHead=hash(JSON.stringify([orderHead,position,msg]));
    if (!post) {
      deleted++;
      redactedRows.add(pages.get(value));
      pages.remove(value);
    } else {
      posted++;
      pages.add(msg,row,preview);
      if (legacy && preview) pages.lock(preview);
    }
    return msg;
  }
  requireState(database!==undefined || expectedHead===undefined,"missing journal database");
  if (database!==undefined) {
    const seed=hash(JSON.stringify(["wallet-journal/v1",room,mint,version,String(unitPrice),String(walPerCredit)]));
    journal=openJournal(database,seed,expectedHead);
    try {
      journal.replay(([type,subject,proof],body)=>{
        if (["funded","deposit","charge"].includes(type) && body===null) activate(subject,proof,type);
        else if (type==="payment" && proof===null && body===null) payments.start(subject,null,true);
        else if (type==="event" || type==="message") accept({...subject,body},proof,type);
        else if (proof!=null && body===null) replayVault(type,subject,proof);
        else throw Error("invalid journal command");
      },store=>{
        pages.validate();
        sender(store);
        outgoing.validate();
      });
    } catch (error) {
      journal.close();
      throw error;
    }
  }
  const prepareDelete=exclusive(({wallet,messageId,grant,slot}={},signature)=>{
    journal?.assertCurrent();
    const original=wallets.message(wallet,messageId);
    requireState(original && (grant===undefined || original.grant===grant) &&
      (slot===undefined || Object.is(original.slot,slot)),"wrong delete target");
    const receipt=wallets.ticketReceipt({wallet,grant:original.grant,slot:original.slot});
    const state=original.deleted?"deleted":pages.has(messageId)?"deletable":"locked";
    if (state!=="deletable") return Object.freeze({...receipt,state,event:null});
    const event={kind:"delete",wallet,grant:original.grant,slot:original.slot,value:messageId};
    if (signature!==undefined) {
      requireState(id(signature) && ports.verifySignature(wallet,signable(event),signature)===true,"bad signature");
      event.signature=signature;
    }
    return Object.freeze({...receipt,state,event:Object.freeze(event)});
  });
  const posts={preparePost:local("preparePost"),queuePost:local("queuePost"),
    postStatus:local("postStatus"),accept:exclusive(accept),prepareDelete};
  return {
    vault,payOnce,paymentStatus,...posts,sendPost:postSender(posts),deletePost:deletionSender(posts),activate:exclusive(activate),
    creditRules:rules,quoteCredits:netTokens=>quoteCredits(rules,netTokens),
    previewActivation:exclusive(previewActivation),
    creditStatus:exclusive(wallet=>{
      const totals=wallets.walletStats(wallet);
      const counts=outbox?.counts(wallet);
      // A hold can change without advancing the journal. Read live counts,
      // then check the head before combining them with this instance's totals.
      journal?.assertCurrent();
      return creditStatus(totals,counts);
    }),
    depositReceipt:exclusive(proof=>lookup(proof).prior),
    walRequirement:exclusive(proof=>lookup(proof).requirement),
    walReserve:wallets.walReserve,
    balance:wallet=>wallets.walletStats(wallet).balance,
    walletStats:wallets.walletStats,grantStats:wallets.grantStats,
    walletHistory:wallets.walletHistory,ticketReceipt:wallets.ticketReceipt,
    cancelPost:local("cancelPost"),pendingPosts:local("pendingPosts"),
    nextTicket(wallet) {
      if (!closed) journal?.assertCurrent();
      return wallets.nextTicket(wallet,outbox?.skipHeld);
    },
    get journalHead(){return journal?.head??null;},
    close(){
      requireState(!busy,"room busy");
      if (!closed) {
        outbox?.close();
        journal?.close();
      }
      closed=true;
    },
    proposal:exclusive(input=>{journal?.assertCurrent();return accept(input,null,undefined,true);}),
    get orderHead(){return orderHead;},
    get position(){return position;},
    get waiting(){return pages.waiting;},
    get awaitingUpload(){return pages.awaitingUpload;},
    get pledgedWal(){return issued;},
    get latest(){return pages.latest;},
    batchStatus:exclusive(()=>{journal?.assertCurrent();return pages.status();}),
    verifyBatch:exclusive((number,candidate)=>{
      journal?.assertCurrent();
      const verified=pages.verify(number,candidate);
      journal?.assertCurrent();
      return verified;
    }),
    batch(n) {
      requireState(!busy,"room busy");
      busy=true;
      try {
        if (!closed) journal?.assertCurrent();
        return pages.batch(n);
      } finally {busy=false;}
    },
    snapshot(archived=0) {
      if (!closed) journal?.assertCurrent();
      const snapshot=pages.snapshot(archived);
      checkpoints.add(snapshot);
      return snapshot;
    }
  };
}

// A new reader can start at the finalized contract head without replaying all posts.
// The chain adapter must verify the checkpoint, rather than trusting the HTTP peer.
export async function archivedHistory(ports) {
  const receipt=await ports.finalizedHead();
  const head=receipt===null?null:Object.freeze({...receipt});
  requireState(head===null || validBatchHeader(head,head.digest),"invalid chain head");
  const snapshot=Object.freeze({head,tail:Object.freeze([])});
  checkpoints.add(snapshot);
  return history(snapshot,ports);
}

// Snapshot the finalized head and the ordered, not-yet-archived tail at the same
// checkpoint. A failed fetch must not advance the cursor. Return newest first.
export function history(checkpoint,ports) {
  requireState(checkpoints.has(checkpoint),"unverified tail");
  const {head,tail}=checkpoint;
  let number=head?.number??0,digest=head?.digest??null;
  requireState(Number.isSafeInteger(number) && number>=0 && (number===0?digest===null:id(digest)) &&
    Array.isArray(tail),"bad checkpoint");
  let buffer=tail.slice().reverse(),reading=false;
  // Index the complete local tail. One displayed window can include only
  // part of an archive page, but the whole page must be disjoint first.
  const include=batchIndex();
  if (number>0) include(tail);
  return async function next() {
    requireState(!reading,"read in progress");
    reading=true;
    try {
      let rows=buffer,page;
      if (rows.length<pageSize && number>0) {
        const h=Object.freeze({...await ports.manifest(number)});
        const locator=id(h.objectId) || (Number.isSafeInteger(h.objectId) && h.objectId>0);
        requireState(h.number===number && validBatchHeader(h,digest) && locator &&
          (head.number!==number || head.objectId===undefined || head.objectId===h.objectId),"manifest discontinuity");
        const bytes=await ports.readObject(h.objectId);
        page=readPage(h,bytes,digest,ports);
        rows=rows.concat(page.rows.slice().reverse());
      }
      const window=rows.slice(0,pageSize);
      requireState(!window.some(row=>redactedRows.has(row)),"snapshot contains a deleted message");
      if (page) {
        include(page.rows);
        number--;
        digest=page.previous;
      }
      buffer=rows.slice(window.length);
      return window;
    } finally {reading=false;}
  };
}
