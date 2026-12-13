// The receipt adapter supplies the verified transaction's first signature and
// absolute instruction positions. Never key deposits by the RPC envelope or grant.
import {createHash} from "node:crypto";
import {validId} from "./wallets.mjs";

const alphabet="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
// Check canonical Base58 width without depending on the desktop bundle.
// Each leading '1' encodes a zero byte. The proof adapter verifies the signature.
function base58Bytes(text,size) {
  if (typeof text!=="string" || text.length<size || text.length>Math.ceil(size*8/Math.log2(58))) return false;
  let value=0n,zeros=0;
  for (const letter of text) {
    const digit=alphabet.indexOf(letter);
    if (digit<0) return false;
    if (digit===0 && value===0n) zeros++;
    value=value*58n+BigInt(digit);
  }
  return value>0n && zeros+Math.ceil(value.toString(2).length/8)===size;
}

const index=n=>Number.isSafeInteger(n) && n>=0 && !Object.is(n,-0) && n<=0xffffffff;
const key=fields=>createHash("sha256").update(JSON.stringify(fields)).digest("hex");

export function depositDomain({chainId,programId}) {
  if (!validId(chainId) || !base58Bytes(programId,32)) throw Error("bad deposit policy");
  return Object.freeze({chainId,programId});
}

export function depositId({chainId,programId,txSignature,instructionIndex,innerInstructionIndex}) {
  if (!validId(chainId) || !base58Bytes(programId,32) || !base58Bytes(txSignature,64) ||
      !index(instructionIndex) || !(innerInstructionIndex===null || index(innerInstructionIndex)))
    throw Error("invalid deposit identity");
  return key(["afterbell/solana-deposit/v1",chainId,programId,txSignature,instructionIndex,innerInstructionIndex]);
}

// A wallet can re-sign a request with a fresh blockhash. Use the same key
// before submission and when the finalized deposit is credited.
export function paymentKey({chainId,programId},{payer,requestId}) {
  if (!base58Bytes(payer,32) || !validId(requestId)) throw Error("invalid deposit origin or request");
  return key(["afterbell/charge-request/v1",chainId,programId,payer,requestId]);
}

export function depositKeys(receipt,domain) {
  if (receipt.chainId!==domain.chainId || receipt.programId!==domain.programId)
    throw Error("invalid deposit origin or request");
  return Object.freeze({depositId:depositId(receipt),requestKey:paymentKey(domain,receipt)});
}
