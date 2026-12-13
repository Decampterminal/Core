import test from "node:test";
import assert from "node:assert/strict";
import bs58 from "bs58";
import {setImmediate as tick,setTimeout as delay} from "node:timers/promises";
import {schnorr} from "@noble/curves/secp256k1.js";
import {sha256} from "@noble/hashes/sha2.js";
import {bytesToHex} from "@noble/hashes/utils.js";
import {globalRoom,relays} from "../global.js";
import {publicSigner,verifyPublic,channel} from "../public-events.js";
import {verify} from "../crypto.js";

const bytes=s=>new TextEncoder().encode(s);
async function account() {
  const pair=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
  const address=bs58.encode(new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey)));
  const sign=async body=>bs58.encode(new Uint8Array(await crypto.subtle.sign("Ed25519",pair.privateKey,bytes(body))));
  const identity={address,sign};
  return {...identity,signPublic:publicSigner(identity,()=>true).note};
}
const user=await account(),other=await account();
const message="$BTC Long · Entry 41000 · 목표가 43000";
const original=await user.signPublic(message);
function copy(){return structuredClone(original.event);}
test("public notes use the NIP-01 tuple plus a separate, readable Ed25519 public signature",async()=>{
  const {id,at,address,event:e,signature,text}=await verifyPublic(copy());
  assert.equal(address,user.address);
  assert.equal(e.kind,1);
  assert.deepEqual(e.tags[0],["t",channel]);
  assert.equal(e.tags[1][1],address);
  const digest=sha256(bytes(JSON.stringify([0,e.pubkey,e.created_at,1,e.tags,text])));
  assert.equal(bytesToHex(digest),id);
  assert.equal(schnorr.verify(Buffer.from(e.sig,"hex"),digest,Buffer.from(e.pubkey,"hex")),true);
  assert.equal(text,message);
  await verify(user.address,["Afterbell public chat · v1","Public message. Anyone can read and retain it.",
    address,e.pubkey,String(at/1000),e.tags[1][2],JSON.stringify(text)].join("\n"),signature);
  await assert.rejects(verify(address,JSON.stringify([address,text]),signature));
  assert.throws(()=>{e.tags[1][1]=other.address;});
  assert.deepEqual(Object.keys(e).sort(),["content","created_at","id","kind","pubkey","sig","tags"]);
  const second=await user.signPublic(message);
  assert.notEqual(second.id,id);
  assert.notEqual(second.event.tags[1][2],e.tags[1][2]);
});
test("a damaged note, wrong topic, wall-clock skew or wrong author cannot be rendered",async()=>{
  for(const edit of [e=>e.content+="!",e=>e.tags[0][1]="a different room",e=>e.tags[1][1]=other.address,
    e=>e.tags[1][2]="0".repeat(32),e=>e.tags.push(["p","bad"]),e=>e.created_at++,e=>e.kind=4,
    e=>e.id="0".repeat(64),e=>e.sig="0".repeat(128),e=>e.pubkey="0".repeat(64)]) {
    const event=copy();edit(event);
    await assert.rejects(verifyPublic(event));
  }
  await assert.rejects(verifyPublic(copy(),original.at/1000-91));
});
test("a valid relay envelope cannot reattribute an existing signature to a new author",async()=>{
  const e=copy(),secret=schnorr.utils.randomSecretKey();
  e.pubkey=bytesToHex(schnorr.getPublicKey(secret));
  e.tags[1][1]=other.address;
  const hash=sha256(bytes(JSON.stringify([0,e.pubkey,e.created_at,1,e.tags,e.content])));
  e.id=bytesToHex(hash);
  e.sig=bytesToHex(schnorr.sign(hash,secret));
  await assert.rejects(verifyPublic(e),/signature/i);
});
test("public signing rejects blank, control, malformed, untrimmed and oversized text before signing",async()=>{
  let called=0;
  const signer=publicSigner({address:user.address,sign:()=>{called++;}},()=>true);
  for(const value of [""," x","x ","x\u0000","x\u202ey","\udc00","x".repeat(501),{},null]) {
    await assert.rejects(signer.note(value));
  }
  assert.equal(called,0);
  assert.equal((await user.signPublic("가".repeat(500))).text.length,500);
});
test("a locked signer discards the pending public signature",async()=>{
  let active=true;
  const signer=publicSigner({...user,sign:async data=>{
    active=false;signer.clear();return user.sign(data);
  }},()=>active);
  await assert.rejects(signer.note(message));
  await assert.rejects(signer.note(message));
});
function fixture(t,options={}) {
  const notes=[],changes=[],links=[];
  const room=globalRoom({
    received:n=>notes.push(n),change:c=>changes.push(c),timeout:1500,...options,
    connect(url) {
      const link={url,frames:[],readyState:0,
        start(){this.readyState=1;this.onopen();this.sub=this.frames[0][1];},
        receive(...packet){this.onmessage({data:JSON.stringify(packet)});},
        ready(){this.start();this.receive("EOSE",this.sub);},
        send(data){this.frames.push(JSON.parse(data));},
        close(){this.readyState=3;this.onclose?.();}
      };
      links.push(link);
      return link;
    }
  });
  t.after(()=>room.leave());
  return {room,links,notes,changes};
}
async function until(predicate) {
  for(let i=0;i<400;i++) {if(predicate()) return;await delay(5);}
  assert.fail("Expected a relay event");
}
const posts=links=>links.flatMap(s=>s.frames.filter(f=>f[0]==="EVENT"));
test("joining is read-only and scoped to the one global room with a bounded catch-up",async t=>{
  const {room,links,changes}=fixture(t);
  assert.deepEqual(links,[]);
  await assert.rejects(room.post(user,message),/offline/);
  room.join();room.join();
  assert.deepEqual(links.map(s=>s.url),relays);
  for(const s of links) {
    s.start();
    assert.equal(s.frames.length,1);
    const [name,sub,f]=s.frames[0];
    assert.equal(name,"REQ");assert.equal(sub.length,24);
    assert.deepEqual(f.kinds,[1]);assert.deepEqual(f["#t"],[channel]);
    assert.equal(f.limit,75);assert(Math.abs(Date.now()/1000-f.since-7*86400)<2);
    s.receive("EOSE","unknown");
  }
  assert.equal(changes.at(-1).ready,0);
  await assert.rejects(room.post(user,message),/offline/);
  links[0].receive("EOSE",links[0].sub);
  assert.equal(changes.at(-1).ready,1);
  room.leave();
  assert(links.every(s=>s.readyState===3));
  assert.equal(posts(links).length,0);
});
test("only an explicit new post goes to both relays and one positive ACK suffices",async t=>{
  const {room,links,notes}=fixture(t);
  room.join();links.forEach(s=>s.ready());
  const pending=room.post({...user,messages:["unrelated private history"],password:"private secret"},message);
  await assert.rejects(room.post(user,"duplicate"),/offline/);
  await until(()=>posts(links).length===2);
  const [[,event],[,second]]=posts(links);
  assert.deepEqual(second,event);
  assert.doesNotMatch(JSON.stringify(event),/private|password|history|previous/);
  assert.equal(notes.length,0);
  links[0].receive("OK","wrong",true);
  links[0].receive("OK",event.id,false);
  links[1].receive("OK",event.id,true);
  assert.equal((await pending).id,event.id);
  for(const s of links) s.receive("EVENT",s.sub,event);
  await tick();
  assert.deepEqual(notes.map(n=>n.text),[message]);
});
test("one damaged relay copy cannot suppress the other and valid duplicates collapse by signed ID",async t=>{
  const {room,links,notes,changes}=fixture(t);
  room.join();links.forEach(s=>s.ready());
  const [a,b]=links,broken=copy();
  broken.content="tampered";
  a.receive("EVENT",a.sub,broken);
  b.receive("EVENT",b.sub,copy());
  await until(()=>notes.length===1 && changes.at(-1).bad===1);
  a.receive("EVENT",a.sub,copy());
  b.receive("EVENT","other",copy());
  a.receive("EVENT",a.sub,{...copy(),created_at:2});
  a.onmessage({data:"{"});a.onmessage({data:" ".repeat(13000)});
  assert.equal(notes.length,1);
  assert.equal(notes[0].text,message);
});
test("unconfirmed publications time out or reject without inserting a message or retrying",async t=>{
  const {room,links,notes}=fixture(t,{timeout:80});
  room.join();links.forEach(s=>s.ready());
  const pending=room.post(user,message);
  await until(()=>posts(links).length===2);
  for(const s of links) s.receive("OK",s.frames.at(-1)[1].id,false);
  await assert.rejects(pending,/unconfirmed/);
  await assert.rejects(room.post(user,message),/unconfirmed/);
  assert.equal(notes.length,0);assert.equal(posts(links).length,4);
});
test("a signed echo can confirm delivery, but identifiers and local message objects cannot",async t=>{
  const {room,links,notes}=fixture(t);
  room.join();links[0].ready();
  for(const bad of [{event:{id:original.id}},{event:{...copy(),content:"local note"}}]) {
    await assert.rejects(room.post({...user,signPublic:()=>bad},message));
  }
  await assert.rejects(room.post({...other,signPublic:()=>original},message));
  await assert.rejects(room.post({...user,signPublic:()=>original},"other content"));
  assert.equal(posts(links).length,0);
  const pending=room.post(user,message);
  await until(()=>posts(links).length===1);
  links[0].receive("EVENT",links[0].sub,posts(links)[0][1]);
  assert.equal((await pending).id,notes[0].id);
});
test("leaving during a wallet prompt cancels sending even if the user joins again immediately",async t=>{
  const {room,links}=fixture(t);
  room.join();links[1].ready();
  const held=Promise.withResolvers();
  const pending=room.post({...user,signPublic:()=>held.promise},message);
  room.leave();room.join();links[2].ready();
  held.resolve(original);
  await assert.rejects(pending,/offline/);
  assert.equal(posts(links).length,0);
});
test("offline reading opens no socket and reconnect discards old subscriptions and in-flight verification",async t=>{
  const held=Promise.withResolvers();
  const {room,links,changes,notes}=fixture(t,{verify:()=>held.promise});
  room.join(true);
  assert.equal(links.length,0);
  room.reconnect();links[0].ready();
  links[0].receive("EVENT",links[0].sub,copy());
  room.suspend();
  assert(changes.at(-1).paused && !changes.at(-1).ready);
  await assert.rejects(room.post(user,message),/offline/);
  room.reconnect();links[2].ready();
  held.resolve(original);await tick();
  assert.equal(notes.length,0);
  links[2].receive("EVENT",links[2].sub,copy());
  await until(()=>notes.length===1);
  links[2].receive("CLOSED",links[2].sub,"service paused");
  assert.equal(changes.at(-1).ready,0);
  room.reconnect();
  assert.equal(links.length,6);
  assert.equal(posts(links).length,0);
});

