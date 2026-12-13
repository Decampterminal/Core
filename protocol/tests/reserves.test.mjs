import test from "node:test";
import assert from "node:assert/strict";
import {createRoom,hash} from "../room.mjs";
import {fixture} from "./fixture.mjs";

const other="0x"+hash("other");
const max=(1n<<64n)-1n;

function noCredit(ledger,receipt) {
  assert.equal(ledger.depositReceipt(receipt),null);
  assert.equal(ledger.walReserve(receipt.wallet,receipt.grant),null);
  assert.equal(ledger.nextTicket(receipt.wallet),null);
  assert.equal(ledger.walletStats(receipt.wallet).topUps,0n);
  assert.equal(ledger.walletHistory(receipt.wallet).entries.length,0);
  assert.equal(ledger.pledgedWal,0n);
}

test("a finalized deposit and a large bridge settlement cannot substitute for an exclusive WAL allocation",()=>{
  const {payment,ledger,ports}=fixture();
  const [r,f]=payment("a",2n,{},{amount:30n});
  const needed=ledger.walRequirement(r);
  assert.equal(needed.requiredWal,20n);
  assert.equal(needed.quantity,2n);
  assert.equal(needed.depositId,f.depositId);
  assert.ok(Object.isFrozen(needed));
  assert.throws(()=>ledger.activate(r),/unfunded/);
  assert.throws(()=>ledger.activate(r,{...f,reserveProof:null}),/unfunded/);
  const original=ports.verifiedWalReserve;
  for (const verifier of [undefined,()=>true,()=>null,async()=>f.reserveProof]) {
    ports.verifiedWalReserve=verifier;
    assert.throws(()=>ledger.activate(r,f),/unfunded/);
  }
  ports.verifiedWalReserve=()=>{throw Error("vault offline");};
  assert.throws(()=>ledger.activate(r,f),/vault offline/);
  noCredit(ledger,r);
  ports.verifiedWalReserve=original;
  const exact={...f,reserveProof:{...f.reserveProof,lockedWal:20n}};
  const first=ledger.activate(r,exact);
  assert.equal(ledger.activate(r,exact),first);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(ledger.pledgedWal,20n);
});

test("only the verified reserve record counts, even when the submitted proof claims a larger amount",()=>{
  const {payment,ledger,ports}=fixture();
  const [r,f]=payment("a",3n,{},{amount:50n});
  const verified={...f.reserveProof,lockedWal:29n};
  ports.verifiedWalReserve=()=>verified;
  assert.throws(()=>ledger.activate(r,f),/unfunded/);
  noCredit(ledger,r);
  verified.lockedWal=40n;
  ledger.activate(r,f);
  verified.lockedWal=1n;
  const saved=ledger.walReserve("a",r.grant);
  assert.ok(Object.isFrozen(saved));
  assert.equal(saved.settledWal,50n);
  assert.equal(saved.lockedWal,40n);
  assert.equal(saved.requiredWal,30n);
  assert.equal(ledger.walReserve("b",r.grant),null);
  assert.equal(ledger.walletStats("a").pledgedWal,30n);
  assert.equal(ledger.pledgedWal,30n);
  assert.equal(ledger.balance("a"),3n);
});

test("reject unfinalized, released, revocable, foreign or misdirected WAL locks before issuing anything",()=>{
  const {payment,ledger,ports}=fixture();
  const [r,f]=payment("a",2n);
  // Simulate an adapter that returns the record without screening its fields.
  ports.verifiedWalReserve=proof=>proof;
  ports.settledWal=proof=>proof;
  for (const final of [false,undefined,"true",1])
    assert.throws(()=>ledger.activate(r,{...f,final}),/unfunded/);
  const bad=[{finalized:false},{finalized:"true"},{state:"pending"},{state:"released"},{state:"spent"},
    {irrevocable:false},{irrevocable:1},{id:other.toUpperCase()},{id:"0x"+"0".repeat(64)},{id:""},
    {chainId:"other"},{id:f.reserveProof.vaultId},{vaultId:other},{coinType:other+"::wal::WAL"},{coinType:"WAL"},
    {room:"other"},{version:"other"},{wallet:"b"},{grant:"other"},
    {depositId:"other"},{fundingId:"other"}];
  for (const field of Object.keys(f.reserveProof)) bad.push({[field]:undefined});
  for (const override of bad)
    assert.throws(()=>ledger.activate(r,{...f,reserveProof:{...f.reserveProof,...override}}),/unfunded/);
  noCredit(ledger,r);
  ledger.activate(r,f);
  assert.equal(ledger.walletStats("a").topUps,1n);
});

