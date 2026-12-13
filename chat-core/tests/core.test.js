import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import bs58 from "bs58";
import {createEvent,createPreviewEvent,previewCounts,empty,extend,verifyMessage} from "../events.js";
import {hash,verifier,verify} from "../crypto.js";
import {makeCode,readCode,approvalText} from "../peer.js";
import {replication} from "../sync.js";

function signer() {
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  return {
    address:bs58.encode(publicKey.export({type:"spki",format:"der"}).subarray(-32)),
    sign:text=>bs58.encode(sign(null,Buffer.from(text),privateKey))
  };
}
const alice=signer(),bob=signer();
async function post(chain,text) {
  return extend(alice.address,chain,[await createPreviewEvent(alice,chain,"post",text)]);
}
async function history(n) {
  let chain=empty();
  for (let i=0;i<n;i++) chain=await post(chain,"msg "+i);
  return chain;
}
function journal(chain=empty(),commit=async()=>{}) {
  return {
    get rows(){return chain.rows;},
    get state(){return chain.state;},
    get tip(){return {seq:chain.rows.length,head:chain.head};},
    assertCurrent(){},
    async receive(rows,active) {
      const candidate=await extend(alice.address,chain,rows,{active});
      await commit();
      chain=candidate;
    }
  };
}
const receiver=(remote,active=()=>true)=>{
  const out=[],events=[];
  const peer=replication({local:journal(),remote,send:frame=>out.push(frame),active,
    onCommit:()=>events.push("commit"),onChange:value=>events.push(value)});
  return {peer,out,events};
};
const head=tip=>({op:"head",tip});
const page=(source,after,count=6)=>({op:"page",tip:source.tip,after,rows:source.rows.slice(after,after+count)});

