import test from "node:test";
import assert from "node:assert/strict";
import {sign} from "node:crypto";
import {messageId,signable} from "../room.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

const request=(requestId,body="same text",wallet="a")=>({wallet,requestId,body});
const signed=({keys},draft)=>({
  wallet:draft.wallet,requestId:draft.requestId,
  signature:sign(null,Buffer.from(signable(draft.event)),keys[draft.wallet].privateKey).toString("base64")
});

test("separate messages with equal bodies get different tickets and can confirm in reverse order",()=>{
  const context=fixture(),{ledger,pay,submit}=context;
  pay("a",2n);
  const one=ledger.preparePost(request("one"));
  const two=ledger.preparePost(request("two"));
  assert.ok(Object.isFrozen(one) && Object.isFrozen(one.event));
  assert.equal(one.state,"reserved");
  assert.deepEqual([one.slot,two.slot],[0,1]);
  assert.notEqual(one.messageId,two.messageId);
  assert.equal(one.messageId,messageId(one.event));
  assert.deepEqual(ledger.preparePost(request("one")),one);
  assert.throws(()=>ledger.preparePost(request("one","changed")),/request conflict/);
  assert.throws(()=>ledger.preparePost(request("three")),/no available ticket/);
  assert.equal(ledger.nextTicket("a"),null);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(ledger.waiting,0);
  const first=ledger.queuePost(signed(context,one)),second=ledger.queuePost(signed(context,two));
  assert.deepEqual(ledger.queuePost(signed(context,one)),first);
  assert.equal(first.state,"queued");
  assert.equal(ledger.ticketReceipt(first),null);
  assert.deepEqual(ledger.pendingPosts("a"),[first,second]);
  assert.equal(ledger.position,0);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(submit(second.event),two.messageId);
  assert.equal(submit(first.event),one.messageId);
  assert.equal(submit(first.event),one.messageId);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.walletStats("a").used,2n);
  assert.deepEqual(ledger.pendingPosts("a"),[]);
  const receipt=ledger.ticketReceipt(first);
  assert.ok(Object.isFrozen(receipt));
  assert.equal(receipt.messageId,first.messageId);
  assert.equal(receipt.position,2);
  assert.equal(ledger.ticketReceipt(second).position,1);
  assert.equal(ledger.ticketReceipt({...first,wallet:"b"}),null);
  const retry=ledger.preparePost(request("one"));
  assert.equal(retry.state,"confirmed");
  assert.equal(retry.event,null);
  assert.equal(retry.messageId,first.messageId);
  ledger.close();
});

test("only unsigned drafts release holds, across multiple grants and independent wallets",()=>{
  const context=fixture(),{ledger,pay}=context;
  assert.throws(()=>ledger.preparePost(request("one")),/no available ticket/);
  pay("a",1n);pay("b",1n);
  pay("a",2n,{grant:"extra",instructionIndex:1,requestId:"extra"},{id:"fund-extra"});
  const a=ledger.preparePost(request("one")),b=ledger.preparePost(request("one","same text","b"));
  const c=ledger.preparePost(request("two"));
  assert.deepEqual([a.slot,b.slot,c.slot],[0,0,0]);
  assert.deepEqual([a.grant,b.grant,c.grant],["tx-ix-a","tx-ix-b","extra"]);
  assert.deepEqual(ledger.pendingPosts("b"),[b]);
  assert.equal(ledger.nextTicket("a").slot,1);
  assert.throws(()=>ledger.queuePost({...signed(context,b),wallet:"a"}),/signature/);
  assert.equal(ledger.postStatus("a","one").state,"reserved");
  assert.equal(ledger.cancelPost(a),true);
  assert.equal(ledger.cancelPost(a),false);
  assert.equal(ledger.postStatus("a","one"),null);
  const replacement=ledger.preparePost(request("three","replacement"));
  assert.equal(replacement.grant,a.grant);
  assert.throws(()=>ledger.queuePost({...signed(context,a),requestId:"three"}),/signature/);
  ledger.queuePost(signed(context,replacement));
  assert.throws(()=>ledger.cancelPost(replacement),/signed/);
  assert.equal(ledger.balance("a"),3n);
  assert.equal(ledger.nextTicket("b"),null);
  ledger.close();
});

