import test from "node:test";
import assert from "node:assert/strict";
import {sign} from "node:crypto";
import {archivedHistory,hash,history,messageId,postRequestKey,readPage,room,signable} from "../room.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

const request=(requestId="retry-one",body="identical text",wallet="a")=>({wallet,requestId,body});
const signer=(context,wallet="a")=>text=>sign(null,Buffer.from(text),context.keys[wallet].privateKey).toString("base64");
const proof=(context,event)=>({index:context.ledger.position+1,id:messageId(event),stored:true,quorum:true});
function queue(context,input=request()) {
  const {event}=context.ledger.preparePost(input);
  return context.ledger.queuePost({...input,signature:signer(context,input.wallet)(signable(event))}).event;
}
function resign(context,event,changes) {
  const copy={...event,...changes};
  copy.signature=signer(context,copy.wallet)(signable(copy));
  return copy;
}

test("rapid retries share one signature, one publication and one debit while distinct requests remain independent",async()=>{
  const context=fixture(),{pay,ledger}=context;
  pay("a",3n);pay("b",1n);
  let signatures=0,published=0;
  const hooks={
    signText:async text=>{signatures++;return signer(context)(text);},
    publishAndWaitForProof:async event=>{published++;return proof(context,event);}
  };
  const sends=Array.from({length:32},()=>ledger.sendPost(request(),hooks));
  await assert.rejects(ledger.sendPost(request("retry-one","changed"),hooks),/request conflict/);
  const results=await Promise.all(sends);
  assert.ok(results.every(result=>result.state==="confirmed" && result.messageId===results[0].messageId));
  assert.deepEqual([signatures,published,ledger.waiting,ledger.position],[1,1,1,1]);
  assert.equal(ledger.balance("a"),2n);
  assert.deepEqual(await ledger.sendPost(request()),results[0]);
  const other=await ledger.sendPost(request("new-message"),hooks);
  const peer=await ledger.sendPost(request("retry-one","identical text","b"),{...hooks,signText:signer(context,"b")});
  assert.equal(new Set([results[0],other,peer].map(x=>x.messageId)).size,3);
  assert.equal(ledger.walletStats("a").used,2n);
  assert.equal(ledger.walletStats("b").used,1n);
  ledger.close();
});

test("timeout before confirmation resends the saved event after restart without signing or allocating again",async t=>{
  const {open}=disk(t);
  const first=open();
  first.pay("a",1n);
  const head=first.ledger.journalHead;
  let original;
  await assert.rejects(first.ledger.sendPost(request(),{
    signText:signer(first),
    publishAndWaitForProof:async event=>{original=event;throw Error("timeout");}
  }),/timeout/);
  assert.equal(first.ledger.balance("a"),1n);
  assert.equal(first.ledger.nextTicket("a"),null);
  first.ledger.close();
  const second=open(head);
  const retry={wallet:"a",requestId:"retry-one"};
  await assert.rejects(second.ledger.sendPost(retry,{
    publishAndWaitForProof:event=>({...proof(second,event),stored:false})
  }),/order/);
  assert.equal(second.ledger.journalHead,head);
  const result=await second.ledger.sendPost(retry,{
    publishAndWaitForProof:event=>{
      assert.deepEqual(event,original);
      return proof(second,event);
    }
  });
  assert.equal(result.messageId,messageId(original));
  assert.equal(result.state,"confirmed");
  assert.equal(second.ledger.balance("a"),0n);
  assert.equal(second.ledger.walletHistory("a").entries.length,2);
});