test("manual retry after disconnect resends the exact envelope once without a second signature",async t=>{
  const {room,links,notes}=fixture(t);
  let signatures=0;
  const session={...user,signPublic:text=>{signatures++;return user.signPublic(text);}};
  room.join();links.forEach(s=>s.ready());
  const first=room.post(session,message,5);
  await until(()=>posts(links).length===2);
  const event=posts(links)[0][1];
  room.suspend();
  await assert.rejects(first,/unconfirmed/);
  room.reconnect();links.slice(2).forEach(s=>s.ready());
  assert.equal(posts(links).length,2);
  const retry=room.post(session,message,5);
  await until(()=>posts(links).length===4);
  assert.equal(signatures,1);
  for(const [,sent] of posts(links)) assert.deepEqual(sent,event);
  links[2].receive("OK",event.id,true);
  assert.equal((await retry).id,event.id);
  const next=room.post(session,message,6);
  await until(()=>posts(links).length===6);
  const newId=links[2].frames.at(-1)[1].id;
  assert.notEqual(newId,event.id);
  links[3].receive("OK",newId,true);
  await next;
  assert.equal(signatures,2);
  assert.deepEqual(notes.map(n=>n.id),[event.id,newId]);
});

test("a late OK from the publishing socket or a verified relay echo completes the original draft",async t=>{
  const {room,links,notes}=fixture(t,{timeout:50});
  room.join();links[0].ready();
  await assert.rejects(room.post(user,message),/unconfirmed/);
  const first=posts(links)[0][1];
  links[1].ready();
  links[1].receive("OK",first.id,true);
  assert.equal(notes.length,0);
  links[0].receive("OK",first.id,true);
  assert.equal((await room.post(user,message)).id,first.id);
  assert.equal(posts(links).length,1);
  await assert.rejects(room.post(user,message),/unconfirmed/);
  const second=posts(links)[1][1];
  links[1].receive("EVENT",links[1].sub,second);
  await until(()=>notes.length===2);
  assert.equal((await room.post(user,message)).id,second.id);
  assert.equal(posts(links).length,3);
  assert.deepEqual(notes.map(n=>n.id),[first.id,second.id]);
});

