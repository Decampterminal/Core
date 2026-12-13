import test from "node:test";
import assert from "node:assert/strict";
import {sign} from "node:crypto";
import {createRoom,signable} from "../room.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

const request=(requestId,wallet="a")=>({requestId,wallet,body:"example message"});
function queue({ledger,keys},input) {
  const {wallet,requestId,event}=ledger.preparePost(input);
  const signature=sign(null,Buffer.from(signable(event)),keys[wallet].privateKey).toString("base64");
  return ledger.queuePost({wallet,requestId,signature}).event;
}
function checkStatus(ledger,wallet,expected) {
  const state=ledger.creditStatus(wallet);
  assert.ok(Object.isFrozen(state));
  assert.deepEqual(state,{...ledger.walletStats(wallet),...expected,canPost:expected.available>0n});
  assert.equal(state.balance,state.charged-state.used);
  assert.equal(state.available,state.balance-state.queued-state.reserved);
  assert.equal(state.canPost,ledger.nextTicket(wallet)!==null);
  return state;
}

test("a quote follows immutable integer pricing and cannot create a credit, hold or WAL allocation",t=>{
  const {open,sql}=disk(t);
  const {ledger,policy,payment}=open();
  const before=ledger.journalHead;
  const [r]=payment("a",3n);
  const rules=ledger.creditRules;
  assert.deepEqual(rules,{mint:policy.mint,version:policy.version,unitPrice:5n,walPerCredit:10n,
    postCost:1n,deleteCost:0n,deleteRefund:0n});
  assert.throws(()=>{rules.unitPrice=1n;},TypeError);
  policy.unitPrice=1n;
  const quote=ledger.quoteCredits(15n);
  assert.ok(Object.isFrozen(quote));
  assert.deepEqual(quote,{mint:policy.mint,version:policy.version,netTokens:15n,quantity:3n,requiredWal:30n});
  assert.equal(ledger.walRequirement(r).requiredWal,quote.requiredWal);
  assert.equal(ledger.depositReceipt(r),null);
  assert.equal(ledger.pledgedWal,0n);
  assert.equal(ledger.journalHead,before);
  checkStatus(ledger,"a",{charged:0n,balance:0n,reserved:0n,queued:0n,available:0n});
  for(const table of ["room_log","room_deposits","room_ticket_spends","room_wal_reserves","room_outbox"])
    assert.equal(sql(db=>db.prepare("SELECT count(*) AS n FROM "+table).get().n),0);
});

test("invalid quantities, remainders and overflow fail identically before a quote or a grant",()=>{
  const {ledger,ports,policy,payment}=fixture();
  const [r,f]=payment("a",1n);
  const max=BigInt(Number.MAX_SAFE_INTEGER);
  for(const amount of [undefined,null,true,0n,-5n,1n,6n,15,15.5,"15",NaN,Infinity,(1n<<64n)+4n,(max+1n)*5n]) {
    const bad={...r,netTokens:amount};
    assert.throws(()=>ledger.quoteCredits(amount),/deposit|too large/);
    assert.throws(()=>ledger.walRequirement(bad),/deposit|too large/);
    assert.throws(()=>ledger.previewActivation(bad,f),/deposit|too large/);
    assert.throws(()=>ledger.activate(bad,f),/deposit|too large/);
  }
  assert.equal(ledger.quoteCredits(max*5n).requiredWal,max*10n);
  const large=createRoom({...policy,walPerCredit:(1n<<64n)-1n},ports);
  assert.throws(()=>large.quoteCredits(10n),/WAL requirement/);
  assert.throws(()=>large.activate({...r,netTokens:10n},f),/WAL requirement/);
  assert.equal(ledger.balance("a"),0n);
  ledger.close();large.close();
});

