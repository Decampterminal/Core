import test from "node:test";
import assert from "node:assert/strict";
import {createRoom,hash} from "../room.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

function prepared(c,count=1) {
  c.pay("a",500n*BigInt(count));
  c.pay("b",500n*BigInt(count));
  c.fill(1000*count);
}
function summary(c,expected={}) {
  const s=c.vault.summary();
  assert.ok(Object.isFrozen(s));
  assert.equal(s.pledgedWal,c.ledger.pledgedWal);
  assert.equal(s.lockedWal,s.pledgedWal+s.excessLockedWal);
  assert.equal(s.pledgedWal,s.balanceWal+s.paidWal);
  assert.equal(s.allocatedWal,BigInt(s.registeredBatches)*s.batchBudgetWal);
  assert.equal(s.allocatedWal,s.paidWal+s.retainedWal+s.rewardReservedWal);
  assert.equal(s.paidWal,s.storagePaidWal+s.rewardPaidWal);
  assert.equal(s.paidWal,c.vault.paidWal);
  assert.equal(s.balanceWal,s.unusedWal+s.deletedWal+s.awaitingUploadWal+s.retainedWal+s.rewardReservedWal);
  assert.ok(s.rewardPendingWal<=s.rewardReservedWal);
  for (const [key,value] of Object.entries(expected)) assert.equal(s[key],value,key);
  return s;
}

test("only required WAL is booked, even across multiple grants above the safe number range",()=>{
  const c=fixture(),{ledger,pay,vault}=c;
  summary(c,{pledgedWal:0n,balanceWal:0n,allocatedWal:0n,registeredBatches:0});
  const max=BigInt(Number.MAX_SAFE_INTEGER),amount=max*10n;
  pay("a",max,{},{amount:amount+35n},{lockedWal:amount+13n});
  pay("a",max,{},{amount:amount+35n},{lockedWal:amount+13n});
  pay("b",1n);
  const expected=summary(c,{pledgedWal:amount+10n,balanceWal:amount+10n,unusedWal:amount+10n,
    lockedWal:amount+23n,excessLockedWal:13n,paidWal:0n});
  assert.equal(vault.settlement(1),null);
  ledger.preparePost({wallet:"a",requestId:"draft",body:"draft"});
  assert.deepEqual(summary(c),expected);
  ledger.close();
  assert.throws(()=>vault.summary(),/closed/);
  assert.throws(()=>vault.settlement(1),/closed/);
});

test("the live tickets in a batch determine exactly which wallets and locks back its storage budget",()=>{
  const c=fixture(),{ledger,pay,make,submit,fill,certify,vault}=c;
  pay("a",500n,{},{amount:5300n},{lockedWal:5100n});
  pay("a",2n,{grant:"extra",instructionIndex:1,requestId:"more"},{id:"extra-wal"});
  pay("b",500n);
  fill(1000);
  const event=make("a",0,"global 0"),id=submit(event);
  submit(make("a",0,id,"delete"));
  summary(c,{unusedWal:20n,deletedWal:10n,awaitingUploadWal:9990n,allocatedWal:0n});
  assert.throws(()=>vault.register(1),/bad seal/);
  const last=make("a",0,"replacement","post","extra");
  assert.equal(submit(last),submit(last));
  assert.equal(ledger.balance("a"),1n);
  vault.register(1);
  const registered=summary(c,{pledgedWal:10020n,excessLockedWal:100n,storagePaidWal:4000n,
    rewardPaidWal:0n,rewardReservedWal:1000n,rewardPendingWal:0n,retainedWal:5000n,
    balanceWal:6020n,unusedWal:10n,deletedWal:10n,awaitingUploadWal:0n});
  const actual=vault.settlement(1);
  assert.ok(Object.isFrozen(actual) && Object.isFrozen(actual.allocations) && actual.allocations.every(Object.isFrozen));
  const expected=[["b","tx-ix-b",500n],["a","tx-ix-a",499n],["a","extra",1n]];
  assert.deepEqual(actual.allocations,expected.map(([wallet,grant,credits])=>({
    wallet,grant,credits,wal:credits*10n,lockId:ledger.walReserve(wallet,grant).lockId
  })));
  assert.equal(actual.allocations.reduce((sum,row)=>sum+row.wal,0n),actual.budgetWal);
  assert.equal(actual.state,"registered");
  assert.equal(actual.balanceWal,6000n);
  assert.equal(actual.rewardReservedWal,1000n);
  assert.equal(actual.rewardPaymentId,null);
  assert.throws(()=>certify(1,{deletable:true}),/not certified/);
  assert.deepEqual(summary(c),registered);
  certify(1);
  const settled=vault.settlement(1);
  assert.equal(settled.state,"settled");
  assert.equal(settled.storagePaymentId,actual.storagePaymentId);
  assert.equal(settled.rewardPaymentId,vault.payment(1).paymentId);
  assert.notEqual(settled.storagePaymentId,settled.rewardPaymentId);
  assert.equal(settled.paidWal,5000n);
  assert.equal(settled.balanceWal,5000n);
  assert.equal(settled.retainedWal,5000n);
  assert.equal(settled.rewardReservedWal,0n);
  assert.equal(settled.allocations,actual.allocations);
  summary(c,{paidWal:5000n,balanceWal:5020n,deletedWal:10n,unusedWal:10n,rewardPaidWal:1000n,
    rewardReservedWal:0n,retainedWal:5000n});
  assert.equal(ledger.balance("a"),1n);
  ledger.close();
});

