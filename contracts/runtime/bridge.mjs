import {DatabaseSync} from "node:sqlite";
import {PublicKey} from "@solana/web3.js";
import {Transaction} from "@mysten/sui/transactions";
import * as mayan from "@mayanfinance/swap-sdk";
import bs58 from "bs58";
import {observeCharge} from './charge.mjs';
import {depositKeys} from "../../protocol/deposits.mjs";
import {positiveAmount,quoteCredits} from "../../protocol/credits.mjs";
import {hash,room} from "../../protocol/messages.mjs";

function check(ok,msg) { if(!ok) throw Error(msg); }
const address=x=>typeof x==="string" && /^0x(?!0{64}$)[a-f0-9]{64}$/.test(x);
const integer=x=>typeof x==="string" && /^[1-9]\d{0,19}$/.test(x) && positiveAmount(BigInt(x));
const token=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ata=new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

function eligible(q,p,limits,net,min,now) {
  return ["SWIFT","MCTP","FAST_MCTP"].includes(q?.type) && q.gasless===false &&
    q.fromChain==="solana" && q.toChain==="sui" && q.fromToken?.standard==="spl" &&
    q.fromToken.contract===p.mint && q.toToken?.standard==="suicoin" &&
    q.toToken.contract===p.walCoinType && q.toToken.verifiedAddress===limits.walVerifiedAddress &&
    q.effectiveAmountIn64===String(net) && integer(q.minReceivedBaseUnits) &&
    BigInt(q.minReceivedBaseUnits)>=min && Number.isInteger(q.slippageBps) &&
    q.slippageBps>=0 && q.slippageBps<=limits.maxSlippageBps &&
    integer(q.deadline64) && BigInt(q.deadline64)>BigInt(now+10) &&
    q.priceStat?.status!=="BAD" && typeof q.quoteId==="string" && q.quoteId.length>0;
}

export function buildLock(p,{operator,coinId,depositId,wallet,quantity,requiredWal,maxGas}) {
  const tx=new Transaction();
  tx.setSender(operator);
  tx.setGasBudget(maxGas);
  const [payment]=tx.splitCoins(tx.object(coinId),[tx.pure.u64(requiredWal)]);
  tx.moveCall({target:p.walPackage+"::vault::lock",typeArguments:[p.walCoinType],
    arguments:[tx.object(p.walVaultId),tx.pure.address("0x"+depositId),
      tx.pure.address(new PublicKey(wallet).toBytes()),tx.pure.u64(quantity),payment]});
  return tx;
}

