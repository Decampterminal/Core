import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign,verify} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import bs58 from "bs58";
import {connect,importPrivateKey,sessionLifetime,unlock} from "../identity.js";
import {createEvent,empty,extend,verifyMessage} from "../events.js";
import {publicSigner,verifyPublic} from "../public-events.js";
import {createSolanaRoom,verifySolanaSignature} from "../../protocol/solana-wallet.mjs";
import {hash,messageId,room,signable} from "../../protocol/room.mjs";
import {fixture} from "../../protocol/tests/fixture.mjs";

globalThis.location=new URL("https://chat.test/room.html");

test("Solana Base58 and JSON keypairs become encrypted local chat profiles for the same address",async()=>{
  const {privateKey,publicKey}=generateKeyPairSync("ed25519");
  const {d,x}=privateKey.export({format:"jwk"});
  const publicBytes=Buffer.from(x,"base64url"),address=bs58.encode(publicBytes);
  const keypair=Buffer.concat([Buffer.from(d,"base64url"),publicBytes]);
  const password="Import test passphrase only";
  const secret=bs58.encode(keypair);
  const message="Local chat message";
  for(const input of [secret,JSON.stringify([...keypair])]) {
    const profile=await importPrivateKey(input,password);
    assert.equal(profile.address,address);
    assert.deepEqual(Object.keys(profile).sort(),["address","format","iv","salt","wrapped"]);
    assert.ok(!JSON.stringify(profile).includes(secret));
    await assert.rejects(unlock(profile,"Incorrect passphrase"));
    const identity=await unlock(profile,password);
    assert.equal(identity.address,address);
    assert.ok(verify(null,Buffer.from(message),publicKey,bs58.decode(await identity.sign(message))));
  }
  const differentAddress=Buffer.from(keypair);
  differentAddress[63]^=1;
  const invalidByte=[...keypair];
  invalidByte[0]=256;
  for(const input of [address,bs58.encode(differentAddress),JSON.stringify(invalidByte),"not a key"]) {
    await assert.rejects(importPrivateKey(input,password));
  }
});

function provider() {
  const pair=generateKeyPairSync("ed25519");
  const publicKey=pair.publicKey.export({type:"spki",format:"der"}).subarray(-32);
  const address=bs58.encode(publicKey);
  const account={publicKey,address,chains:["solana:mainnet"],features:["solana:signMessage"]};
  const prompts=[],listeners=new Set();
  const wallet={accounts:[account],features:{
    "standard:connect":{connect:async()=>({accounts:wallet.accounts})},
    "standard:events":{on(name,fn){
      assert.equal(name,"change");
      listeners.add(fn);
      return ()=>listeners.delete(fn);
    }},
    "solana:signMessage":{async signMessage({account:asked,message}){
      assert.equal(asked,account);
      prompts.push(Buffer.from(message).toString());
      const result={signedMessage:message,signature:sign(null,message,pair.privateKey),signatureType:"ed25519"};
      return wallet.respond?wallet.respond(result):[result];
    }}
  }};
  function change(accounts) {
    wallet.accounts=accounts;
    for (const listener of listeners) listener({accounts});
  }
  return {address,wallet,account,prompts,listeners,change};
}

function paid(t,database,expectedHead) {
  const setup=fixture();
  const model=createSolanaRoom(setup.policy,{...setup.ports,verifySignature:()=>true},{database,expectedHead});
  t.after(()=>{model.close();setup.ledger.close();});
  const published=[];
  const fund=wallet=>model.ledger.activate(...setup.payment("a",2n,{wallet},{wallet},{wallet}));
  function publishAndWaitForProof(event) {
    published.push(event);
    return {index:model.ledger.position+1,id:messageId(event),quorum:true,stored:true};
  }
  return {...model,fund,published,options:{publishAndWaitForProof}};
}

test("a fresh wallet login binds address, app origin, scope, expiry and an unpredictable nonce",async()=>{
  const p=provider();
  let old;
  p.wallet.respond=result=>{old=result.signature;return [result];};
  const identity=await connect(p.wallet);
  const challenge=p.prompts[0];
  assert.ok(challenge.includes(p.address) && challenge.includes(location.origin));
  assert.match(challenge,/Afterbell chat login/);
  assert.match(challenge,/Local and global chat/);
  const field=name=>challenge.split("\n").find(line=>line.startsWith(name+": ")).slice(name.length+2);
  assert.equal(bs58.decode(field("Nonce")).length,32);
  assert.equal(Date.parse(field("Expires"))-Date.parse(field("Issued")),120000);
  identity.close();
  assert.equal(p.listeners.size,0);
  p.wallet.respond=result=>[{...result,signature:old}];
  await assert.rejects(connect(p.wallet),/verification failed/);
  assert.notEqual(p.prompts[0],p.prompts[1]);
  assert.equal(p.listeners.size,0);
});