test("a lost response after commit and a missing local outbox recover the original receipt, even after deletion",async t=>{
  const {open,sql}=disk(t);
  const first=open();
  first.pay("a",2n);
  let id;
  await assert.rejects(first.ledger.sendPost(request(),{
    signText:signer(first),
    publishAndWaitForProof:event=>{
      id=first.submit(event);
      throw Error("ack lost");
    }
  }),/ack lost/);
  const head=first.ledger.journalHead;
  first.ledger.close();
  sql(db=>db.exec("DELETE FROM room_outbox"));
  const second=open(head);
  const confirmed=await second.ledger.sendPost(request());
  assert.deepEqual([confirmed.messageId,confirmed.state,confirmed.slot],[id,"confirmed",0]);
  assert.equal(second.ledger.journalHead,head);
  assert.equal(second.ledger.balance("a"),1n);
  assert.equal(second.ledger.nextTicket("a").slot,1);
  second.submit(second.make("a",0,id,"delete"));
  second.ledger.close();
  const third=open(second.ledger.journalHead);
  const result=await third.ledger.sendPost(request());
  assert.deepEqual([result.state,result.event,result.messageId],["deleted",null,id]);
  assert.equal(third.ledger.walletStats("a").used,1n);
  assert.equal(third.ledger.waiting,0);
  assert.equal(third.ledger.position,2);
  assert.equal(third.ledger.journalHead,second.ledger.journalHead);
});

test("one wallet re-signing the same request on another device and grant spends only the winner's ticket",t=>{
  const {open}=disk(t);
  const local=open(),peer=fixture(undefined,local.keys);
  for (const client of [local,peer]) {
    client.pay("a",1n);
    client.pay("a",2n,{grant:"next",instructionIndex:1,requestId:"other"},{id:"fund-next"});
  }
  local.ledger.preparePost(request("unrelated"));
  const localEvent=queue(local),remoteEvent=queue(peer);
  assert.notEqual(localEvent.grant,remoteEvent.grant);
  assert.equal(localEvent.retryKey,remoteEvent.retryKey);
  assert.equal(localEvent.retryKey,postRequestKey("a","retry-one"));
  assert.ok(!JSON.stringify(remoteEvent).includes("retry-one"));
  assert.equal(local.ledger.nextTicket("a").slot,1);
  const first=local.submit(remoteEvent);
  const head=local.ledger.journalHead;
  assert.equal(local.ledger.accept(localEvent),first);
  assert.equal(local.ledger.journalHead,head);
  assert.equal(local.ledger.position,1);
  assert.equal(local.ledger.ticketReceipt(localEvent),null);
  assert.deepEqual(local.ledger.nextTicket("a"),{wallet:"a",grant:"next",slot:0});
  assert.equal(local.ledger.postStatus("a","unrelated").state,"conflict");
  assert.deepEqual(local.ledger.pendingPosts("a"),[]);
  local.ledger.close();
  const again=open(head);
  assert.equal(again.submit(localEvent),first);
  assert.equal(again.ledger.preparePost(request()).messageId,first);
  assert.equal(again.ledger.grantStats("a","next").used,0n);
  assert.equal(again.ledger.walletStats("a").used,1n);
  assert.equal(again.ledger.waiting,1);
  assert.equal(again.ledger.preparePost(request("different")).slot,0);
  peer.ledger.close();
});

test("a retry must authenticate its ticket, author, key and unchanged content before deduplication",()=>{
  const context=fixture(),{ledger,pay,submit}=context;
  pay("a",3n);
  const event=queue(context),id=submit(event);
  const retry=resign(context,event,{slot:1});
  assert.notEqual(messageId(retry),id);
  assert.throws(()=>submit({...retry,signature:event.signature}),/signature/);
  assert.throws(()=>submit({...retry,retryKey:undefined}),/signature/);
  assert.throws(()=>submit({...retry,retryKey:postRequestKey("a","other")}),/signature/);
  assert.throws(()=>submit({...retry,body:"altered"}),/body/);
  assert.throws(()=>submit(resign(context,retry,{body:"altered",value:hash("altered")})),/request conflict/);
  for (const retryKey of ["",null,42,"ab","A".repeat(64)]) assert.throws(()=>submit({...retry,retryKey}),/key/);
  assert.throws(()=>submit({...retry,slot:3}),/ticket/);
  assert.equal(submit(retry),id);
  assert.equal(ledger.position,1);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(ledger.pledgedWal,30n);
  assert.equal(ledger.walletHistory("a").entries.length,2);
  ledger.close();
});

