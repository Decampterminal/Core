import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PublicKey} from "@solana/web3.js";
import {Inputs,Transaction} from "@mysten/sui/transactions";
import bs58 from "bs58";
import {room} from "../../protocol/messages.mjs";
import {depositId} from "../../protocol/deposits.mjs";
import {openBridge} from "../runtime/bridge.mjs";

const pk=i=>new PublicKey(Buffer.alloc(32,i));
const addr=i=>"0x"+String(i).repeat(64);
const ata=PublicKey.findProgramAddressSync([pk(1).toBuffer(),
  new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").toBuffer(),pk(2).toBuffer()],
  new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"))[0];
const policy={mint:String(pk(2)),solanaVault:String(ata),walPackage:addr(1),walVaultId:addr(2),
  walCoinType:addr(3)+"::wal::WAL",chainId:"sol",walChainId:"sui",programId:String(pk(3)),
  unitPrice:5n,walPerCredit:10n,version:"v1"};
const limits={swapper:String(pk(1)),operator:addr(5),maxInput:10n,minWal:19n,maxSlippageBps:50,
  maxGas:10000n,maxLamports:20n,walVerifiedAddress:addr(7)};
const receipt={...policy,payer:String(pk(5)),requestId:"order",wallet:String(pk(4)),room,
  netTokens:10n,txSignature:bs58.encode(Buffer.alloc(64,1)),instructionIndex:0,
  innerInstructionIndex:null,finalized:true};
receipt.grant=depositId(receipt);
const route={type:"SWIFT",gasless:false,fromChain:"solana",toChain:"sui",
  fromToken:{contract:policy.mint,standard:"spl"},toToken:{standard:"suicoin",
    contract:policy.walCoinType,verifiedAddress:addr(7)},effectiveAmountIn64:"10",
  minReceivedBaseUnits:"21",deadline64:String(Math.floor(Date.now()/1000)+1800),
  slippageBps:50,quoteId:"q1"};

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),"afterbell-bridge-"));
  let bridge;
  const state={swaps:0,locks:0,route,receipt};
  const config={database:join(dir,"jobs.sqlite"),policy,limits,verifyDeposit:()=>state.receipt,
    connection:{getGenesisHash:async()=>"sol"},
    client:{core:{getChainIdentifier:()=>({chainIdentifier:"sui"}),
      resolveTransactionPlugin:()=>async(data,_,next)=>{
        const ref={version:"1",digest:String(pk(9))};
        data.gasData.price="1";
        data.gasData.payment=[{...ref,objectId:addr(8)}];
        data.inputs=data.inputs.map(x=>x.UnresolvedObject?
          Inputs.ObjectRef({...ref,objectId:x.UnresolvedObject.objectId}):x);
        await next();
      },
      executeTransaction:({transaction})=>{
        const commands=Transaction.from(transaction).getData().commands;
        assert.equal(commands[0].$kind,"SplitCoins");
        assert.equal(commands[1].MoveCall.function,"lock");
        state.locks++;
        throw Error("lock response lost");
      }}},
    authorizeSolana:(_,bounds)=>bounds.maxLamports===20n && !state.deny,
    signSolana:()=>({signature:Buffer.alloc(64,2)}),signSui:()=>"local-test",
    sdk:{fetchQuote:()=>[state.route],swapFromSolana:async(q,s,d,ref,sign)=>{
      await sign({});
      state.swaps++;
      if(state.lost) throw Error("response lost");
    }},
    lookupSettlement:()=>state.result,lookupLock:()=>state.lock};
  state.config=config; state.open=()=>{bridge?.close();bridge=openBridge(config);return bridge;};
  t.after(()=>{state.cleanup?.();bridge?.close();rmSync(dir,{recursive:true,force:true});});
  return state;
}

test("crash recovery across swap and Sui lock never resubmits",async t=>{
  const s=setup(t);
  s.lost=true;
  await assert.rejects(s.open().advance(),/response lost/);
  const b=s.open(),job=await b.advance();
  assert.equal(job.phase,"sent");
  s.result={finalized:true,signature:job.signature,state:"settled",chainId:"sui",recipient:limits.operator,
    coinType:policy.walCoinType,amount:20n,coinId:addr(6),digest:"bridge"};
  await assert.rejects(b.advance(),/invalid WAL/);
  s.result.amount=21n;
  await assert.rejects(b.advance(),/lock response lost/);
  const c=s.open(),locked=await c.advance();
  assert.equal(locked.phase,"locking");
  s.lock={finalized:true,digest:locked.lockDigest,depositId:job.depositId,vaultId:policy.walVaultId,
    chainId:"sui",coinType:policy.walCoinType,wallet:receipt.wallet,lockedWal:20n,id:addr(9)};
  assert.equal((await c.advance()).phase,"locked");
  assert.equal((await s.open().advance()).reserveId,addr(9));
  assert.equal(s.swaps,1);
  assert.equal(s.locks,1);
});