test("bad inputs, forged slots, missing quorum and missing storage never spend a reservation",()=>{
  const context=fixture(),{ledger,pay,make,submit}=context;
  pay("a",2n);pay("b",1n);
  for (const bad of [request(""),request("bad",""),request("bad","x".repeat(501)),request("bad","x\0y")])
    assert.throws(()=>ledger.preparePost(bad));
  assert.deepEqual(ledger.pendingPosts("a"),[]);
  const reserved=ledger.preparePost(request("m"));
  assert.throws(()=>submit(reserved.event),/event/);
  assert.throws(()=>ledger.queuePost({...reserved,signature:make("b",0).signature}),/signature/);
  const q=ledger.queuePost(signed(context,reserved));
  for (const slot of [-1,-0,2,1.5,"0",null,undefined,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>submit({...q.event,slot}),/event|ticket/);
  assert.throws(()=>submit({...q.event,slot:1}),/signature/);
  assert.throws(()=>submit({...q.event,wallet:"b"}),/ticket/);
  assert.throws(()=>submit({...q.event,body:"changed"}),/body/);
  for (const proof of [{quorum:false},{stored:false},{index:2}]) assert.throws(()=>submit(q.event,proof),/order/);
  assert.deepEqual(ledger.pendingPosts("a"),[q]);
  assert.equal(ledger.position,0);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(submit(q.event),q.messageId);
  assert.equal(ledger.balance("a"),1n);
  ledger.close();
});

test("an independently confirmed competing post wins once without silently charging a second ticket",()=>{
  const context=fixture(),{ledger,pay,make,submit}=context;
  pay("a",2n);
  const queued=ledger.queuePost(signed(context,ledger.preparePost(request("mine"))));
  const competing=make("a",0,"sent elsewhere");
  assert.throws(()=>submit(competing,{stored:false}),/order/);
  assert.equal(ledger.postStatus("a","mine").state,"queued");
  const winner=submit(competing);
  assert.equal(ledger.postStatus("a","mine").state,"conflict");
  assert.equal(ledger.preparePost(request("mine")).event,null);
  assert.equal(ledger.ticketReceipt(queued).messageId,winner);
  assert.throws(()=>submit(queued.event),/spent/);
  submit(make("a",0,winner,"delete"));
  assert.equal(ledger.postStatus("a","mine").state,"conflict");
  assert.equal(ledger.preparePost(request("another")).slot,1);
  assert.equal(ledger.balance("a"),1n);
  ledger.close();
});

test("1000 in-flight posts use distinct slots, and a failed seal preserves the last signed post for retry",()=>{
  const context=fixture(),{ledger,pay,submit,ports}=context;
  pay("a",1000n);
  const queued=[];
  for (let i=0;i<1000;i++) {
    const draft=ledger.preparePost(request("id-"+i));
    assert.equal(draft.slot,i);
    queued.push(ledger.queuePost(signed(context,draft)));
  }
  assert.equal(new Set(queued.map(q=>q.messageId)).size,1000);
  assert.equal(ledger.balance("a"),1000n);
  for (const q of queued.slice(0,999)) submit(q.event);
  const last=queued.at(-1);
  const encode=ports.encodeBlobId;
  ports.encodeBlobId=()=>{throw Error("offline");};
  assert.throws(()=>submit(last.event),/offline/);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.nextTicket("a"),null);
  assert.deepEqual(ledger.pendingPosts("a"),[last]);
  ports.encodeBlobId=encode;
  assert.equal(submit(last.event),last.messageId);
  assert.equal(submit(last.event),last.messageId);
  assert.equal(ledger.latest,1);
  assert.equal(ledger.walletStats("a").used,1000n);
  assert.equal(ledger.ticketReceipt(last).position,1000);
  assert.deepEqual(ledger.pendingPosts("a"),[]);
  ledger.close();
});

test("two connections allocate distinct tickets before confirmation and see each other's cancellations",t=>{
  const {open}=disk(t);
  const first=open();
  first.pay("a",3n);
  const second=open();
  const before=first.ledger.journalHead;
  const one=first.ledger.preparePost(request("one"));
  const two=second.ledger.preparePost(request("two"));
  assert.equal(one.slot,0);
  assert.equal(two.slot,1);
  assert.deepEqual(second.ledger.preparePost(request("one")),one);
  assert.equal(first.ledger.nextTicket("a").slot,2);
  second.ledger.cancelPost(one);
  assert.equal(first.ledger.preparePost(request("three")).slot,0);
  assert.equal(first.ledger.journalHead,before);
  const q=second.ledger.queuePost(signed(second,two));
  assert.equal(first.submit(q.event),two.messageId);
  assert.throws(()=>second.ledger.preparePost(request("outdated")),/stale/);
  const again=open(first.ledger.journalHead);
  assert.equal(again.ledger.nextTicket("a").slot,2);
  assert.equal(again.ledger.balance("a"),2n);
  assert.equal(again.ledger.postStatus("a","two").state,"confirmed");
});

