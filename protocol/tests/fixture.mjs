import {generateKeyPairSync,sign,verify} from "node:crypto";
import {createRoom,room,hash,messageId,signable} from "../room.mjs";
import {depositId} from "../deposits.mjs";

const payer={a:"4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",b:"8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR"};
const signature={
  a:"2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6ijwfYmfZYsKRxboQMPh3R4kUhXRVdtSXFXMheka4Rc4P2",
  b:"3L3RY5sT8K4kyEnqhizwaqxLEbcYvpGrGPNEYRwtbCSUtL6YL86jdrvCbohnP5q8VxQ3qzGmt3W3iQJW97rD7m3"
};

// Synthetic proof ports. Neither these fixtures nor their prices enter the app.
export function fixture(options,keys={a:generateKeyPairSync("ed25519"),b:generateKeyPairSync("ed25519")},policyOverrides={}) {
  const policy={mint:"test-mint",version:"test-v1",unitPrice:5n,walPerCredit:10n,
    chainId:"solana-test",programId:"GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq",
    walChainId:"sui-test",walVaultId:"0x"+hash("test vault"),walCoinType:"0x"+hash("test WAL")+"::wal::WAL",
    maxWrite:9000n,reward:1000n,minEpochs:3,...policyOverrides};
  const calls={writes:0,payments:0},payouts=new Map();
  const ports={
    finalizedDeposit:r=>r?.finalized===true?r:null,settledWal:f=>f?.final===true?f:null,
    verifiedWalReserve:proof=>proof?.finalized===true?proof:null,
    verifySignature:(wallet,text,sig)=>verify(null,Buffer.from(text),keys[wallet].publicKey,Buffer.from(sig,"base64")),
    verifyOrder:(p,n,id)=>p?.index===n && p.id===id && p.stored && p.quorum,
    encodeBlobId:bytes=>"simulated-"+hash(bytes),
    sealedHeader:n=>ledger.batch(n)?.header,pledgedWal:()=>ledger.pledgedWal,
    reserveAndRegister:(h,fee,minEpochs,record)=>{
      record({finalized:true,digest:h.digest,objectId:"object-"+h.number,fee,minEpochs,
        paymentId:"storage-"+h.digest,chainId:policy.walChainId,vaultId:policy.walVaultId,coinType:policy.walCoinType});
      calls.writes++;
    },
    verifiedRegistration:proof=>proof?.finalized===true?proof:null,
    quoteWal:()=>4000n,epoch:()=>12,certifier:proof=>proof.keeper,
    verifiedBlob:(_,proof)=>proof.blob,
    rewardOnce(digest,keeper,amount,objectId) {
      calls.payments++;
      const receipt={finalized:true,paymentId:"reward-"+digest,chainId:policy.walChainId,
        vaultId:policy.walVaultId,coinType:policy.walCoinType,digest,keeper,amount,objectId};
      payouts.set(digest,receipt);
      return receipt;
    },
    rewardReceipt:digest=>payouts.get(digest),
    verifiedReward:proof=>proof?.finalized===true?proof:null,
    manifest:n=>vault.manifest(n),readObject:id=>ledger.batch(Number(id.split("-").at(-1))).bytes
  };
  const ledger=createRoom(policy,ports,options),vault=ledger.vault;
  function payment(wallet,quantity,source={},dest={},lock={}) {
    const receipt={wallet,room,grant:"tx-ix-"+wallet,version:policy.version,mint:policy.mint,
      chainId:policy.chainId,programId:policy.programId,txSignature:signature[wallet],
      instructionIndex:0,innerInstructionIndex:null,payer:payer[wallet],requestId:"request-1",
      finalized:true,netTokens:quantity*policy.unitPrice,...source};
    const funding={wallet,grant:receipt.grant,id:"fund-"+wallet,depositId:depositId(receipt),
      amount:quantity*policy.walPerCredit,final:true,...dest};
    if (!Object.hasOwn(dest,"reserveProof")) {
      funding.reserveProof={id:"0x"+hash("lock-"+funding.depositId),chainId:policy.walChainId,
        vaultId:policy.walVaultId,coinType:policy.walCoinType,room,version:policy.version,
        wallet,grant:receipt.grant,depositId:funding.depositId,fundingId:funding.id,
        lockedWal:funding.amount,finalized:true,state:"locked",irrevocable:true,...lock};
    }
    return [receipt,funding];
  }
  const pay=(...args)=>ledger.activate(...payment(...args));
  function make(wallet,slot,body="post "+slot,kind="post",grant="tx-ix-"+wallet) {
    const e={wallet,kind,grant,slot,value:kind==="post"?hash(body):body};
    e.signature=sign(null,Buffer.from(signable(e)),keys[wallet].privateKey).toString("base64");
    return kind==="post"?{...e,body}:e;
  }
  function submit(e,proof={}) {
    return ledger.accept(e,{index:ledger.position+1,id:messageId(e),stored:true,quorum:true,...proof});
  }
  function fill(count,first=0) {
    for(let i=first;i<first+count;i++) submit(make(i%2?"b":"a",Math.floor(i/2),"global "+i));
  }
  function certify(n,changes={}) {
    const h=ledger.batch(n).header;
    return vault.certify(n,{keeper:"public-keeper",blob:{objectId:"object-"+n,blobId:h.blobId,size:h.size,
      deletable:false,certifiedEpoch:12,endEpoch:15,...changes}});
  }
  return {ledger,vault,ports,make,submit,pay,payment,fill,certify,calls,keys,policy};
}
