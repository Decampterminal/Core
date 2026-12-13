import test from "node:test";
import assert from "node:assert/strict";
import {sign} from "node:crypto";
import {createRoom,history,messageId,signable} from "../room.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

const proof=(ledger,event)=>({index:ledger.position+1,id:messageId(event),stored:true,quorum:true});
const hooks=(context,wallet="a")=>({
  signText:text=>sign(null,Buffer.from(text),context.keys[wallet].privateKey).toString("base64"),
  publishAndWaitForProof:event=>proof(context.ledger,event)
});
function target(context,i) {
  const wallet=i%2?"b":"a",slot=Math.floor(i/2);
  return {wallet,messageId:messageId(context.make(wallet,slot,"global "+i))};
}
function fill(context,count) {
  context.pay("a",BigInt(Math.ceil(count/2)));
  context.pay("b",BigInt(Math.floor(count/2)));
  context.fill(count);
}

test("only the author can delete a confirmed post, even with no credit remaining",async()=>{
  const context=fixture(),{ledger,pay,make,submit,ports}=context;
  pay("a",1n);pay("b",1n);
  const input={wallet:"a",requestId:"original",body:"remove only this one"};
  const receipt=await ledger.sendPost(input,hooks(context));
  const original=ledger.prepareDelete(receipt);
  assert.equal(original.state,"deletable");
  assert.deepEqual(original.event,{kind:"delete",wallet:"a",grant:receipt.grant,slot:0,value:receipt.messageId});
  assert.ok(Object.isFrozen(original) && Object.isFrozen(original.event));
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.nextTicket("a"),null);
  const old=history(ledger.snapshot(),ports);
  const before=ledger.walletStats("a");
  for (const change of [{wallet:"b"},{grant:"tx-ix-b"},{slot:1},{slot:-0},{messageId:"other"}]) {
    await assert.rejects(ledger.deletePost({...receipt,...change},hooks(context)),/target/);
  }
  await assert.rejects(ledger.deletePost(receipt,hooks(context,"b")),/signature/);
  const forged=make("b",0,receipt.messageId,"delete");
  assert.throws(()=>submit(forged),/target/);
  const valid=make("a",0,receipt.messageId,"delete");
  assert.throws(()=>submit({...valid,body:"sneak text into deletion"}),/target/);
  assert.throws(()=>submit(valid,{stored:false}),/order/);
  assert.throws(()=>submit(valid,{quorum:false}),/order/);
  assert.deepEqual(ledger.walletStats("a"),before);
  assert.equal(ledger.awaitingUpload,1);
  let signs=0,publications=0;
  const transport={
    signText:text=>{signs++;assert.equal(text,signable(original.event));return hooks(context).signText(text);},
    publishAndWaitForProof:event=>{publications++;return proof(ledger,event);}
  };
  const results=await Promise.all(Array.from({length:16},()=>ledger.deletePost(receipt,transport)));
  assert.ok(results.every(r=>r.state==="deleted" && r.deletedAt===2 && r.event===null));
  assert.deepEqual([signs,publications,ledger.position,ledger.awaitingUpload],[1,1,2,0]);
  assert.deepEqual(ledger.walletStats("a"),{...before,deleted:1n});
  assert.equal(ledger.pledgedWal,20n);
  assert.equal(ledger.balance("b"),1n);
  assert.equal(ledger.nextTicket("a"),null);
  assert.deepEqual(ledger.walletHistory("a").entries.map(e=>e.delta),[0n,-1n,1n]);
  assert.equal(ledger.grantStats("a",receipt.grant).balance,0n);
  assert.equal(ledger.ticketReceipt(receipt).deletedAt,2);
  assert.equal((await ledger.sendPost(input)).state,"deleted");
  assert.deepEqual(await ledger.deletePost(receipt),results[0]);
  assert.throws(()=>submit(make("a",0,"reuse ticket")),/spent/);
  await assert.rejects(old(),/deleted message/);
  assert.deepEqual(await history(ledger.snapshot(),ports)(),[]);
  ledger.close();
});