test("reject a malformed account, mismatched public key, changed bytes, bad signature or ambiguous wallet reply",async()=>{
  const p=provider(),other=provider();
  for (const change of [{publicKey:other.account.publicKey},{chains:["other:chain"]},{features:[]},
    {address:"1".repeat(32),publicKey:new Uint8Array(32)}]) {
    p.wallet.accounts=[{...p.account,...change}];
    await assert.rejects(connect(p.wallet));
  }
  assert.equal(p.prompts.length,0);
  p.wallet.accounts=[p.account];
  for (const reply of [
    r=>[{...r,signedMessage:r.signedMessage.subarray(1)}],
    r=>[{...r,signature:r.signature.subarray(1)}],
    r=>[{...r,signature:new Uint8Array(64)}],
    r=>[{...r,signatureType:"unknown"}],
    r=>[r,r],()=>[]
  ]) {
    p.wallet.respond=reply;
    await assert.rejects(connect(p.wallet));
    assert.equal(p.listeners.size,0);
  }
});

test("disconnecting and returning during the login prompt invalidates the original challenge",async()=>{
  const p=provider();
  p.wallet.respond=reply=>{p.change([]);p.change([p.account]);return [reply];};
  await assert.rejects(connect(p.wallet),/disconnected/);
  assert.equal(p.listeners.size,0);
  p.wallet.respond=undefined;
  const current=await connect(p.wallet);
  assert.equal(current.address,p.address);
  current.close();
});

test("a wallet login challenge and an open session expire even while a signature is pending",async t=>{
  const p=provider();
  const now=Date.now();
  t.mock.timers.enable({apis:["Date","setTimeout"],now});
  const delayed=Promise.withResolvers();
  p.wallet.respond=()=>{delayed.resolve();return new Promise(()=>{});};
  const signingIn=connect(p.wallet);
  await delayed.promise;
  t.mock.timers.tick(120000);
  await assert.rejects(signingIn,/expired/);
  assert.equal(p.listeners.size,0);
  p.wallet.respond=undefined;
  const identity=await connect(p.wallet);
  const prompted=Promise.withResolvers();
  p.wallet.respond=()=>{prompted.resolve();return new Promise(()=>{});};
  const signing=identity.sign("queued");
  await prompted.promise;
  t.mock.timers.tick(sessionLifetime);
  await assert.rejects(signing,/expired/);
  assert.equal(identity.active(),false);
  assert.equal(p.listeners.size,0);
});

test("wallet login, private journal, public note and paid post use independent signatures",async t=>{
  const p=provider(),other=provider(),identity=await connect(p.wallet);
  t.after(()=>identity.close());
  const local=await createEvent(identity,empty(),"message","한글 🍀");
  const chain=await extend(p.address,empty(),[local]);
  assert.equal((await verifyMessage(p.address,local,1,empty().head)).text,"한글 🍀");
  assert.equal(chain.state.own.length,1);
  await assert.rejects(extend(other.address,empty(),[local]));
  const global=publicSigner(identity,identity.active);
  const note=await global.note("한글 🍀");
  assert.equal((await verifyPublic(note.event)).address,p.address);
  await assert.rejects(verifyPublic({...note.event,content:"changed"}));
  global.clear();
  const model=paid(t);
  model.fund(p.address);
  const session=await model.signIn(p.wallet,model.options);
  assert.ok(p.prompts.at(-1).includes(room));
  assert.equal(session.sign,undefined);
  const result=await session.sendPost({requestId:"request",body:"한글 🍀"});
  const [event]=model.published;
  assert.equal(p.prompts.at(-1),signable(event));
  assert.equal(event.wallet,p.address);
  assert.equal(result.messageId,messageId(event));
  assert.equal(verifySolanaSignature(p.address,signable(event),event.signature),true);
  for (const [wallet,text,sig] of [
    [p.address,signable(event),local.sig],[p.address,signable(event),note.signature],
    [other.address,signable(event),event.signature],[p.address,signable({...event,slot:1}),event.signature],
    [p.address,signable(event),"invalid"],["1".repeat(32),signable(event),event.signature]
  ]) assert.equal(verifySolanaSignature(wallet,text,sig),false);
  assert.throws(()=>model.ledger.accept({...event,signature:local.sig}),/signature/);
  await assert.rejects(session.sendPost({wallet:other.address,body:"wrong",requestId:"attempt"}),/Wrong wallet/);
  const removed=await session.deletePost(result);
  assert.equal(removed.state,"deleted");
  assert.equal(p.prompts.at(-1),signable(model.published.at(-1)));
  assert.equal(model.ledger.balance(p.address),1n);
  assert.equal(new Set(p.prompts).size,p.prompts.length);
  assert.equal(model.published.length,2);
});

