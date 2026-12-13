import test from "node:test";
import assert from "node:assert/strict";
import {archivedHistory,hash,history,readPage,room,verifyBatchChain} from "../room.mjs";
import {batchDigest} from "../batches.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

function signed(c,wallet,slot,grant) {
  const post=c.make(wallet,slot,"message "+slot,"post",grant);
  return [post.wallet,post.grant,post.slot,post.body,post.signature];
}
const rowsFor=(c,wallet,start=0)=>Array.from({length:1000},(_,i)=>signed(c,wallet,start+i));
// Model a peer that can rewrite all its own hashes and checksums.
function packageText(c,bytes,number=1,previous="genesis") {
  const header={number,previous,count:1000,size:Buffer.byteLength(bytes),sha256:hash(bytes),
    blobId:c.ports.encodeBlobId(bytes),objectId:"object-"+number};
  header.digest=batchDigest(header);
  return {header,bytes};
}
const pack=(c,rows,number=1,previous="genesis")=>packageText(c,JSON.stringify([room,number,previous,rows]),number,previous);
const inspect=(c,{header,bytes})=>readPage(header,bytes,header.digest,c.ports);
function use(t) {
  const c=fixture();
  t.after(()=>c.ledger.close());
  return c;
}

test("a global batch exists only at 1000 confirmed live posts and preserves UTF-8 and exact order",t=>{
  const {ledger,pay,make,submit,fill}=use(t);
  const empty={pageSize:1000,locked:0,ready:0,next:null,waiting:0,needed:1000};
  assert.deepEqual(ledger.batchStatus(),empty);
  pay("a",501n);pay("b",500n);
  fill(999);
  const last=make("b",499,"솔라나 📈\n1000번째 글");
  assert.throws(()=>submit(last,{quorum:false}),/order/);
  assert.equal(ledger.batch(1),undefined);
  assert.throws(()=>ledger.verifyBatch(1,{}),/unknown batch/);
  assert.deepEqual(ledger.batchStatus(),{...empty,waiting:999,needed:1});
  assert.equal(submit(last),submit(last));
  const ready={...empty,ready:1,next:1};
  assert.deepEqual(ledger.batchStatus(),ready);
  assert.ok(Object.isFrozen(ledger.batchStatus()));
  const batch=ledger.batch(1);
  assert.ok(Object.isFrozen(batch) && Object.isFrozen(batch.header));
  assert.equal(batch.header.size,Buffer.byteLength(batch.bytes));
  assert.ok(batch.header.size>batch.bytes.length);
  assert.equal(batch.header.sha256,hash(batch.bytes));
  assert.equal(batch.header.digest,batchDigest(batch.header));
  const verified=ledger.verifyBatch(1,{header:batch.header,bytes:Buffer.from(batch.bytes)});
  assert.equal(verified.previous,null);
  assert.ok(Object.isFrozen(verified) && Object.isFrozen(verified.rows) && verified.rows.every(Object.isFrozen));
  assert.equal(verified.rows.length,1000);
  for (const [i,row] of verified.rows.entries()) {
    assert.equal(row[0],i%2?"b":"a");
    assert.equal(row[3],i===999?last.body:"global "+i);
  }
  fill(1,1000);
  assert.deepEqual(ledger.batchStatus(),{...ready,waiting:1,needed:999});
  assert.equal(ledger.batch(1),batch);
  assert.equal(ledger.batch(2),undefined);
});

test("the current ledger rejects a rehashed permutation, a stale draft and the wrong batch number",t=>{
  const c=use(t),{ledger,pay,submit,make,fill,vault}=c;
  pay("a",1001n);pay("b",1000n);
  fill(2001);
  const first=ledger.batch(1),second=ledger.batch(2);
  const rows=JSON.parse(first.bytes)[3];
  [rows[1],rows[2]]=[rows[2],rows[1]];
  const shuffled=pack(c,rows);
  assert.throws(()=>ledger.verifyBatch(1,shuffled),/untrusted header/);
  assert.throws(()=>ledger.verifyBatch(1,second),/untrusted header/);
  assert.throws(()=>ledger.verifyBatch(1,{...first,bytes:shuffled.bytes}),/blob mismatch/);
  const id=submit(make("a",0,"global 0"));
  submit(make("a",0,id,"delete"));
  assert.throws(()=>ledger.verifyBatch(1,first),/untrusted header/);
  assert.throws(()=>ledger.verifyBatch(2,second),/untrusted header/);
  const one=ledger.verifyBatch(1,ledger.batch(1)),two=ledger.verifyBatch(2,ledger.batch(2));
  assert.equal(one.rows[0][3],"global 1");
  assert.equal(one.rows.at(-1)[3],"global 1000");
  assert.equal(two.rows[0][3],"global 1001");
  assert.equal(two.previous,one.header.digest);
  assert.equal(two.rows.at(-1)[3],"global 2000");
  assert.equal(ledger.walletStats("a").balance,0n);
  assert.equal(ledger.batchStatus().ready,2);
  vault.register(1);
  assert.deepEqual(ledger.batchStatus(),{pageSize:1000,locked:1,ready:1,next:2,waiting:0,needed:1000});
});