test("exactly 1000 posts remain deletable until registration succeeds, including failed quotes and rejected uploads",async()=>{
  const c=fixture(),{ledger,vault,ports,calls}=c;
  fill(c,1000);
  const last=target(c,999),old=ledger.batch(1);
  assert.equal(ledger.awaitingUpload,1000);
  assert.throws(()=>ledger.snapshot(1),/checkpoint/);
  const quote=ports.quoteWal,register=ports.reserveAndRegister;
  ports.quoteWal=()=>9999n;
  assert.throws(()=>vault.register(1),/price/);
  ports.quoteWal=quote;
  ports.reserveAndRegister=()=>null;
  assert.throws(()=>vault.register(1),/registration failed/);
  assert.equal(vault.paidWal,0n);
  assert.equal(vault.current,null);
  assert.equal(ledger.prepareDelete(last).state,"deletable");
  await ledger.deletePost(last,hooks(c,"b"));
  assert.deepEqual([ledger.latest,ledger.waiting,ledger.awaitingUpload],[0,999,999]);
  assert.equal(ledger.batch(1),undefined);
  assert.equal(ledger.balance("b"),0n);
  assert.equal(ledger.walletStats("b").used,500n);
  assert.equal(ledger.walletStats("b").deleted,1n);
  ports.reserveAndRegister=register;
  assert.throws(()=>vault.register(1),/seal/);
  c.pay("a",1n,{grant:"extra",instructionIndex:1,requestId:"extra"},{id:"fund-extra"});
  c.submit(c.make("a",0,"replacement","post","extra"));
  const replacement=ledger.batch(1);
  assert.notEqual(replacement.header.digest,old.header.digest);
  assert.equal(replacement.bytes.includes('"global 999"'),false);
  assert.equal(JSON.parse(replacement.bytes)[3].at(-1)[3],"replacement");
  const seal=ports.sealedHeader;
  ports.sealedHeader=()=>old.header;
  assert.throws(()=>vault.register(1),/stale batch/);
  assert.equal(calls.writes,0);
  ports.sealedHeader=seal;
  const job=vault.register(1);
  assert.equal(job.header.digest,replacement.header.digest);
  assert.equal(ledger.awaitingUpload,0);
  const first=target(c,0);
  assert.equal(ledger.prepareDelete(first).state,"locked");
  await assert.rejects(ledger.deletePost(first),/sealed/);
  c.certify(1);
  assert.throws(()=>c.submit(c.make("a",0,first.messageId,"delete")),/sealed/);
  assert.equal(ledger.prepareDelete(last).state,"deleted");
  assert.equal(ledger.batch(1),replacement);
  ledger.close();
});

test("deleting in the first of multiple draft pages repacks their order and only registration freezes a prefix",async()=>{
  const c=fixture(),{ledger,vault,ports}=c;
  fill(c,2001);
  const old=[ledger.batch(1),ledger.batch(2)];
  await ledger.deletePost(target(c,4),hooks(c));
  const one=ledger.batch(1),two=ledger.batch(2);
  assert.notEqual(one.header.digest,old[0].header.digest);
  assert.notEqual(two.header.digest,old[1].header.digest);
  assert.equal(two.header.previous,one.header.digest);
  const rows=[one,two].flatMap(batch=>JSON.parse(batch.bytes)[3]);
  assert.equal(rows.length,2000);
  assert.ok(rows.every((row,i)=>row[3]==="global "+(i<4?i:i+1)));
  vault.register(1);
  assert.equal(ledger.awaitingUpload,1000);
  assert.equal(ledger.prepareDelete(target(c,1000)).state,"locked");
  await ledger.deletePost(target(c,1001),hooks(c,"b"));
  assert.equal(ledger.batch(1),one);
  assert.equal(ledger.batch(2),undefined);
  assert.equal(ledger.awaitingUpload,999);
  assert.equal(ledger.waiting,999);
  c.certify(1);
  const next=history(ledger.snapshot(1),ports);
  const all=[...await next(),...await next()];
  assert.equal(all.length,1999);
  assert.ok(all.every(row=>!["global 4","global 1001"].includes(row[3])));
  assert.equal(ledger.balance("a")+ledger.balance("b"),0n);
  ledger.close();
});

