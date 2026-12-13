import test from "node:test";
import assert from "node:assert/strict";
import {createRoom} from "../room.mjs";
import {depositId} from "../deposits.mjs";
import {fixture} from "./fixture.mjs";

test("the verified transfer determines the receipt even when notification IDs and payloads change",()=>{
  const {ledger,ports,payment,submit,make}=fixture();
  const [receipt,funding]=payment("a",2n);
  const [other]=payment("b",1n);
  // The adapter resolves opaque notifications. Fields supplied by the caller are untrusted.
  ports.finalizedDeposit=proof=>proof.confirmed?receipt:null;
  ports.settledWal=proof=>proof.indexed?funding:null;
  const notification={...other,confirmed:true,notificationId:1};
  assert.equal(ledger.depositReceipt(notification),null);
  const first=ledger.activate(notification,{indexed:true});
  assert.ok(Object.isFrozen(first));
  assert.equal(first.depositId,"3ea6360c2cf7a9edd6567db31683481cb48341b761d5c9cc72003886b5ebd3f9");
  assert.equal(ledger.walletHistory("a").entries[0].depositId,first.depositId);
  const id=submit(make("a",0));
  submit(make("a",0,id,"delete"));
  const retry={confirmed:true,notificationId:2};
  assert.equal(ledger.depositReceipt(retry),first);
  assert.equal(ledger.activate(retry,{indexed:true,relay:2}),first);
  assert.throws(()=>ledger.activate({confirmed:false},{indexed:true}),/invalid deposit/);
  assert.throws(()=>ledger.activate(retry,{indexed:false}),/unfunded/);
  assert.equal(ledger.nextTicket("a").slot,1);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.balance("b"),0n);
  assert.equal(ledger.walletStats("a").topUps,1n);
  assert.equal(ledger.pledgedWal,20n);
});

test("an already credited transfer cannot be renamed, redirected or resized under fresh grant and WAL IDs",()=>{
  const {ledger,payment,ports}=fixture();
  const [r,f]=payment("a",2n);
  ledger.activate(r,f);
  const original=ledger.walletStats("a");
  const [other]=payment("b",1n);
  const settle=ports.settledWal;
  ports.settledWal=()=>assert.fail("conflicting transfers must stop before WAL lookup");
  for (const change of [{},{wallet:"b",payer:other.payer},{netTokens:5n},{requestId:"another"}]) {
    const alias={...r,grant:"alias",...change};
    assert.throws(()=>ledger.activate(alias,{...f,id:"fresh",wallet:alias.wallet,grant:"alias"}),/deposit already used/);
    assert.throws(()=>ledger.depositReceipt(alias),/deposit already used/);
  }
  for (const change of [{instructionIndex:1},{txSignature:other.txSignature},{payer:other.payer},
    {requestId:"another"},{wallet:"b"}]) assert.throws(()=>ledger.activate({...r,...change},f),/grant conflict/);
  ports.settledWal=settle;
  assert.throws(()=>ledger.activate(r,{...f,id:"fresh"}),/funding conflict/);
  assert.deepEqual(ledger.walletStats("a"),original);
  assert.equal(ledger.walletStats("b").topUps,0n);
  assert.equal(ledger.pledgedWal,20n);
  assert.equal(ledger.grantStats("a","alias"),null);
});

test("one signature may include several independently authorized transfers, each credited exactly once",()=>{
  const {ledger,pay}=fixture();
  const ids=new Set();
  for (const [instructionIndex,innerInstructionIndex] of [[0,null],[0,0],[0,1],[1,null],[1,0]]) {
    const n=ids.size;
    const at={grant:"g"+n,instructionIndex,innerInstructionIndex,requestId:"req"+n};
    const grant=pay("a",1n,at,{id:"wal"+n});
    assert.equal(pay("a",1n,{...at,rpc:"fallback"},{id:"wal"+n}),grant);
    ids.add(grant.depositId);
  }
  assert.equal(ids.size,5);
  assert.equal(ledger.balance("a"),5n);
  assert.equal(ledger.pledgedWal,50n);
});

test("a new transaction signature for the same payer request cannot pay twice, even to another chat address",()=>{
  const {ledger,payment}=fixture();
  const [a,f]=payment("a",1n),[b,g]=payment("b",1n);
  ledger.activate(a,f);
  assert.notEqual(a.txSignature,b.txSignature);
  assert.equal(a.requestId,b.requestId);
  assert.throws(()=>ledger.activate({...b,payer:a.payer},g),/request already used/);
  assert.equal(ledger.balance("b"),0n);
  // The failed attempt did not consume the new transfer, WAL receipt or grant.
  ledger.activate(b,g);
  assert.equal(ledger.balance("b"),1n);
  assert.equal(ledger.pledgedWal,20n);
});

test("unconfirmed deposits and mismatched funding never consume an idempotency key",()=>{
  const {ledger,payment}=fixture();
  const [r,f]=payment("a",2n);
  const [other]=payment("b",2n);
  assert.throws(()=>ledger.activate({...r,finalized:false},f),/invalid deposit/);
  for (const bad of [{final:false},{amount:19n},{depositId:undefined},{depositId:depositId(other)}]) {
    assert.throws(()=>ledger.activate(r,{...f,...bad}),/unfunded/);
    assert.equal(ledger.depositReceipt(r),null);
  }
  assert.equal(ledger.pledgedWal,0n);
  const grant=ledger.activate(r,f);
  assert.equal(ledger.depositReceipt(r),grant);
  assert.equal(ledger.balance("a"),2n);
});

test("reject incomplete or non-canonical transfer positions, foreign chain/program and malformed identifiers",()=>{
  const {ledger,payment,policy,ports}=fixture();
  const [r,f]=payment("a",1n);
  assert.throws(()=>createRoom({...policy,chainId:""},ports),/deposit policy/);
  assert.throws(()=>createRoom({...policy,programId:undefined},ports),/deposit policy/);
  for (const field of ["chainId","programId","txSignature","instructionIndex","innerInstructionIndex","payer","requestId"]) {
    const incomplete={...r};
    delete incomplete[field];
    assert.throws(()=>ledger.activate(incomplete,f),/invalid deposit/);
  }
  for (const invalid of [-1,-0,1.1,"0",0x100000000,NaN,Infinity,0n]) {
    for (const field of ["instructionIndex","innerInstructionIndex"]) {
      assert.throws(()=>ledger.activate({...r,[field]:invalid},f),/invalid deposit/);
    }
  }
  for (const change of [{chainId:"another-chain"},{programId:r.payer},{payer:"bad"},{requestId:""},
    {requestId:" padded"},{requestId:17},{txSignature:"0".repeat(87)},{txSignature:"1"+r.txSignature},
    {txSignature:r.txSignature.slice(1)},{txSignature:"1".repeat(64)},{instructionIndex:null}]) {
    assert.throws(()=>ledger.activate({...r,...change},f),/invalid deposit/);
  }
  assert.equal(ledger.walletHistory("a").entries.length,0);
  ledger.activate(r,f);
  assert.equal(ledger.balance("a"),1n);
});