test("registration checks all authors and the current blob encoder before paying or locking any row",t=>{
  const {ledger,pay,ports,vault,fill,calls}=use(t);
  pay("a",500n);pay("b",500n);fill(1000);
  const batch=ledger.batch(1),before=ledger.batchStatus();
  const verify=ports.verifySignature,encode=ports.encodeBlobId;
  let checked=0;
  ports.verifySignature=(...args)=>++checked!==1000 && verify(...args);
  assert.throws(()=>vault.register(1),/invalid author/);
  assert.equal(checked,1000);
  ports.verifySignature=verify;
  ports.encodeBlobId=()=>"changed";
  assert.throws(()=>vault.register(1),/blob mismatch/);
  assert.equal(vault.paidWal,0n);
  assert.equal(calls.writes,0);
  assert.deepEqual(ledger.batchStatus(),before);
  assert.equal(ledger.batch(1),batch);
  assert.equal(ledger.awaitingUpload,1000);
  ports.encodeBlobId=encode;
  assert.equal(vault.register(1).header,batch.header);
  assert.equal(calls.writes,1);
  assert.equal(ledger.awaitingUpload,0);
});

test("empty blob identifiers and malformed metadata fail before the archive reader accesses any bytes",async t=>{
  const c=use(t);
  const {header,bytes}=pack(c,rowsFor(c,"a"));
  for (const change of [{blobId:null},{blobId:""},{blobId:" "},{blobId:[]},{count:999},{count:1001},
    {number:0},{number:1.2},{previous:hash("fork")},{sha256:"bad"},{size:0},{size:Number.MAX_SAFE_INTEGER}]) {
    const h={...header,...change};
    h.digest=batchDigest(h);
    const ports={...c.ports,finalizedHead:()=>h,encodeBlobId:()=>h.blobId,readObject:()=>assert.fail("unexpected read")};
    assert.throws(()=>readPage(h,bytes,h.digest,ports),/untrusted header/);
    await assert.rejects(archivedHistory(ports),/invalid chain head/);
  }
  assert.throws(()=>readPage(header,bytes,undefined,c.ports),/untrusted header/);
  assert.throws(()=>readPage(header,bytes,hash("unrelated"),c.ports),/untrusted header/);
});

test("malformed bytes, alternate JSON spellings, wrong framing and non-1000 lengths never yield partial rows",t=>{
  const c=use(t),rows=rowsFor(c,"a");
  const page=pack(c,rows);
  const invalid=Buffer.from(page.bytes);
  invalid[4]=255;
  assert.throws(()=>inspect(c,{...page,bytes:invalid}),/UTF-8/);
  assert.throws(()=>inspect(c,{...page,bytes:invalid.slice(1)}),/blob mismatch/);
  assert.throws(()=>inspect(c,packageText(c," "+page.bytes)),/bad encoding/);
  assert.throws(()=>inspect(c,packageText(c,"{")),/bad encoding/);
  assert.throws(()=>inspect(c,packageText(c,JSON.stringify(["another-room",1,"genesis",rows]))),/wrong page/);
  assert.throws(()=>inspect(c,packageText(c,JSON.stringify([room,2,"genesis",rows]))),/wrong page/);
  assert.throws(()=>inspect(c,pack(c,rows.slice(1))),/wrong page/);
  assert.throws(()=>inspect(c,pack(c,[...rows,rows[0]])),/wrong page/);
  assert.throws(()=>inspect(c,pack(c,[...rows.slice(1),[...rows[0],null]])),/invalid row/);
  assert.throws(()=>inspect(c,pack(c,[...rows.slice(1),rows[0].slice(0,4)])),/bad row/);
});

test("recomputing all hashes cannot authorize edited content, a repeated ticket or a second grant owner",t=>{
  const c=use(t),rows=rowsFor(c,"a");
  rows[0][3]="edited";
  assert.throws(()=>inspect(c,pack(c,rows)),/invalid author/);
  rows[0]=rows[1];
  assert.throws(()=>inspect(c,pack(c,rows)),/replayed ticket/);
  rows[0]=signed(c,"b",0,"tx-ix-a");
  assert.throws(()=>inspect(c,pack(c,rows)),/conflicting grant owner/);
  rows[0]=signed(c,"a",0);
  c.ports.verifySignature=async()=>true;
  assert.throws(()=>inspect(c,pack(c,rows)),/invalid author/);
});