test("a restart preserves unsigned and signed posts, and deletion keeps only the permanent spend and request IDs",t=>{
  const {open,sql}=disk(t);
  const first=open();
  first.pay("a",2n);
  const head=first.ledger.journalHead;
  const draft=first.ledger.preparePost(request("unsigned","still pending"));
  const initial=request("signed","redact this test body");
  const q=first.ledger.queuePost(signed(first,first.ledger.preparePost(initial)));
  first.ledger.close();
  assert.equal(first.ledger.nextTicket("a"),null);
  const second=open(head);
  assert.deepEqual(second.ledger.pendingPosts("a"),[draft,q]);
  assert.deepEqual(second.ledger.preparePost(initial),q);
  assert.equal(second.ledger.balance("a"),2n);
  const id=second.submit(q.event);
  const del=second.make("a",q.slot,id,"delete",q.grant);
  second.submit(del);
  second.ledger.close();
  const {ledger,submit,make}=open(second.ledger.journalHead);
  assert.equal(submit(q.event),id);
  submit(del);
  assert.throws(()=>submit(make("a",q.slot,"different")),/spent/);
  assert.deepEqual(ledger.pendingPosts("a"),[draft]);
  const retired=ledger.preparePost(initial);
  assert.equal(retired.state,"deleted");
  assert.equal(retired.event,null);
  assert.equal(ledger.ticketReceipt(q).deletedAt,2);
  assert.throws(()=>ledger.cancelPost(retired),/spent/);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.nextTicket("a"),null);
  assert.equal(ledger.position,2);
  sql(db=>{
    assert.equal(db.prepare("SELECT count(*) n FROM room_ticket_spends").get().n,1);
    for (const table of ["room_log","room_ticket_spends","room_outbox"]) {
      const rows=db.prepare("SELECT * FROM "+table).all();
      assert.ok(!JSON.stringify(rows).includes(initial.body));
    }
  });
});

test("transaction rollback leaves the signed event queued with no ticket debit or visible post",t=>{
  const {open,sql}=disk(t);
  const current=open(),{ledger,pay,submit}=current;
  pay("a",1n);
  const q=ledger.queuePost(signed(current,ledger.preparePost(request("retry"))));
  const head=ledger.journalHead;
  sql(db=>db.exec(`CREATE TRIGGER fail_retire AFTER UPDATE OF body ON room_outbox
    BEGIN SELECT RAISE(ABORT,'failed to retire'); END;`));
  assert.throws(()=>submit(q.event),/failed to retire/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.position,0);
  assert.equal(ledger.waiting,0);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.ticketReceipt(q),null);
  assert.deepEqual(ledger.pendingPosts("a"),[q]);
  sql(db=>{
    assert.equal(db.prepare("SELECT count(*) n FROM room_ticket_spends").get().n,0);
    db.exec("DROP TRIGGER fail_retire");
  });
  const retry=open(head);
  retry.submit(q.event);
  assert.equal(retry.ledger.balance("a"),0n);
  assert.deepEqual(retry.ledger.pendingPosts("a"),[]);
});

test("replay rejects changes to queued text or signature, missing spends and remapped tickets",t=>{
  const {open,sql}=disk(t);
  const first=open();
  first.pay("a",2n);
  const q=first.ledger.queuePost(signed(first,first.ledger.preparePost(request("pending"))));
  first.submit(first.make("a",1));
  const head=first.ledger.journalHead;
  first.ledger.close();
  const patch=(column,value)=>sql(db=>db.prepare("UPDATE room_outbox SET "+column+"=?").run(value));
  patch("body","altered");
  assert.throws(()=>open(head),/message mismatch/);
  patch("body",q.event.body);
  patch("signature","invalid");
  assert.throws(()=>open(head),/signature/);
  patch("signature",q.event.signature);
  sql(db=>db.exec("UPDATE room_ticket_spends SET slot=0"));
  assert.throws(()=>open(head),/ticket spend mismatch/);
  sql(db=>db.exec("DELETE FROM room_ticket_spends"));
  assert.throws(()=>open(head),/ticket spend mismatch/);
});

test("legacy journals rebuild unique spend records for both live and deleted posts without changing the head",t=>{
  const {open,sql}=disk(t);
  const {ledger,make,pay,submit}=open();
  pay("a",3n);
  const first=make("a",0),second=make("a",1);
  submit(make("a",0,submit(first),"delete"));
  submit(second);
  const head=ledger.journalHead;
  ledger.close();
  sql(db=>db.exec("DROP TABLE room_ticket_spends; DROP TABLE room_outbox"));
  const restored=open(head);
  assert.equal(restored.ledger.ticketReceipt(first).deletedAt,2);
  assert.equal(restored.ledger.ticketReceipt(second).position,3);
  assert.equal(restored.ledger.nextTicket("a").slot,2);
  assert.equal(restored.ledger.journalHead,head);
  assert.equal(restored.ledger.balance("a"),1n);
  sql(db=>{
    const insert=db.prepare("INSERT INTO room_ticket_spends(seq,wallet,grant_id,slot,message_id) VALUES(3, 'a', 'tx-ix-a', ?, ?)");
    assert.throws(()=>insert.run(0,"new-message"),/UNIQUE/);
    assert.throws(()=>insert.run(2,messageId(second)),/UNIQUE/);
    assert.equal(db.prepare("SELECT count(*) n FROM room_ticket_spends").get().n,2);
  });
});