test("a foreign or unfinalized vault fee receipt cannot lock the page or book an expense",()=>{
  const c=fixture(),{ports,vault,ledger}=c;
  prepared(c);
  const previous=summary(c);
  const verify=ports.verifiedRegistration;
  for (const change of [{chainId:"other"},{vaultId:"0x"+hash("other")},{coinType:"other"},
    {paymentId:""},{paymentId:null},{paymentId:1},{chainId:undefined},{vaultId:undefined},{coinType:undefined},
    {paymentId:undefined},{finalized:false},{fee:4001n}]) {
    ports.verifiedRegistration=proof=>({...proof,...change});
    assert.throws(()=>vault.register(1),/invalid storage receipt|registration failed/);
    assert.equal(vault.settlement(1),null);
    assert.equal(ledger.awaitingUpload,1000);
    assert.deepEqual(summary(c),previous);
  }
  assert.deepEqual(c.calls,{writes:0,payments:0});
  ports.verifiedRegistration=verify;
  vault.register(1);
  assert.equal(c.calls.writes,1);
  assert.ok(vault.settlement(1).storagePaymentId);
  ledger.close();
});

test("backing is checked after quoting, in the registration transaction and before authorizing a reward",()=>{
  const c=fixture(),{ports,ledger,vault,certify,calls}=c;
  prepared(c);
  const backing=ports.pledgedWal,quote=ports.quoteWal,verify=ports.verifiedRegistration;
  ports.quoteWal=()=>{ports.pledgedWal=()=>9999n;return 4100n;};
  assert.throws(()=>vault.register(1),/insufficient credit backing/);
  ports.pledgedWal=backing;
  ports.quoteWal=quote;
  ports.verifiedRegistration=p=>{ports.pledgedWal=()=>0n;return verify(p);};
  assert.throws(()=>vault.register(1),/insufficient credit backing/);
  assert.equal(calls.writes,0);
  summary(c,{paidWal:0n,balanceWal:10000n});
  ports.verifiedRegistration=verify;
  ports.pledgedWal=backing;
  vault.register(1);
  ports.pledgedWal=()=>0n;
  assert.throws(()=>certify(1),/insufficient credit backing/);
  assert.equal(vault.payment(1).state,"registered");
  summary(c,{balanceWal:6000n,rewardPendingWal:0n,rewardReservedWal:1000n});
  assert.equal(calls.payments,0);
  ports.pledgedWal=backing;
  certify(1);
  summary(c,{balanceWal:5000n,rewardReservedWal:0n});
  assert.deepEqual(calls,{writes:1,payments:1});
  ledger.close();
});