test("a registration winning while the author signs or waits for proof prevents a late deletion",async()=>{
  const c=fixture(),{ledger,vault}=c;
  fill(c,1000);
  const transport=hooks(c);
  const first=target(c,0),second=target(c,2);
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const waiting=ledger.deletePost(first,{
    ...transport,publishAndWaitForProof:event=>pending.then(()=>proof(ledger,event))
  });
  const signing=ledger.deletePost(second,{
    signText:text=>pending.then(()=>transport.signText(text)),
    publishAndWaitForProof:()=>assert.fail("a locked page must not broadcast a new delete")
  });
  await new Promise(resolve=>setImmediate(resolve));
  const {header}=vault.register(1);
  release();
  await assert.rejects(waiting,/sealed/);
  await assert.rejects(signing,/sealed/);
  assert.equal(ledger.batch(1).header.digest,header.digest);
  assert.equal(ledger.walletStats("a").deleted,0n);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.position,1000);
  ledger.close();
});

test("a deletion winning during a quote invalidates that exact upload even if 1000 messages remain",()=>{
  const c=fixture(),{ledger,vault,ports,calls}=c;
  fill(c,1001);
  const quote=ports.quoteWal;
  const first=target(c,0);
  ports.quoteWal=()=>{
    c.submit(c.make("a",0,first.messageId,"delete"));
    return 4000n;
  };
  assert.throws(()=>vault.register(1),/stale batch/);
  assert.equal(calls.writes,0);
  assert.equal(ledger.awaitingUpload,1000);
  assert.equal(ledger.balance("a"),0n);
  ports.quoteWal=quote;
  const job=vault.register(1);
  assert.equal(calls.writes,1);
  assert.equal(job.header.digest,ledger.batch(1).header.digest);
  assert.equal(ledger.batch(1).bytes.includes('"global 0"'),false);
  ledger.close();
});

test("redaction after a full preview is durable, rolls back cleanly and cannot restore or spend a ticket twice",async t=>{
  const {open,sql,database}=disk(t);
  const first=open(),{ledger}=first;
  first.pay("a",501n);first.pay("b",500n);
  const input={wallet:"a",requestId:"erase-once",body:"private draft to be removed"};
  const original=await ledger.sendPost(input,hooks(first));
  first.fill(999,1);
  assert.equal(ledger.awaitingUpload,1000);
  const before=ledger.batch(1),head=ledger.journalHead;
  const stale=open(head);
  sql(db=>db.exec(`CREATE TRIGGER no_redact BEFORE UPDATE OF body ON room_log
    BEGIN SELECT RAISE(ABORT,'disk error'); END;`));
  await assert.rejects(ledger.deletePost(original,hooks(first)),/disk error/);
  assert.equal(ledger.batch(1),before);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.walletStats("a").deleted,0n);
  assert.equal(ledger.balance("a"),1n);
  sql(db=>db.exec("DROP TRIGGER no_redact"));
  await assert.rejects(ledger.deletePost(original,{
    ...hooks(first),publishAndWaitForProof:event=>{
      first.submit(event);
      throw Error("ack lost");
    }
  }),/ack lost/);
  assert.throws(()=>stale.vault.register(1),/stale journal writer/);
  assert.throws(()=>stale.ledger.snapshot(),/stale journal writer/);
  assert.equal(stale.calls.writes,0);
  stale.ledger.close();
  assert.equal(ledger.waiting,999);
  assert.equal(ledger.balance("a"),1n);
  ledger.close();
  sql(db=>{
    for (const table of ["room_log","room_outbox"]) {
      const rows=db.prepare("SELECT * FROM "+table).all();
      assert.ok(!JSON.stringify(rows).includes(input.body));
    }
    assert.equal(db.prepare("SELECT count(*) AS n FROM room_ticket_spends").get().n,1000);
  });
  const next=open(ledger.journalHead);
  const result=await next.ledger.deletePost(original);
  assert.deepEqual([result.state,result.deletedAt],["deleted",1001]);
  assert.equal(next.ledger.journalHead,ledger.journalHead);
  assert.equal(next.ledger.postStatus("a",input.requestId).state,"deleted");
  assert.equal((await next.ledger.sendPost(input)).state,"deleted");
  assert.equal(next.ledger.awaitingUpload,999);
  assert.deepEqual(next.ledger.walletHistory("a",{limit:1}).entries.map(x=>[x.kind,x.delta,x.balanceAfter]),[["delete",0n,1n]]);
  next.fill(1,1000);
  const other=open(next.ledger.journalHead);
  const job=next.vault.register(1);
  assert.throws(()=>other.submit(other.make("b",0,target(other,1).messageId,"delete")),/stale journal writer/);
  other.ledger.close();
  assert.equal(next.ledger.awaitingUpload,0);
  assert.equal(next.ledger.balance("a"),0n);
  const registeredHead=next.ledger.journalHead;
  next.ledger.close();
  const final=open(registeredHead);
  assert.equal(final.ledger.prepareDelete(target(final,1)).state,"locked");
  assert.equal(final.ledger.prepareDelete(original).state,"deleted");
  assert.equal(final.ledger.batch(1).bytes.includes(input.body),false);
  assert.equal(final.ledger.walletStats("a").used,501n);
  assert.equal(final.ledger.walletStats("a").deleted,1n);
  assert.deepEqual(final.vault.register(1),job);
  assert.equal(final.calls.writes,0);
  assert.equal(final.ledger.journalHead,registeredHead);
  final.certify(1);
  assert.equal((await history(final.ledger.snapshot(1),final.ports)()).length,1000);
  const settledHead=final.ledger.journalHead;
  assert.notEqual(settledHead,registeredHead);
  assert.throws(()=>open(registeredHead),/unexpected journal head/);
  assert.throws(()=>createRoom(final.policy,{...final.ports,verifiedRegistration:()=>null},
    {database,expectedHead:settledHead}),/registration failed/);
});