test("a different body committed while the signer is open cannot be reported as this draft's success",async()=>{
  const context=fixture(),{pay,ledger,submit,make}=context;
  pay("a",2n);
  const other=resign(context,make("a",1,"another text"),{retryKey:postRequestKey("a","retry-one")});
  await assert.rejects(ledger.sendPost(request(),{
    signText:text=>{submit(other);return signer(context)(text);},
    publishAndWaitForProof:()=>assert.fail("should not broadcast a conflicting draft")
  }),/post request conflict/);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.nextTicket("a").slot,0);
  assert.equal(ledger.postStatus("a","retry-one").messageId,messageId(other));
  ledger.close();
});

test("one thousand posts seal once, with mixed signatures and no retry at the start of the next page",async()=>{
  const context=fixture(),{pay,fill,submit,ledger,vault,certify,ports}=context;
  pay("a",500n);pay("b",501n);
  fill(999);
  const last=queue(context,request("last","last body","b"));
  const id=submit(last);
  const digest=ledger.batch(1).header.digest;
  const retry=resign(context,last,{slot:500});
  assert.equal(submit(retry),id);
  assert.equal(ledger.ticketReceipt(retry),null);
  assert.equal(ledger.nextTicket("b").slot,500);
  assert.deepEqual([ledger.position,ledger.waiting,ledger.latest,ledger.balance("b")],[1000,0,1,1n]);
  assert.equal(ledger.batch(1).header.digest,digest);
  vault.register(1);
  certify(1);
  const next=history(ledger.snapshot(1),ports);
  const page=await next();
  assert.equal(page.length,1000);
  assert.equal(page[0][5],last.retryKey);
  assert.equal(page.at(-1).length,5);
  assert.deepEqual(await next(),[]);
  ledger.close();
});

test("archive readers reject validly re-signed duplicate requests within a page and across pages",async()=>{
  const context=fixture(),{make,ports,ledger}=context;
  const retryKey=postRequestKey("a","same");
  function page(number,previous,repeat=false) {
    const rows=Array.from({length:1000},(_,i)=>{
      const slot=(number-1)*1000+i;
      const post=make("a",slot,"body");
      if (i===0 || (repeat && i===1)) {
        const {signature}=resign(context,post,{retryKey});
        return ["a",post.grant,slot,post.body,signature,retryKey];
      }
      return ["a",post.grant,slot,post.body,post.signature];
    });
    const bytes=JSON.stringify([room,number,previous,rows]);
    const size=Buffer.byteLength(bytes),sha256=hash(bytes),blobId=ports.encodeBlobId(bytes);
    const digest=hash(JSON.stringify([room,number,previous,1000,size,sha256,blobId]));
    return {bytes,header:{number,previous,count:1000,size,sha256,blobId,digest,objectId:number}};
  }
  const bad=page(1,"genesis",true);
  assert.throws(()=>readPage(bad.header,bad.bytes,bad.header.digest,ports),/replayed/);
  const first=page(1,"genesis"),second=page(2,first.header.digest);
  const pages=[null,first,second];
  const next=await archivedHistory({...ports,finalizedHead:()=>second.header,
    manifest:n=>pages[n].header,readObject:n=>pages[n].bytes});
  assert.equal((await next()).length,1000);
  await assert.rejects(next(),/replayed/);
  await assert.rejects(next(),/replayed/);
  ledger.close();
});