test("storage and reward share one payment ID namespace and savings cannot increase the next price cap",()=>{
  const c=fixture(),{ports,vault,ledger,calls,certify}=c;
  prepared(c,2);
  ports.quoteWal=()=>1n;
  const job=vault.register(1);
  const id=vault.settlement(1).storagePaymentId;
  const send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>({...send(...args),paymentId:id});
  assert.throws(()=>certify(1),/invalid reward receipt/);
  summary(c,{rewardReservedWal:1000n,rewardPendingWal:1000n,paidWal:1n,balanceWal:19999n});
  assert.equal(vault.settlement(1).rewardPaymentId,null);
  assert.throws(()=>vault.register(2),/bad seal/);
  vault.confirmReward(1,ports.rewardReceipt(job.header.digest));
  const first=vault.settlement(1);
  assert.equal(first.retainedWal,8999n);
  assert.equal(first.paidWal,1001n);
  ports.rewardOnce=send;
  ports.quoteWal=()=>9001n;
  assert.throws(()=>vault.register(2),/price out of range/);
  ports.quoteWal=()=>9000n;
  const verify=ports.verifiedRegistration;
  for (const paymentId of [first.storagePaymentId,first.rewardPaymentId]) {
    ports.verifiedRegistration=p=>({...p,paymentId});
    assert.throws(()=>vault.register(2),/invalid storage receipt/);
  }
  assert.equal(vault.settlement(2),null);
  assert.equal(calls.writes,1);
  ports.verifiedRegistration=verify;
  vault.register(2);
  certify(2);
  assert.equal(vault.settlement(2).balanceWal,0n);
  assert.deepEqual(vault.settlement(1),first);
  summary(c,{registeredBatches:2,settledBatches:2,storagePaidWal:9001n,rewardPaidWal:2000n,
    retainedWal:8999n,balanceWal:8999n,unusedWal:0n});
  assert.deepEqual(calls,{writes:2,payments:2});
  ledger.close();
});

test("zero keeper reward and the maximum storage fee can use the full budget exactly",()=>{
  const c=fixture(undefined,undefined,{maxWrite:10000n,reward:0n});
  prepared(c);
  c.ports.quoteWal=()=>10000n;
  c.vault.register(1);
  summary(c,{paidWal:10000n,balanceWal:0n,retainedWal:0n,rewardReservedWal:0n});
  c.certify(1);
  summary(c,{paidWal:10000n,rewardPaidWal:0n,balanceWal:0n,settledBatches:1});
  assert.equal(c.vault.settlement(1).rewardPaymentId,null);
  assert.deepEqual(c.calls,{writes:1,payments:0});
  c.ledger.close();
});

test("a failed SQLite commit keeps the full budget, then a lost payout response stays reserved across recovery",t=>{
  const {open,sql}=disk(t);
  const a=open(),{vault,ledger,ports}=a;
  prepared(a);
  const head=ledger.journalHead,before=summary(a);
  sql(db=>db.exec("CREATE TRIGGER stop_fee AFTER INSERT ON room_log BEGIN SELECT RAISE(ABORT,'disk error'); END;"));
  assert.throws(()=>vault.register(1),/disk error/);
  assert.equal(ledger.journalHead,head);
  assert.deepEqual(summary(a),before);
  assert.equal(vault.settlement(1),null);
  assert.equal(a.calls.writes,0);
  sql(db=>db.exec("DROP TRIGGER stop_fee"));
  const job=vault.register(1);
  const stale=open(ledger.journalHead),send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>{send(...args);throw Error("response lost");};
  assert.throws(()=>a.certify(1),/response lost/);
  const pending=summary(a,{rewardPendingWal:1000n,rewardReservedWal:1000n,rewardPaidWal:0n,
    balanceWal:6000n,storagePaidWal:4000n,retainedWal:5000n});
  assert.equal(vault.settlement(1).state,"pending");
  assert.throws(()=>stale.vault.summary(),/stale journal/);
  assert.throws(()=>stale.vault.settlement(1),/stale journal/);
  const receipt=ports.rewardReceipt(job.header.digest);
  ledger.close();
  const b=open(ledger.journalHead);
  assert.deepEqual(summary(b),pending);
  // Reconcile the already-sent payment without quoting, testing new
  // payment capacity or invoking the keeper adapter again.
  b.ports.pledgedWal=b.ports.quoteWal=b.ports.rewardOnce=()=>assert.fail("unexpected effect");
  assert.throws(()=>b.vault.confirmReward(1,{...receipt,amount:2n}),/invalid reward/);
  assert.deepEqual(summary(b),pending);
  b.vault.confirmReward(1,receipt);
  const done=summary(b,{rewardReservedWal:0n,rewardPendingWal:0n,rewardPaidWal:1000n,
    balanceWal:5000n,paidWal:5000n,retainedWal:5000n});
  assert.equal(b.vault.settlement(1).rewardPaymentId,receipt.paymentId);
  const c=open(b.ledger.journalHead);
  assert.deepEqual(summary(c),done);
  assert.deepEqual(c.vault.settlement(1),b.vault.settlement(1));
  assert.deepEqual(c.calls,{writes:0,payments:0});
});