test("a copied signature, wrong signer, altered sequence, missing body and middle deletion are rejected",async()=>{
  const {rows}=await history(3);
  for(const change of [{text:"modified"},{text:null},{sig:rows[1].sig},{previous:rows[1].id},{seq:10},{at:0},{kind:"delete"}]) {
    await assert.rejects(extend(alice.address,empty(),[{...rows[0],...change},...rows.slice(1)]));
  }
  await assert.rejects(extend(bob.address,empty(),rows));
  await assert.rejects(extend(alice.address,empty(),[rows[0],rows[2]]));
  await assert.rejects(extend(alice.address,empty(),[...rows,rows[2]]));
});
test("only a matching signed delete redacts a post and the sender pays just once",async()=>{
  const one=await post(empty(),"remove me");
  const del=await createEvent(alice,one,"delete",one.state.own[0]);
  const after=await extend(alice.address,one,[del]);
  assert.equal(after.rows[0].text,null);
  assert.equal(one.rows[0].text,"remove me");
  assert.deepEqual(after.state.own,[]);
  assert.deepEqual(previewCounts(after.state),{balance:127,waiting:997,backups:0});
  assert.deepEqual((await extend(alice.address,empty(),after.rows)).state,after.state);
  await assert.rejects(extend(alice.address,empty(),after.rows.slice(0,1)));
  await assert.rejects(createEvent(alice,after,"delete",one.state.own[0]));
  const archived=await history(3);
  await assert.rejects(createEvent(alice,archived,"delete",archived.state.own[0]));
});
test("malformed strings and an expired session cannot produce a visible message",async()=>{
  for(const text of ["","\u0000test","\udc01","  ","a".repeat(501)]) {
    await assert.rejects(post(empty(),text));
  }
  const chain=await post(empty(),"한글 😀");
  await assert.rejects(extend(alice.address,empty(),chain.rows,{active:()=>false}));
  assert.throws(()=>{chain.rows[0].text="updated";});
});
test("a missing page is requested again, duplicates are harmless and ACK follows durable storage",async()=>{
  const source=journal(await history(14));
  let complete;
  const durable=new Promise(resolve=>complete=resolve);
  const sink=journal(empty(),()=>durable);
  const {peer,out,events}=receiver(sink);
  await peer.input(head(source.tip));
  assert.equal(out.at(-1).after,0);
  await peer.input(page(source,0));
  await peer.input(page(source,0));
  await peer.input(page(source,12));
  assert.equal(out.at(-1).after,6);
  assert.equal(sink.rows.length,0);
  await peer.input(page(source,6));
  assert.equal(out.at(-1).after,12);
  const pending=peer.input(page(source,12));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(out.some(frame=>frame.op==="ack"),false);
  assert.equal(events.includes("commit"),false);
  complete();await pending;
  assert.deepEqual(sink.tip,source.tip);
  assert.deepEqual(out.at(-1),{op:"ack",tip:source.tip});
  await peer.input(page(source,12));
  assert.equal(events.filter(e=>e==="commit").length,1);
  assert.deepEqual(sink.state,source.state);
});
test("no ACK on write failure, then resume from the last durable prefix without spending twice",async()=>{
  const prefix=await history(2);
  const source=journal(await post(prefix,"queued"));
  const sink=journal(prefix,()=>{throw Error("disk full");});
  const {peer,out}=receiver(sink);
  await peer.input(head(source.tip));
  assert.equal(out[0].after,2);
  await assert.rejects(peer.input(page(source,2)),/disk full/);
  assert.equal(out.some(frame=>frame.op==="ack"),false);
  assert.equal(previewCounts(sink.state).balance,126);
  const retry=journal(prefix);
  const connected=receiver(retry);
  await connected.peer.input(head(source.tip));
  await connected.peer.input(page(source,2));
  assert.equal(previewCounts(retry.state).balance,125);
  assert.equal(retry.rows.length,3);
});
test("a peer cannot rewind, fork, substitute a body or complete with a different tip",async()=>{
  const prefix=await history(1);
  const source=journal(await post(prefix,"next"));
  const sink=journal(prefix);
  await assert.rejects(receiver(sink).peer.input(head(journal().tip)));
  await assert.rejects(receiver(sink).peer.input(head(journal(await post(empty(),"fork")).tip)));
  for(const change of [{text:"bad"},{sig:prefix.rows[0].sig},{previous:"start"},{id:prefix.head}]) {
    const {peer,out}=receiver(sink);
    await peer.input(head(source.tip));
    const packet=page(source,1);
    packet.rows[0]={...packet.rows[0],...change};
    await assert.rejects(peer.input(packet));
    assert.equal(out.some(x=>x.op==="ack"),false);
    assert.deepEqual(sink.rows,prefix.rows);
  }
});
test("the sender never serves a fork, stale tab or uncommitted acknowledgement",async()=>{
  const source=journal(await history(3));
  const sent=[];
  const sync=replication({local:source,remote:journal(),send:f=>sent.push(f),
    active:()=>true,onChange:()=>{},onCommit:()=>{}});
  const packet={op:"want",tip:source.tip,after:1,previous:source.rows[0].id};
  await assert.rejects(sync.input({...packet,previous:"start"}));
  await assert.rejects(sync.input({op:"ack",tip:{...source.tip,seq:4}}));
  assert.equal(sent.length,0);
  await sync.input(packet);
  assert.deepEqual(sent[0],page(source,1));
  source.assertCurrent=()=>{throw Error("stale tab");};
  await assert.rejects(sync.input(packet),/stale tab/);
  assert.equal(sent.length,1);
});
test("a signed pairing code binds the account, fingerprint, invitation and expiry",async()=>{
  const sdp="v=0\r\na=fingerprint:sha-256 FF:FF\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  const code=await makeCode(alice,{type:"offer",sdp});
  assert.equal((await readCode(code,"offer")).address,alice.address);
  const parent=await hash(code);
  const reply=await makeCode(bob,{type:"answer",sdp},parent);
  assert.equal((await readCode(reply,"answer",parent)).address,bob.address);
  await assert.rejects(readCode(reply,"answer",await hash("other invite")));
  await assert.rejects(readCode(code,"offer","",Date.now()+301000));
  const payload=JSON.parse(atob(code.slice(4)));
  assert.notEqual(code,await makeCode(alice,{type:"offer",sdp}));
  await assert.rejects(readCode(code.replace("AB2.","AB1."),"offer"));
  for (const change of [{address:bob.address},{sdp:sdp.replace("FF:FF","11:22")},{at:payload.at+1},{nonce:alice.address}]) {
    await assert.rejects(readCode("AB2."+btoa(JSON.stringify({...payload,...change})),"offer"));
  }
});