test("a failed registration cannot charge WAL, run a late callback or prematurely lock the page",async t=>{
  const {open,sql}=disk(t);
  const c=open(),{ledger,ports,vault,calls}=c;
  fill(c,1000);
  const first=target(c,0),head=ledger.journalHead;
  const register=ports.reserveAndRegister;
  let late;
  ports.reserveAndRegister=(h,fee,minEpochs,record)=>{late=()=>register(h,fee,minEpochs,record);};
  assert.throws(()=>vault.register(1),/registration failed/);
  assert.throws(late,/invalid registration callback/);
  for (const change of [{finalized:false},{fee:1n},{digest:"wrong"},{objectId:""},{minEpochs:1}]) {
    ports.reserveAndRegister=(h,fee,minEpochs,record)=>register(h,fee,minEpochs,proof=>record({...proof,...change}));
    assert.throws(()=>vault.register(1),/registration failed/);
  }
  ports.reserveAndRegister=register;
  sql(db=>db.exec(`CREATE TRIGGER no_register BEFORE INSERT ON room_log
    BEGIN SELECT RAISE(ABORT,'disk error'); END;`));
  assert.throws(()=>vault.register(1),/disk error/);
  assert.equal(ledger.journalHead,head);
  assert.equal(vault.current,null);
  assert.equal(vault.paidWal,0n);
  assert.equal(calls.writes,0);
  assert.equal(ledger.awaitingUpload,1000);
  assert.equal(ledger.prepareDelete(first).state,"deletable");
  sql(db=>db.exec("DROP TRIGGER no_register"));
  await ledger.deletePost(first,hooks(c));
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.awaitingUpload,999);
});

test("lost acknowledgment of a committed upload keeps its deletion lock and reuses the same object on retry",()=>{
  const c=fixture(),{ledger,vault,ports,calls}=c;
  fill(c,1000);
  const register=ports.reserveAndRegister;
  ports.reserveAndRegister=(...args)=>{register(...args);throw Error("ack lost");};
  assert.throws(()=>vault.register(1),/ack lost/);
  assert.equal(ledger.prepareDelete(target(c,0)).state,"locked");
  assert.equal(ledger.awaitingUpload,0);
  assert.equal(vault.register(1).objectId,"object-1");
  assert.equal(calls.writes,1);
  assert.equal(vault.paidWal,4000n);
  ledger.close();
});