// Only verification ports can supply chain evidence. An SDK response never grants credits.
// Signers must sign only, never broadcast. CAS occurs before either SDK can send.
export function openBridge({database,policy,limits,connection,client,
  verifyDeposit,
  authorizeSolana,signSolana,signSui,lookupSettlement,lookupLock,sdk=mayan}) {
  const p=Object.freeze({...policy}),l=Object.freeze({...limits});
  verifyDeposit??=({txSignature,instructionIndex})=>observeCharge(connection,p,txSignature,instructionIndex);
  const {swapper,operator,maxInput,minWal,maxSlippageBps,maxGas,maxLamports}=l;
  check(positiveAmount(maxInput) && positiveAmount(minWal) && positiveAmount(maxGas) &&
    positiveAmount(maxLamports) && Number.isInteger(maxSlippageBps) &&
    maxSlippageBps>=0 && maxSlippageBps<=10000 && address(operator) &&
    address(p.walPackage) && address(p.walVaultId) && address(l.walVerifiedAddress) &&
    /^0x[a-f0-9]{64}::wal::WAL$/.test(p.walCoinType),"invalid bridge policy");
  const [source]=PublicKey.findProgramAddressSync([new PublicKey(swapper).toBuffer(),
    token.toBuffer(),new PublicKey(p.mint).toBuffer()],ata);
  check(source.toBase58()===p.solanaVault,"operator vault must be the pinned SPL ATA");
  const db=new DatabaseSync(database);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS bridge_jobs(
      depositId TEXT PRIMARY KEY, requestKey TEXT UNIQUE NOT NULL, binding TEXT NOT NULL,
      phase TEXT NOT NULL, signature TEXT UNIQUE, minimum TEXT, settlement TEXT UNIQUE,
      lockDigest TEXT UNIQUE, reserveId TEXT UNIQUE
    ) STRICT;`);
  const get=id=>db.prepare("SELECT * FROM bridge_jobs WHERE depositId=?").get(id);

  async function advance(proof) {
    const d=Object.freeze({...await verifyDeposit(proof)});
    check(d.finalized===true && d.room===room && d.version===p.version &&
      d.mint===p.mint && d.netTokens<=maxInput,"unverified or oversized deposit");
    const {depositId:id,requestKey}=depositKeys(d,p);
    const {quantity,requiredWal}=quoteCredits(p,d.netTokens);
    const minimum=requiredWal>minWal?requiredWal:minWal;
    const wallet=new PublicKey(d.wallet).toBase58();
    check(wallet===d.wallet,"invalid credit wallet");
    const binding=hash(JSON.stringify([room,p.version,p.mint,p.solanaVault,p.walChainId,
      p.walPackage,p.walVaultId,p.walCoinType,swapper,operator,wallet,d.grant,requestKey,
      String(d.netTokens),String(quantity),String(requiredWal)]));
    db.prepare(`INSERT INTO bridge_jobs(depositId,requestKey,binding,phase) VALUES(?,?,?,'ready')
      ON CONFLICT(depositId) DO NOTHING`).run(id,requestKey,binding);
    const job=get(id);
    check(job.binding===binding,"deposit or policy changed");
    if(job.phase==="locked" || job.phase==="refunded") return job;
    check(await connection.getGenesisHash()===p.chainId &&
      (await client.core.getChainIdentifier()).chainIdentifier===p.walChainId,"chain mismatch");
    if(job.phase==="ready") {
      const params={fromChain:"solana",toChain:"sui",fromToken:p.mint,toToken:p.walCoinType,
        amountIn64:String(d.netTokens),slippageBps:maxSlippageBps,swapperAddress:swapper,
        destinationAddress:operator,refundAddress:swapper};
      const quotes=await sdk.fetchQuote(params,{gasless:false,blink:false,fullList:true});
      const now=()=>Math.floor(Date.now()/1000);
      const valid=q=>eligible(q,p,l,d.netTokens,minimum,now());
      const q=quotes.filter(valid).sort((a,b)=>BigInt(a.minReceivedBaseUnits)>BigInt(b.minReceivedBaseUnits)?-1:1)[0];
      check(q,"no permitted Mayan route");
      const bounds=Object.freeze({...params,depositId:id,source:p.solanaVault,quoteId:q.quoteId,
        minimumWal:BigInt(q.minReceivedBaseUnits),maxLamports,walVerifiedAddress:l.walVerifiedAddress});
      const sign=async tx=>{
        check(await authorizeSolana(tx,bounds)===true && valid(q),"transaction denied or expired");
        const signed=await signSolana(tx,bounds);
        const raw=signed.signature??signed.signatures[0];
        check(raw instanceof Uint8Array && raw.length===64 && raw.some(Boolean),"missing transaction signature");
        check(db.prepare(`UPDATE bridge_jobs SET phase='sent', signature=?, minimum=?
          WHERE depositId=? AND phase='ready'`).run(bs58.encode(raw),String(bounds.minimumWal),id).changes===1,
          "swap already sent");
        return signed;
      };
      await sdk.swapFromSolana(q,swapper,operator,null,sign,connection,[],{skipPreflight:false},
        undefined,{refundAddress:swapper,swiftRefundAddress:swapper});
      return get(id);
    }
    if(job.phase==="sent") {
      const result=await lookupSettlement({...job,operator,swapper,policy:p});
      if(!result) return job;
      check(result.finalized===true && result.signature===job.signature,"unverified settlement");
      if(result.state==="refunded") {
        check(result.recipient===swapper && result.mint===p.mint && result.chainId===p.chainId &&
          positiveAmount(result.amount) && result.amount<=d.netTokens,"invalid refund");
        db.prepare("UPDATE bridge_jobs SET phase='refunded' WHERE depositId=? AND phase='sent'").run(id);
        return get(id);
      }
      check(result.state==="settled" && result.chainId===p.walChainId && result.recipient===operator &&
        result.coinType===p.walCoinType && positiveAmount(result.amount) &&
        result.amount>=BigInt(job.minimum) && address(result.coinId) &&
        typeof result.digest==="string" && result.digest.length>0,"invalid WAL settlement");
      const tx=buildLock(p,{operator,coinId:result.coinId,depositId:id,wallet,quantity,requiredWal,maxGas});
      const bytes=await tx.build({client});
      const digest=await Transaction.from(bytes).getDigest();
      const signature=await signSui(bytes,{depositId:id,digest,operator,requiredWal,maxGas});
      check(typeof signature==="string" && signature.length>0,"missing Sui signature");
      check(db.prepare(`UPDATE bridge_jobs SET phase='locking',settlement=?,lockDigest=?
        WHERE depositId=? AND phase='sent'`).run(result.digest,digest,id).changes===1,"lock already sent");
      await client.core.executeTransaction({transaction:bytes,signatures:[signature]});
      return get(id);
    }
    check(job.phase==="locking","invalid job state");
    const lock=await lookupLock({...job,policy:p,wallet,quantity,requiredWal});
    if(!lock) return job;
    check(lock.finalized===true && lock.digest===job.lockDigest && lock.depositId===id &&
      lock.vaultId===p.walVaultId && lock.chainId===p.walChainId && lock.coinType===p.walCoinType &&
      lock.wallet===wallet && lock.lockedWal===requiredWal && address(lock.id),"invalid lock");
    db.prepare("UPDATE bridge_jobs SET phase='locked',reserveId=? WHERE depositId=? AND phase='locking'").run(lock.id,id);
    return get(id);
  }
  return Object.freeze({advance,status:get,close:()=>db.close()});
}