test("a failed release of a second ticket rolls back the whole debit and the retry index",t=>{
  const {open,sql}=disk(t),context=open(),{pay,ledger,submit}=context;
  pay("a",2n);
  const original=queue(context),other=resign(context,original,{slot:1});
  const head=ledger.journalHead;
  sql(db=>db.exec("CREATE TRIGGER no_release AFTER DELETE ON room_outbox BEGIN SELECT RAISE(ABORT,'failure'); END"));
  assert.throws(()=>submit(other),/failure/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.position,0);
  assert.equal(ledger.balance("a"),2n);
  assert.deepEqual(ledger.pendingPosts("a")[0].event,original);
  sql(db=>{
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM room_ticket_spends").get().n,0);
    db.exec("DROP TRIGGER no_release");
  });
  const first=submit(other);
  assert.equal(submit(original),first);
  assert.equal(ledger.nextTicket("a").slot,0);
  assert.equal(ledger.balance("a"),1n);
  ledger.close();
  assert.equal(open(ledger.journalHead).submit(original),first);
});

test("SQLite enforces the wallet and request pair and detects edited retry records on reopen",t=>{
  const {open,sql}=disk(t),context=open();
  context.pay("a",2n);
  const event=queue(context);
  context.ledger.close();
  sql(db=>db.exec("UPDATE room_outbox SET request_id='changed'"));
  assert.throws(()=>open(),/outbox request mismatch/);
  sql(db=>db.exec("UPDATE room_outbox SET request_id='retry-one'"));
  const current=open();
  current.submit(event);
  current.ledger.close();
  sql(db=>{
    assert.throws(()=>db.prepare(`INSERT INTO room_ticket_spends(seq,wallet,grant_id,slot,message_id,retry_key)
      VALUES (1,'a','g',1,'different',?)`).run(event.retryKey),/UNIQUE/);
    db.prepare("UPDATE room_ticket_spends SET retry_key=?").run(hash("changed"));
  });
  assert.throws(()=>open(),/ticket spend mismatch/);
});

test("the previous SQLite format keeps its original signed queue and messages when upgraded",t=>{
  const {open,sql}=disk(t),context=open();
  context.pay("a",3n);
  const original=context.make("a",0,"before");
  context.submit(original);
  const queued=context.make("a",1,"queued");
  const head=context.ledger.journalHead;
  context.ledger.close();
  sql(db=>{
    db.exec(`DROP INDEX room_spent_request;
      DROP INDEX room_outbox_retry;
      ALTER TABLE room_ticket_spends DROP COLUMN retry_key;
      ALTER TABLE room_outbox DROP COLUMN retry_key;`);
    db.prepare(`INSERT INTO room_outbox(wallet,request_id,grant_id,slot,message_id,body,signature)
      VALUES(?,?,?,?,?,?,?)`).run("a","legacy",queued.grant,queued.slot,messageId(queued),queued.body,queued.signature);
  });
  const upgraded=open(head);
  assert.deepEqual(upgraded.ledger.pendingPosts("a")[0].event,queued);
  assert.equal(upgraded.submit(original),messageId(original));
  assert.equal(upgraded.submit(queued),messageId(queued));
  assert.equal(upgraded.submit(queued),messageId(queued));
  assert.equal(upgraded.ledger.preparePost(request("legacy","queued")).state,"confirmed");
  assert.equal(upgraded.ledger.balance("a"),1n);
  assert.equal(upgraded.ledger.preparePost(request()).event.retryKey,postRequestKey("a","retry-one"));
});

test("two writers converge on the original receipt when the losing writer reopens SQLite",async t=>{
  const {open,sql}=disk(t);
  const first=open();
  first.pay("a",2n);
  const a=queue(first),b=resign(first,a,{slot:1});
  const second=open();
  const id=second.submit(b);
  const head=second.ledger.journalHead;
  assert.throws(()=>first.submit(a),/stale journal writer/);
  first.ledger.close();
  second.ledger.close();
  const fresh=open(head);
  assert.equal(fresh.submit(a),id);
  assert.equal((await fresh.ledger.sendPost(request())).messageId,id);
  assert.equal(fresh.ledger.journalHead,head);
  assert.equal(fresh.ledger.walletStats("a").used,1n);
  assert.equal(fresh.ledger.nextTicket("a").slot,0);
  sql(db=>assert.equal(db.prepare("SELECT COUNT(*) AS n FROM room_ticket_spends").get().n,1));
});