test("separate grants keep exact wallet totals above the safe integer limit through holds and recovery",t=>{
  const {open}=disk(t);
  const ctx=open(),{ledger,pay,payment,submit}=ctx;
  const max=BigInt(Number.MAX_SAFE_INTEGER);
  pay("a",max);
  const event=queue(ctx,request("one"));
  const extra=payment("a",2n,{grant:"second",instructionIndex:1,requestId:"top-up-2"},{id:"fund-2"});
  const preview=ledger.previewActivation(...extra);
  assert.equal(preview.balanceAfter,max+2n);
  assert.equal(preview.delta,2n);
  ledger.activate(...extra);
  checkStatus(ledger,"a",{charged:max+2n,queued:1n,reserved:0n,balance:max+2n,available:max+1n});
  submit(event);
  const restored=open(ledger.journalHead).ledger;
  checkStatus(restored,"a",{charged:max+2n,used:1n,queued:0n,reserved:0n,balance:max+1n,available:max+1n});
  assert.equal(restored.previewActivation(...extra).delta,0n);
  assert.deepEqual(restored.walletHistory("a").entries.map(e=>e.balanceAfter),[max+1n,max+2n,max]);
});

test("even a permissive proof adapter cannot issue credits for an unfinalized or missing deposit",t=>{
  const {open}=disk(t);
  const {ledger,payment,ports}=open();
  const [r,f]=payment("a",2n);
  const before=ledger.journalHead;
  let settlementCalls=0;
  ports.finalizedDeposit=proof=>proof??r;
  ports.settledWal=proof=>{settlementCalls++;return proof;};
  const missing={...r};
  delete missing.finalized;
  for(const invalid of [null,undefined,missing,...[false,undefined,1,"true",null].map(finalized=>({...r,finalized}))]) {
    assert.throws(()=>ledger.depositReceipt(invalid),/invalid deposit/);
    assert.throws(()=>ledger.walRequirement(invalid),/invalid deposit/);
    assert.throws(()=>ledger.previewActivation(invalid,f),/invalid deposit/);
    assert.throws(()=>ledger.activate(invalid,f),/invalid deposit/);
  }
  assert.equal(settlementCalls,0);
  assert.equal(ledger.journalHead,before);
  assert.equal(ledger.pledgedWal,0n);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.activate(r,f).quantity,2n);
});

test("funding preview rechecks coverage and duplicate receipts project zero even after deletion",t=>{
  const {open}=disk(t);
  const {ledger,payment,submit,make}=open();
  const [r,f]=payment("a",2n,{},{amount:28n},{lockedWal:23n});
  const before=ledger.journalHead;
  const preview=ledger.previewActivation(r,f);
  assert.deepEqual(preview,{wallet:"a",grant:r.grant,quantity:2n,requiredWal:20n,alreadyIssued:false,delta:2n,balanceAfter:2n});
  assert.ok(Object.isFrozen(preview));
  assert.equal(ledger.journalHead,before);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.walReserve("a",r.grant),null);
  f.reserveProof.lockedWal=19n;
  assert.throws(()=>ledger.activate(r,f),/unfunded/);
  assert.throws(()=>ledger.previewActivation(r,f),/unfunded/);
  assert.equal(ledger.journalHead,before);
  f.reserveProof.lockedWal=23n;
  const grant=ledger.activate(r,f);
  assert.equal(ledger.pledgedWal,20n);
  const id=submit(make("a",0));
  submit(make("a",0,id,"delete"));
  const head=ledger.journalHead;
  assert.deepEqual(ledger.previewActivation(r,f),{...preview,alreadyIssued:true,delta:0n,balanceAfter:1n});
  assert.equal(ledger.activate(r,f),grant);
  assert.equal(ledger.journalHead,head);
  assert.deepEqual(ledger.walletHistory("a").entries.map(e=>e.delta),[0n,-1n,2n]);
  const duplicate=payment("b",2n,{},{id:f.id});
  assert.throws(()=>ledger.previewActivation(...duplicate),/funding already used/);
  assert.equal(ledger.balance("b"),0n);
});

