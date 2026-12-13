import {test} from "node:test";
import assert from "node:assert/strict";
import {createCipheriv,createDecipheriv,pbkdf2Sync,randomBytes} from "node:crypto";
import {createProfile,unlock} from "../identity.js";
import {createEvent,empty,extend} from "../events.js";
import {maxBackup,openHistory,sealHistory,openTransfer,sealTransfer} from "../backup.js";

globalThis.location=new URL("https://chat.test");
const original="Original key passphrase",password="Independent transfer passphrase";
const identity=await createProfile(original);
const {address}=identity;
const chain=await extend(address,empty(),[await createEvent(identity,empty(),"message","Private text")]);
const logs=new Map([[address,chain.rows]]);
const move=await sealTransfer(identity,logs,password);

test("transfer uses fresh salt and IV, keeps the wrapped key and requires the original key passphrase to sign",async()=>{
  const again=await sealTransfer(identity,logs,password);
  const offset="Afterbell device transfer v1\n".length;
  for (const [start,end] of [[offset,offset+16],[offset+16,offset+28]]) {
    assert.notDeepEqual(await move.slice(start,end).arrayBuffer(),await again.slice(start,end).arrayBuffer());
  }
  const {profile,summary,chains}=await openTransfer(move,password);
  assert.deepEqual(profile,identity.profile);
  assert.deepEqual(Object.keys(profile).sort(),["address","format","iv","salt","wrapped"]);
  assert.deepEqual(Object.keys(summary).sort(),["address","authors","createdAt","messages"]);
  assert.ok(Object.isFrozen(summary));
  assert.equal(summary.address,address);
  assert.equal(summary.messages,1);
  assert.deepEqual(chains.get(address).rows,chain.rows);
  await assert.rejects(unlock(profile,password));
  const signer=await unlock(profile,original);
  const next=await createEvent(signer,chain,"message","Continued");
  assert.equal((await extend(address,chain,[next])).rows.length,2);
});

test("wallet keys cannot be transferred and history and transfer envelopes cannot be interchanged",async()=>{
  const wallet={...identity,wallet:{}};
  await assert.rejects(sealTransfer(wallet,logs,password));
  await assert.rejects(sealTransfer({...identity,profile:undefined},logs,password));
  const history=await sealHistory(wallet,logs,password);
  assert.deepEqual((await openHistory(address,history,password)).get(address).rows,chain.rows);
  await assert.rejects(openTransfer(history,password));
  await assert.rejects(openHistory(address,move,password));
  for(const pass of ["","short",password+"\ud800","a".repeat(257)]) await assert.rejects(sealTransfer(identity,logs,pass));
  await assert.rejects(openTransfer(move.slice(0,-1),password));
  await assert.rejects(openTransfer(move,password,()=>false));
  const oversized=new Blob([new Uint8Array(maxBackup+1)]);
  await assert.rejects(openTransfer(oversized,password));
});

test("knowing the file passphrase does not authorize changing the signed export time",async()=>{
  // Decode the portable format independently of the Web Crypto implementation.
  const bytes=Buffer.from(await move.arrayBuffer());
  const prefix=Buffer.from("Afterbell device transfer v1\n");
  assert.ok(bytes.subarray(0,prefix.length).equals(prefix));
  const salt=bytes.subarray(prefix.length,prefix.length+16);
  const iv=bytes.subarray(prefix.length+16,prefix.length+28);
  const key=pbkdf2Sync(password,salt,600000,32,"sha256");
  const aad=Buffer.from("Afterbell device transfer v1|");
  const decrypt=createDecipheriv("aes-256-gcm",key,iv);
  decrypt.setAAD(aad);
  decrypt.setAuthTag(bytes.subarray(-16));
  const clear=Buffer.concat([decrypt.update(bytes.subarray(prefix.length+28,-16)),decrypt.final()]);
  const envelope=JSON.parse(clear);
  const fields=JSON.parse(envelope.body);
  assert.deepEqual(fields[1],identity.profile);
  assert.deepEqual(fields[2],[...logs]);
  fields[0]-=1;
  envelope.body=JSON.stringify(fields);
  const fresh=randomBytes(12);
  const encrypt=createCipheriv("aes-256-gcm",key,fresh);
  encrypt.setAAD(aad);
  const ciphertext=encrypt.update(JSON.stringify(envelope));
  const altered=new Blob([prefix,salt,fresh,ciphertext,encrypt.final(),encrypt.getAuthTag()]);
  await assert.rejects(openTransfer(altered,password),/Signature verification failed/);
});

test("signed manifests cannot legitimize an edited message, a missing event or another author's signature",async()=>{
  const other=await createProfile(original);
  const row=chain.rows[0];
  for(const altered of [{text:"Changed"},{seq:2},{sig:await other.sign("not this event")}]) {
    const bad=new Map([[address,[{...row,...altered}]]]);
    await assert.rejects(openTransfer(await sealTransfer(identity,bad,password),password));
  }
  await assert.rejects(sealTransfer({...identity,sign:other.sign},logs,password));
  const deleted=await extend(address,chain,[await createEvent(identity,chain,"delete",row)]);
  const redacted=new Map([[address,deleted.rows]]);
  const result=await openTransfer(await sealTransfer(identity,redacted,password),password);
  assert.equal(result.summary.messages,0);
  assert.equal(result.chains.get(address).rows[0].text,null);
  const unredacted=new Map([[address,[row,deleted.rows[1]]]]);
  await assert.rejects(openTransfer(await sealTransfer(identity,unredacted,password),password));
});