test("approval is bound to both participants and a single offer and answer",async()=>{
  const invite=await hash("invite"),answer=await hash("reply"),other=await hash("another session");
  const consent=approvalText(alice.address,bob.address,invite,answer);
  const sig=alice.sign(consent);
  await verify(alice.address,consent,sig);
  await assert.rejects(verify(bob.address,consent,sig));
  for (const input of [
    approvalText(alice.address,bob.address,other,answer),
    approvalText(alice.address,bob.address,invite,other),
    approvalText(alice.address,signer().address,invite,answer),
    approvalText(bob.address,alice.address,invite,answer)
  ]) await assert.rejects(verify(alice.address,input,sig));
});

test("invalid and small-order points cannot be used as chat signing keys",async()=>{
  for(const raw of [Buffer.alloc(32),Buffer.of(1,...Buffer.alloc(31)),Buffer.alloc(32,255)]) {
    await assert.rejects(verifier(bs58.encode(raw)));
  }
  await verifier(alice.address);
});

test("an individual message check includes the signed chain position and displayed text",async()=>{
  const chain=await history(2);
  const row=await createEvent(alice,chain,"message","검증할 본문");
  assert.deepEqual(await verifyMessage(alice.address,row,3,chain.head),row);
  await assert.rejects(verifyMessage(alice.address,row,2,chain.head));
  await assert.rejects(verifyMessage(alice.address,row,3,"start"));
  await assert.rejects(verifyMessage(bob.address,row,3,chain.head));
  for (const change of [{text:"altered"},{text:null},{sig:chain.rows[1].sig}]) {
    await assert.rejects(verifyMessage(alice.address,{...row,...change},3,chain.head));
  }
});

test("a moving head keeps staged pages and still checks every previously advertised head",async()=>{
  const original=await history(8);
  const later=await post(original,"new message");
  const deletion=await createEvent(alice,later,"delete",later.state.own[3]);
  const latest=journal(await extend(alice.address,later,[deletion]));
  for (const fork of [false,true]) {
    const sink=journal(),{peer,out}=receiver(sink);
    const source=journal(original);
    const first=fork?{seq:8,head:await hash("mismatch")}:source.tip;
    await peer.input(head(first));
    await peer.input({...page(source,0),tip:first});
    await peer.input(head(latest.tip));
    assert.equal(out.at(-1).after,6);
    const last=peer.input(page(latest,6));
    if (fork) {
      await assert.rejects(last);
      assert.equal(sink.rows.length,0);
      assert.equal(out.some(f=>f.op==="ack"),false);
    } else {
      await last;
      assert.deepEqual(sink.rows,latest.rows);
      assert.equal(sink.rows[3].text,null);
    }
  }
});

import {sealHistory,openHistory} from "../backup.js";

test("new desktop chains contain only signed messages and reject simulated actions before signing",async()=>{
  let signed=0;
  const spy={address:alice.address,sign:data=>{signed++;return alice.sign(data);}};
  const fresh=empty();
  assert.deepEqual(fresh.state,{own:[]});
  for (const [kind,value] of [["demo-top-up","100"],["post","text"],["vote","sample-0:up"]]) {
    await assert.rejects(createEvent(spy,fresh,kind,value));
  }
  assert.equal(signed,0);
  const message=await createEvent(spy,fresh,"message","hello");
  const one=await extend(alice.address,fresh,[message]);
  assert.deepEqual(Object.keys(one.state),["own"]);
  assert.equal("batch" in one.state.own[0],false);
  const deletion=await createEvent(spy,one,"delete",message);
  const none=await extend(alice.address,one,[deletion]);
  assert.deepEqual(none.state,fresh.state);
  assert.equal(signed,2);
});