test("draft and signed holds reduce available credits only, then one confirmed post costs one",()=>{
  const ctx=fixture(),{ledger,pay,submit,make}=ctx;
  pay("a",2n);pay("b",1n);
  const draft=ledger.preparePost(request("first"));
  const second=queue(ctx,request("second"));
  const pending=checkStatus(ledger,"a",{balance:2n,used:0n,reserved:1n,queued:1n,available:0n});
  checkStatus(ledger,"b",{balance:1n,reserved:0n,queued:0n,available:1n});
  assert.throws(()=>ledger.preparePost(request("third")),/no available/);
  assert.throws(()=>ledger.cancelPost(request("second")),/signed/);
  for (const invalid of [{stored:false},{quorum:false},{index:42}]) assert.throws(()=>submit(second,invalid),/order/);
  assert.equal(ledger.walletHistory("a").entries.length,1);
  assert.deepEqual(ledger.creditStatus("a"),pending);
  assert.equal(ledger.cancelPost(draft),true);
  checkStatus(ledger,"a",{balance:2n,reserved:0n,queued:1n,available:1n});
  const id=submit(second);
  assert.equal(submit(second),id);
  checkStatus(ledger,"a",{balance:1n,used:1n,reserved:0n,queued:0n,available:1n});
  const del=make("a",1,id,"delete");
  assert.equal(submit(del),submit(del));
  assert.equal(submit(second),id);
  checkStatus(ledger,"a",{balance:1n,used:1n,deleted:1n,reserved:0n,queued:0n,available:1n});
  assert.equal(ledger.waiting,0);
  assert.equal(ledger.nextTicket("a").slot,0);
  ledger.close();
});

test("missing order evidence cannot spend or delete even if a verifier returns true",()=>{
  const {ledger,pay,ports,make,submit}=fixture();
  pay("a",1n);
  const post=make("a",0);
  ports.verifyOrder=()=>true;
  for(const proof of [undefined,null]) assert.throws(()=>ledger.accept(post,proof),/order/);
  assert.equal(ledger.balance("a"),1n);
  const id=submit(post);
  assert.equal(ledger.accept(post),id);
  const deletion=make("a",0,id,"delete");
  assert.throws(()=>ledger.accept(deletion,null),/order/);
  assert.equal(ledger.waiting,1);
  submit(deletion);
  checkStatus(ledger,"a",{balance:0n,used:1n,deleted:1n,reserved:0n,queued:0n,available:0n});
  ledger.close();
});

test("SQLite holds and committed balances stay distinct after restart, failed debit and stale writers",t=>{
  const {open,sql}=disk(t);
  const a=open();
  a.pay("a",2n);
  const head=a.ledger.journalHead;
  const b=open(head);
  a.ledger.preparePost(request("first"));
  const event=queue(b,request("second"));
  const expected=checkStatus(a.ledger,"a",{balance:2n,reserved:1n,queued:1n,available:0n});
  assert.deepEqual(b.ledger.creditStatus("a"),expected);
  assert.deepEqual(open(head).ledger.creditStatus("a"),expected);
  sql(db=>db.exec("CREATE TRIGGER stop_spend AFTER INSERT ON room_ticket_spends BEGIN SELECT RAISE(ABORT,'disk error'); END;"));
  assert.throws(()=>a.submit(event),/disk error/);
  assert.equal(a.ledger.journalHead,head);
  assert.deepEqual(a.ledger.creditStatus("a"),expected);
  sql(db=>db.exec("DROP TRIGGER stop_spend"));
  a.submit(event);
  assert.throws(()=>b.ledger.creditStatus("a"),/stale journal/);
  assert.throws(()=>b.ledger.previewActivation(...b.payment("a",2n)),/stale journal/);
  const restored=open(a.ledger.journalHead);
  checkStatus(restored.ledger,"a",{balance:1n,reserved:1n,queued:0n,available:0n});
  restored.ledger.cancelPost(request("first"));
  checkStatus(a.ledger,"a",{balance:1n,reserved:0n,queued:0n,available:1n});
});

test("replay refuses a previously accepted opaque deposit if the adapter now reports it as pending",t=>{
  const {database,open}=disk(t);
  const {ledger,payment,ports,policy}=open();
  const [r,f]=payment("a",1n);
  let finalized=true;
  ports.finalizedDeposit=()=>({...r,finalized});
  ports.settledWal=()=>f;
  ledger.activate("deposit handle","funding handle");
  const expectedHead=ledger.journalHead;
  ledger.close();
  finalized=false;
  assert.throws(()=>createRoom(policy,ports,{database,expectedHead}),/invalid deposit/);
  finalized=true;
  const restored=createRoom(policy,ports,{database,expectedHead});
  assert.equal(restored.creditStatus("a").available,1n);
  restored.close();
});