test("a retry cannot reuse a signature across locked sessions, draft edits, expiry or a room change",async t=>{
  const {room,links}=fixture(t,{timeout:35});
  const session={...user,canPublish:true};
  room.join();links[0].ready();
  await assert.rejects(room.post(session,message,1),/unconfirmed/);
  session.canPublish=false;
  await assert.rejects(room.post(session,message,1),/invalid/);
  session.canPublish=true;
  const clock=t.mock.method(Date,"now",()=>original.at+180000);
  await assert.rejects(room.post(session,message,1),/expired/);
  assert.equal(posts(links).length,1);
  clock.mock.restore();
  await assert.rejects(room.post(session,message,2),/unconfirmed/);
  await assert.rejects(room.post(other,message,2),/unconfirmed/);
  room.leave();room.join();links[2].ready();
  await assert.rejects(room.post(other,message,2),/unconfirmed/);
  assert.equal(new Set(posts(links).map(([,e])=>e.id)).size,4);
  assert.deepEqual(posts(links).map(([,e])=>e.tags[1][1]),[user.address,user.address,other.address,other.address]);
});

test("reconnecting a single relay can recover an older gap even when the other relay is current",async t=>{
  const {room,links,notes}=fixture(t);
  const clock=t.mock.method(Date,"now",()=>original.at-1800000);
  const older=await other.signPublic("missed on relay two");
  clock.mock.restore();
  room.join();links.forEach(s=>s.ready());
  const [a,b]=links;
  b.close();
  a.receive("EVENT",a.sub,copy());
  await until(()=>notes.length===1);
  room.reconnect();
  assert.equal(links.length,3);
  const next=links[2];
  next.start();
  const filter=next.frames[0][2];
  assert.equal(filter.limit,200);
  assert(filter.since<=older.event.created_at);
  next.receive("EVENT",next.sub,older.event);
  next.receive("EVENT",next.sub,copy());
  next.receive("EOSE",next.sub);
  await until(()=>notes.length===2);
  assert.deepEqual(notes.map(n=>n.id),[original.id,older.id]);
  assert.equal(a.frames.length,1);
  assert.equal(posts(links).length,0);
});