test("a wallet switch interrupts an in-flight signature, retaining the same ticket for its original owner",async t=>{
  const p=provider(),other=provider(),model=paid(t);
  model.fund(p.address);
  const logouts=[];
  const session=await model.signIn(p.wallet,{...model.options,onLogout:reason=>logouts.push(reason)});
  const input={body:"Keep the draft",requestId:"draft"};
  const waiting=Promise.withResolvers(),release=Promise.withResolvers();
  p.wallet.respond=reply=>{waiting.resolve();return release.promise.then(()=>[reply]);};
  const sending=session.sendPost(input);
  await waiting.promise;
  p.change([other.account,p.account]);
  p.change([p.account]);
  await assert.rejects(sending,/disconnected/);
  release.resolve();
  assert.equal(session.active,false);
  assert.equal(logouts.length,1);
  assert.equal(model.ledger.walletStats(p.address).used,0n);
  assert.equal(model.ledger.postStatus(p.address,input.requestId).state,"reserved");
  assert.equal(model.published.length,0);
  await assert.rejects(session.sendPost(input),/session ended/);
  p.wallet.respond=undefined;
  const again=await model.signIn(p.wallet,model.options);
  assert.equal((await again.sendPost(input)).slot,0);
  assert.equal(model.published.length,1);
  assert.equal(model.ledger.balance(p.address),1n);
  model.close();
  assert.equal(again.active,false);
  assert.equal(p.listeners.size,0);
});

test("SQLite reopens, verifies a queued wallet signature and reuses it after fresh login",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"afterbell-solana-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const database=join(dir,"signed.sqlite");
  const p=provider(),first=paid(t,database);
  first.fund(p.address);
  let packet;
  const session=await first.signIn(p.wallet,{publishAndWaitForProof:e=>{packet=e;throw Error("offline");}});
  const input={body:"save and retry",requestId:"original"};
  await assert.rejects(session.sendPost(input),/offline/);
  const head=first.ledger.journalHead;
  assert.equal(first.ledger.balance(p.address),2n);
  first.close();
  const next=paid(t,database,head);
  const again=await next.signIn(p.wallet,next.options);
  const receipt=await again.sendPost({requestId:input.requestId});
  assert.deepEqual(next.published,[packet]);
  assert.equal(p.prompts.length,3);
  assert.equal(receipt.messageId,messageId(packet));
  assert.equal(next.ledger.balance(p.address),1n);
  await again.deletePost(receipt);
  const finalHead=next.ledger.journalHead;
  next.close();
  const last=paid(t,database,finalHead);
  const restored=await last.signIn(p.wallet,last.options);
  assert.equal((await restored.sendPost(input)).state,"deleted");
  assert.equal(last.ledger.walletStats(p.address).used,1n);
  assert.equal(last.published.length,0);
  assert.equal(p.prompts.length,5);
  last.close();
});

test("an invalid message signature never reaches the outbox as signed, the transport or the ledger",async t=>{
  const p=provider(),model=paid(t);
  model.fund(p.address);
  const session=await model.signIn(p.wallet,model.options);
  p.wallet.respond=result=>[{...result,signature:new Uint8Array(64)}];
  const input={body:"test",requestId:"sig"};
  await assert.rejects(session.sendPost(input),/verification failed/);
  assert.equal(model.published.length,0);
  assert.equal(model.ledger.postStatus(p.address,"sig").state,"reserved");
  assert.equal(model.ledger.position,0);
  assert.equal(model.ledger.balance(p.address),2n);
  session.close();
  await assert.rejects(session.sendPost(input),/session ended/);
  assert.equal(p.listeners.size,0);
});

test("a 1000-message archive verifies every wallet signature and rejects forged content under a recomputed manifest",async t=>{
  const p=provider(),setup=fixture(),wallet=p.address;
  const {policy,ports,payment}=setup;
  let blob,header;
  const model=createSolanaRoom(policy,{...ports,verifySignature:()=>true,
    finalizedHead:()=>header,manifest:()=>header,readObject:()=>blob,
    sealedHeader:n=>model.ledger.batch(n)?.header,pledgedWal:()=>model.ledger.pledgedWal
  });
  t.after(()=>{model.close();setup.ledger.close();});
  const {ledger}=model;
  ledger.activate(...payment("a",1000n,{wallet},{wallet},{wallet}));
  const grant="tx-ix-a";
  for (let slot=0;slot<1000;slot++) {
    const body="SOL "+slot;
    const event={wallet,grant,slot,body,value:hash(body),kind:"post"};
    const [reply]=await p.wallet.features["solana:signMessage"].signMessage({
      account:p.account,message:Buffer.from(signable(event))
    });
    event.signature=bs58.encode(reply.signature);
    ledger.accept(event,{index:slot+1,id:messageId(event),stored:true,quorum:true});
  }
  const job=ledger.vault.register(1);
  header={...job.header,objectId:job.objectId};
  blob=ledger.batch(1).bytes;
  const page=await (await model.archivedHistory())();
  assert.equal(page.length,1000);
  assert.equal(page[0][3],"SOL 999");
  assert.equal(ledger.balance(wallet),0n);
  blob=blob.replace('"SOL 111"','"SOL 999"');
  header={...header,sha256:hash(blob),blobId:ports.encodeBlobId(blob)};
  header.digest=hash(JSON.stringify([room,1,"genesis",1000,header.size,header.sha256,header.blobId]));
  await assert.rejects((await model.archivedHistory())(),/invalid author/);
});