test("bad routes, deposits and denied wallet policy cannot transfer",async t=>{
  const s=setup(t),b=s.open();
  for(const override of [{minReceivedBaseUnits:"19"},{slippageBps:51},{deadline64:"1"},
    {effectiveAmountIn64:"11"},{toChain:"solana"},{gasless:true},{toToken:{}}]) {
    s.route={...route,...override};
    await assert.rejects(b.advance(),/permitted/);
  }
  s.route=route;
  s.deny=true;
  await assert.rejects(b.advance(),/denied/);
  s.receipt={...receipt,finalized:false};
  await assert.rejects(b.advance(),/unverified/);
  s.receipt={...receipt,wallet:String(pk(8))};
  await assert.rejects(b.advance(),/changed/);
  assert.equal(s.swaps,0);
});

test("concurrent callbacks send only once and refunds never fund credits",async t=>{
  const s=setup(t),b=s.open();
  await Promise.allSettled([b.advance(),b.advance()]);
  assert.equal(s.swaps,1);
  const job=b.status(receipt.grant);
  s.result={finalized:true,signature:job.signature,state:"refunded",chainId:"sol",
    recipient:limits.swapper,mint:policy.mint,amount:9n};
  assert.equal((await b.advance()).phase,"refunded");
  assert.equal((await b.advance()).phase,"refunded");
  assert.equal(s.locks,0);
});

import {generateKeyPairSync} from "node:crypto";
import {attest} from "../runtime/issuance.mjs";
import {openPaidRoom,pay,paymentWorker} from "../runtime/payments.mjs";

test("charge -> bridge -> WAL lock -> quorum credit -> journal replay",async t=>{
  const s=setup(t),{connection,client,database}=s.config;
  const keys=Array.from({length:4},()=>generateKeyPairSync("ed25519"));
  const validators=keys.map(x=>x.publicKey);
  const p={...policy,maxWrite:9000n,reward:1000n,minEpochs:3};
  const open=()=>openPaidRoom({policy:p,validators,shards:10,database:database+".room"});
  let app=open();
  s.cleanup=()=>app.close();
  const {ledger}=app;
  const input={payer:receipt.payer,requestId:"a".repeat(64),wallet:receipt.wallet,source:String(pk(8)),netTokens:10n};
  const ref={txSignature:receipt.txSignature,instructionIndex:0};
  let ix;
  const submit=async i=>{assert.equal(ix,undefined);ix=i;return ref};
  await pay({ledger,policy:p,connection,input,submit});
  await pay({ledger,policy:p,connection,input,submit});
  const accounts=ix.keys.map(k=>k.pubkey);
  connection.getParsedTransaction=async()=>({slot:1,meta:{err:null},transaction:{
    signatures:[ref.txSignature],message:{accountKeys:ix.keys.map(k=>({...k,signer:k.isSigner})),
      instructions:[{accounts,programId:ix.programId,data:bs58.encode(ix.data)}]}}});
  connection.getAccountInfo=async()=>({owner:ix.programId,
    data:Buffer.concat([ix.data,...[0,2,3].map(i=>accounts[i].toBuffer())])});
  const observers=keys.map(({privateKey})=>target=>attest({connection,sui:client,policy:p,privateKey},target));
  const worker=paymentWorker({...s.config,ledger,validators,observers,policy:p});
  s.cleanup=()=>{worker.close();app.close()};
  const job=await worker.advance(ref);
  assert.equal(job.phase,"sent");
  s.result={finalized:true,signature:job.signature,state:"settled",chainId:"sui",recipient:limits.operator,
    coinType:p.walCoinType,amount:21n,coinId:addr(6),digest:"bridge"};
  await assert.rejects(worker.advance(ref),/lock response lost/);
  const {lockDigest}=worker.status(job.depositId);
  s.lock={finalized:true,digest:lockDigest,depositId:job.depositId,vaultId:p.walVaultId,
    chainId:"sui",coinType:p.walCoinType,wallet:input.wallet,lockedWal:20n,id:addr(9)};
  const content=Buffer.concat([Buffer.from(addr(9).slice(2),"hex"),Buffer.from(p.walVaultId.slice(2),"hex"),
    Buffer.from(job.depositId,"hex"),pk(4).toBuffer(),Buffer.alloc(16)]);
  content.writeBigUInt64LE(2n,128);
  client.core.getObject=async()=>({object:{content,previousTransaction:lockDigest,objectId:addr(9),
    type:p.walPackage+"::vault::Reserve<"+p.walCoinType+">",owner:{$kind:"Immutable"}}});
  await assert.rejects(worker.advance(ref),/quorum/);
  assert.equal(ledger.balance(input.wallet),0n);
  content.writeBigUInt64LE(20n,136);
  observers[0]=()=>{throw Error("offline")};
  const {proof,grant}=await worker.advance(ref);
  assert.equal(grant.quantity,2n);
  assert.equal((await worker.advance(ref)).grant.quantity,2n);
  assert.equal(ledger.balance(input.wallet),2n);
  assert.throws(()=>ledger.activate({...proof,claim:{...proof.claim,amount:"20"}},proof),/issuance/);
  assert.throws(()=>ledger.activate({...proof,votes:Array(3).fill(proof.votes[0])},proof),/issuance/);
  app.close();
  app=open();
  assert.equal(app.ledger.balance(input.wallet),2n);
  assert.equal(s.swaps,1);
  assert.equal(s.locks,1);
});