test("integer coverage is all-or-nothing, including amounts above Number.MAX_SAFE_INTEGER and u64 bounds",()=>{
  const {ledger,payment,policy,ports}=fixture();
  const quantity=BigInt(Number.MAX_SAFE_INTEGER),cost=quantity*policy.walPerCredit;
  const [r,f]=payment("a",quantity);
  for (const lockedWal of [0n,-1n,cost-1n,cost+1n,max+1n,String(cost),Number(cost),true])
    assert.throws(()=>ledger.activate(r,{...f,reserveProof:{...f.reserveProof,lockedWal}}),/unfunded/);
  for (const amount of [cost-1n,max+1n,Number(cost)])
    assert.throws(()=>ledger.activate(r,{...f,amount}),/unfunded/);
  noCredit(ledger,r);
  ledger.activate(r,f);
  assert.equal(ledger.pledgedWal,cost);
  const large=createRoom({...policy,walPerCredit:max},ports);
  assert.throws(()=>large.activate(r,f),/requirement out of range/);
  assert.equal(large.pledgedWal,0n);
});

test("a WAL object cannot back a second deposit or replace a prior lock after a post is deleted",()=>{
  const {payment,ledger,make,submit}=fixture();
  const [r,f]=payment("a",1n);
  const granted=ledger.activate(r,f);
  submit(make("a",0,submit(make("a",0)),"delete"));
  const [otherReceipt,g]=payment("b",2n);
  const duplicate={...g,reserveProof:{...g.reserveProof,id:f.reserveProof.id}};
  assert.throws(()=>ledger.activate(otherReceipt,duplicate),/reserve already used/);
  assert.throws(()=>ledger.activate(r,{...f,reserveProof:{...f.reserveProof,id:other}}),/reserve conflict/);
  assert.throws(()=>ledger.activate(r,{...f,reserveProof:{...f.reserveProof,state:"released"}}),/unfunded/);
  assert.equal(ledger.activate(r,f),granted);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.balance("b"),0n);
  assert.equal(ledger.pledgedWal,10n);
  ledger.activate(otherReceipt,g);
  assert.equal(ledger.balance("b"),2n);
  assert.equal(ledger.pledgedWal,30n);
});

test("a pinned WAL destination and coverage for the full storage budget and reward are required",()=>{
  const {policy,ports}=fixture();
  for (const change of [{walChainId:""},{walVaultId:"0x1"},{walCoinType:"WAL"},
    {walCoinType:other+"::other::WAL"},{walCoinType:other+"::wal::OTHER"},
    {maxWrite:9001n},{reward:1001n},{reward:-1n},{maxWrite:NaN}])
    assert.throws(()=>createRoom({...policy,...change},ports),/unsafe WAL policy/);
});

test("a short reserve cannot fund the 1000th post and a verified retry can close the batch exactly once",()=>{
  const {ledger,pay,fill,make,submit,ports,vault,calls}=fixture();
  pay("a",500n);pay("b",499n);
  fill(999);
  const source={grant:"last",instructionIndex:1,requestId:"last"};
  const event=make("b",0,"last message","post","last");
  assert.throws(()=>pay("b",1n,source,{id:"last-fund"},{lockedWal:9n}),/unfunded/);
  assert.throws(()=>submit(event),/ticket/);
  assert.equal(ledger.waiting,999);
  assert.equal(ledger.pledgedWal,9990n);
  pay("b",1n,source,{id:"last-fund"});
  submit(event);
  assert.equal(ledger.pledgedWal,10000n);
  const backing=ports.pledgedWal;
  for (const amount of [9999n,10000,"10000"]) {
    ports.pledgedWal=()=>amount;
    assert.throws(()=>vault.register(1),/insufficient credit backing/);
  }
  assert.equal(calls.writes,0);
  ports.pledgedWal=backing;
  assert.equal(vault.register(1),vault.register(1));
  assert.equal(calls.writes,1);
});