test("an opaque storage proof is bound to the payment ID, vault and fee on reopen without new economic effects",t=>{
  const {database,open}=disk(t);
  const c=open(),{ports,ledger,vault,policy}=c;
  prepared(c);
  let evidence;
  const register=ports.reserveAndRegister;
  ports.reserveAndRegister=(header,fee,term,record)=>register(header,fee,term,proof=>{
    evidence=proof;
    record("fee-proof");
  });
  ports.verifiedRegistration=handle=>handle==="fee-proof"?evidence:null;
  vault.register(1);
  const statement=vault.settlement(1),expectedHead=ledger.journalHead;
  ledger.close();
  const unexpected=()=>assert.fail("replay must not quote, reserve or pay");
  function restore(change) {
    return createRoom(policy,{...ports,quoteWal:unexpected,pledgedWal:unexpected,reserveAndRegister:unexpected,
      rewardOnce:unexpected,verifiedRegistration:id=>({...ports.verifiedRegistration(id),...change})},
      {database,expectedHead});
  }
  assert.throws(()=>restore({paymentId:"substitute"}),/journal integrity/);
  assert.throws(()=>restore({vaultId:"different"}),/invalid storage receipt/);
  assert.throws(()=>restore({fee:1n}),/registration failed/);
  const current=restore({});
  assert.deepEqual(current.vault.settlement(1),statement);
  assert.equal(current.vault.summary().balanceWal,6000n);
  assert.equal(current.journalHead,expectedHead);
  current.close();
});

test("previous storage records restore their original fee without inventing a payment ID or paying again",t=>{
  const {open,sql}=disk(t);
  const c=open();
  prepared(c);
  const {header,objectId,fee}=c.vault.register(1);
  c.ledger.close();
  const head=sql(db=>{
    const [last,prev]=db.prepare("SELECT * FROM room_log ORDER BY seq DESC LIMIT 2").all();
    const [type,subject,proof]=JSON.parse(last.command);
    assert.equal(type,"upload");
    delete subject.storagePaymentId;
    for (const field of ["paymentId","chainId","vaultId","coinType"]) delete proof[field];
    const command=JSON.stringify([type,subject,proof]);
    const digest=hash(JSON.stringify([prev.digest,last.seq,command,[1,header.digest,objectId,String(fee),c.policy.minEpochs]]));
    db.prepare("UPDATE room_log SET command=?,digest=? WHERE seq=?").run(command,digest,last.seq);
    db.prepare("UPDATE room_metadata SET head=? WHERE id=1").run(digest);
    return digest;
  });
  const b=open(head);
  assert.equal(b.vault.settlement(1).storagePaymentId,null);
  assert.equal(b.vault.settlement(1).state,"registered");
  summary(b,{storagePaidWal:4000n,rewardReservedWal:1000n});
  assert.equal(b.vault.register(1).objectId,objectId);
  assert.equal(b.ledger.journalHead,head);
  b.certify(1);
  summary(b,{paidWal:5000n,balanceWal:5000n});
  assert.deepEqual(b.calls,{writes:0,payments:1});
  const d=open(b.ledger.journalHead);
  assert.deepEqual(d.vault.settlement(1),b.vault.settlement(1));
  assert.deepEqual(d.calls,{writes:0,payments:0});
});