test("a full export must link every page from the trusted newest digest to genesis without skips or swaps",t=>{
  const c=use(t),{ports}=c;
  const one=pack(c,rowsFor(c,"a"));
  const two=pack(c,rowsFor(c,"a",1000),2,one.header.digest);
  const three=pack(c,rowsFor(c,"b"),3,two.header.digest);
  const pin=three.header.digest;
  const summary=verifyBatchChain([one,two,three],pin,ports);
  assert.ok(Object.isFrozen(summary));
  assert.deepEqual(summary,{batches:3,messages:3000,digest:pin});
  for (const bad of [[],[one,two],[one,three],[two,one,three],[one,null,three],[two,three],[one,one,three]])
    assert.throws(()=>verifyBatchChain(bad,pin,ports),/missing|sequence|untrusted/);
  assert.throws(()=>verifyBatchChain([one,two,three],null,ports),/anchor/);
  const disconnected=pack(c,rowsFor(c,"b"),3,hash("unrelated"));
  assert.throws(()=>verifyBatchChain([one,two,disconnected],disconnected.header.digest,ports),/untrusted/);
});

test("a correctly signed replay or new owner crossing a page boundary rejects the entire archive",async t=>{
  const c=use(t),first=pack(c,rowsFor(c,"a"));
  const rows=rowsFor(c,"b");
  for (const [last,error] of [[signed(c,"a",999),/replayed/],[signed(c,"b",1000,"tx-ix-a"),/grant owner/]]) {
    rows[999]=last;
    const second=pack(c,rows,2,first.header.digest);
    assert.equal(inspect(c,second).rows.length,1000);
    assert.throws(()=>verifyBatchChain([first,second],second.header.digest,c.ports),error);
    const next=await archivedHistory({...c.ports,finalizedHead:()=>second.header,
      manifest:n=>n===1?first.header:second.header,readObject:id=>id==="object-1"?first.bytes:second.bytes});
    assert.equal((await next()).length,1000);
    await assert.rejects(next(),error);
    await assert.rejects(next(),error);
  }
});

test("a changed object pointer is rejected before I/O and a failed binary read never advances the cursor",async t=>{
  const c=use(t),page=pack(c,rowsFor(c,"a"));
  const pinned={...page.header};
  let manifest={...page.header,objectId:"substituted"},reads=0;
  const next=await archivedHistory({...c.ports,finalizedHead:()=>pinned,manifest:()=>manifest,
    readObject:id=>{
      assert.equal(id,page.header.objectId);
      manifest.sha256="changed during fetch";
      const result=Buffer.from(page.bytes);
      if (++reads===1) result[20]^=1;
      return result;
    }});
  pinned.objectId=manifest.objectId;
  await assert.rejects(next(),/manifest discontinuity/);
  assert.equal(reads,0);
  manifest={...page.header};
  await assert.rejects(next(),/blob mismatch/);
  manifest={...page.header};
  const rows=await next();
  assert.equal(rows.length,1000);
  assert.equal(rows[0][3],"message 999");
  assert.equal(rows.at(-1)[3],"message 0");
  assert.deepEqual(await next(),[]);
  assert.equal(reads,2);
});

test("SQLite recovers the 999th row, rejects a concurrent deletion during verification and rebuilds the correct 1000",async t=>{
  const {open}=disk(t);
  const a=open();
  a.pay("a",501n);a.pay("b",500n);a.fill(999);
  a.ledger.close();
  const b=open(a.ledger.journalHead);
  assert.equal(b.ledger.batchStatus().waiting,999);
  b.fill(1,999);
  const original=b.ledger.batch(1);
  const c=open(b.ledger.journalHead),verify=b.ports.verifySignature;
  const id=c.submit(c.make("a",0,"global 0"));
  let first=true;
  b.ports.verifySignature=(...args)=>{
    if (first) {
      first=false;
      c.submit(c.make("a",0,id,"delete"));
    }
    return verify(...args);
  };
  assert.throws(()=>b.ledger.verifyBatch(1,original),/stale journal/);
  assert.throws(()=>b.ledger.batchStatus(),/stale journal/);
  assert.equal(c.ledger.batchStatus().needed,1);
  assert.equal(c.ledger.batch(1),undefined);
  c.fill(1,1000);
  const replacement=c.ledger.batch(1);
  assert.notEqual(replacement.header.digest,original.header.digest);
  const d=open(c.ledger.journalHead);
  const before=d.ledger.journalHead;
  assert.throws(()=>d.ledger.verifyBatch(1,original),/untrusted/);
  assert.deepEqual(d.ledger.batch(1),replacement);
  assert.equal(d.ledger.verifyBatch(1,replacement).rows[0][3],"global 1");
  assert.equal(d.ledger.journalHead,before);
  d.vault.register(1);d.certify(1);
  const e=open(d.ledger.journalHead);
  const page=await history(e.ledger.snapshot(1),e.ports)();
  assert.equal(page.length,1000);
  assert.equal(page[0][3],"global 1000");
  assert.equal(page.at(-1)[3],"global 1");
  assert.deepEqual(e.calls,{writes:0,payments:0});
});