test("a full history page expands once to 200 and a burst never blocks the other relay",async t=>{
  const held=Promise.withResolvers();
  const {room,links,notes}=fixture(t,{verify:async e=>{
    if(e.wait) await held.promise;
    return {id:e.id,at:e.created_at*1000};
  }});
  room.join();
  const [slow,fast]=links;
  slow.start();fast.ready();
  const events=Array.from({length:200},(_,i)=>({id:i.toString(16).padStart(64,"0"),created_at:original.at/1000,wait:true}));
  for(const event of events.slice(0,75)) slow.receive("EVENT",slow.sub,event);
  slow.receive("EOSE",slow.sub);
  assert.deepEqual(slow.frames[1].slice(0,2),["REQ",slow.sub]);
  assert.equal(slow.frames[1][2].limit,200);
  for(const event of events) slow.receive("EVENT",slow.sub,event);
  slow.receive("EOSE",slow.sub);
  assert.equal(slow.frames.length,2);
  fast.receive("EVENT",fast.sub,{...events[150],wait:false});
  await until(()=>notes.length===1);
  assert.equal(notes[0].id,events[150].id);
  held.resolve();
  await until(()=>notes.length===200);
  assert.deepEqual(new Set(notes.map(n=>n.id)),new Set(events.map(e=>e.id)));
});

test("a newly connected relay can confirm an in-flight post with a verified copy, never just its ID",async t=>{
  const {room,links,notes}=fixture(t);
  room.join();links[0].ready();
  const pending=room.post(user,message);
  await until(()=>posts(links).length===1);
  const event=posts(links)[0][1];
  const next=links[1];
  next.ready();
  next.receive("OK",event.id,true);
  assert.equal(notes.length,0);
  next.receive("EVENT",next.sub,event);
  assert.equal((await pending).id,event.id);
  assert.equal(notes.length,1);
  assert.equal(posts(links).length,1);
});

test("a live traffic burst triggers one delayed history refresh and leaving cancels it",async t=>{
  const {room,links,notes,changes}=fixture(t,{verify:async event=>({id:event.id,at:event.created_at*1000})});
  t.mock.timers.enable({apis:["setTimeout"]});
  room.join();links.forEach(s=>s.ready());
  const [a,b]=links;
  const batch=Array.from({length:100},(_,i)=>({created_at:original.at/1000,id:i.toString(16).padStart(64,"0")}));
  const burst=link=>{for(const event of batch) link.receive("EVENT",link.sub,event);};
  burst(a);
  assert(changes.at(-1).catchingUp);
  for(let i=0;i<14;i++) {await tick();t.mock.timers.tick(1);}
  assert.equal(notes.length,90);
  assert.equal(a.frames.length,1);
  t.mock.timers.tick(30000);
  assert.equal(a.frames.length,2);
  assert.deepEqual(a.frames[1].slice(0,2),["REQ",a.sub]);
  assert.equal(a.frames[1][2].limit,200);
  assert.equal(b.frames.length,1);
  assert(!changes.at(-1).catchingUp);
  burst(a);
  a.receive("EOSE",a.sub);
  await tick();t.mock.timers.tick(1);await tick();
  assert.equal(notes.length,100);
  burst(b);
  assert(changes.at(-1).catchingUp);
  room.leave();t.mock.timers.tick(30000);
  assert.equal(b.frames.length,1);
  assert.equal(posts(links).length,0);
});