test("exhausted v1 records do not limit desktop chat or turn signed top-ups into messages",async()=>{
  const old=await history(128);
  assert.equal(previewCounts(old.state).balance,0);
  await assert.rejects(post(old,"over limit"));
  const current=await createEvent(alice,old,"message","unmetered");
  const mixed=await extend(alice.address,old,[current]);
  assert.equal(mixed.state.own.length,129);
  assert.deepEqual(mixed.state.legacy,old.state.legacy);
  assert.equal("balance" in mixed.state,false);
  const signed=await createPreviewEvent(alice,mixed,"demo-top-up","100");
  const restored=await extend(alice.address,empty(),[...mixed.rows,signed]);
  assert.deepEqual(restored.state.own,mixed.state.own);
  assert.equal(previewCounts(restored.state).balance,100);
  assert.equal(previewCounts(mixed.state).balance,0);
  assert.ok(Object.isFrozen(restored.state.legacy));
  await assert.rejects(extend(alice.address,mixed,[{...signed,value:"101"}]));
  await assert.rejects(createEvent(alice,restored,"delete",signed));
  assert.equal((await post(restored,"preview")).state.own.length,130);
});

test("old batch boundaries survive signed deletes, a replay and interleaved desktop writes",async()=>{
  let chain=await history(2);
  const add=async(kind,data,writer=createPreviewEvent)=>{
    chain=await extend(alice.address,chain,[await writer(alice,chain,kind,data)]);
  };
  await add("delete",chain.rows[0]);
  await add("post","before first boundary");
  await add("message","desktop",createEvent);
  const desktop=chain.rows.at(-1);
  assert.deepEqual(previewCounts(chain.state),{waiting:999,balance:125,backups:0});
  await add("post","first boundary");
  assert.deepEqual(previewCounts(chain.state),{waiting:0,balance:124,backups:1});
  await assert.rejects(createEvent(alice,chain,"delete",chain.rows[1]));
  for (let i=0;i<9;i++) await add("demo-top-up","100");
  const rows=[];
  // Sign a full v1 batch, then verify it in one pass as in a history import.
  const source={...chain,rows:chain.rows.slice()};
  for (let i=0;i<1000;i++) {
    const row=await createPreviewEvent(alice,source,"post","Batch "+i);
    rows.push(row);
    source.rows.push(row);
    source.head=row.id;
  }
  chain=await extend(alice.address,chain,rows);
  assert.deepEqual(previewCounts(chain.state),{waiting:0,balance:24,backups:2});
  await assert.rejects(createEvent(alice,chain,"delete",rows.at(-1)));
  await add("delete",desktop,createEvent);
  assert.equal(chain.rows[desktop.seq-1].text,null);
  assert.deepEqual((await extend(alice.address,empty(),chain.rows)).state,chain.state);
});

test("desktop messages never touch the demo balance and can be redacted after 128 sends",async()=>{
  let chain=await history(2);
  for (let i=0;i<130;i++) {
    const row=await createEvent(alice,chain,"message","desktop "+i);
    chain=await extend(alice.address,chain,[row]);
  }
  const id=chain.rows[2].id;
  const deletion=await createEvent(alice,chain,"delete",{id});
  chain=await extend(alice.address,chain,[deletion]);
  assert.equal(chain.rows[2].text,null);
  assert.deepEqual(previewCounts(chain.state),{balance:126,waiting:999,backups:0});
  assert.equal(chain.state.own.length,131);
  assert.deepEqual((await extend(alice.address,empty(),chain.rows)).state,chain.state);
  await assert.rejects(extend(alice.address,empty(),[{...chain.rows[0],kind:"message"}]));
});

test("history envelope authenticates the owner, each author and the redacted body",async()=>{
  const password="unit-test-only-452";
  const logs=new Map([[alice.address,(await history(2)).rows],[bob.address,[]]]);
  const blob=await sealHistory(alice,logs,password);
  const snapshot=await openHistory(alice.address,blob,password);
  assert.deepEqual(snapshot.get(alice.address).rows,logs.get(alice.address));
  await assert.rejects(openHistory(bob.address,blob,password));
  await assert.rejects(openHistory(alice.address,blob,password+"-wrong"));
  const bytes=new Uint8Array(await blob.arrayBuffer());
  bytes[bytes.length-1]^=1;
  await assert.rejects(openHistory(alice.address,new Blob([bytes]),password));
  logs.set(bob.address,logs.get(alice.address));
  await assert.rejects(openHistory(alice.address,await sealHistory(alice,logs,password),password));
});
