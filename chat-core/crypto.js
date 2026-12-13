import bs58 from "bs58";
import {Point} from "@noble/ed25519";

const bytes=s=>new TextEncoder().encode(s);
export const hash=async text=>bs58.encode(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes(text))));
export function isKey(value) {
  if (typeof value!=="string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  return bs58.decode(value).length===32;
}
export function publicKeyBytes(address) {
  if (!isKey(address)) throw Error("Invalid public key.");
  // Hashes and addresses are both 32 bytes. Only an actual signer must
  // decode to a canonical, non-identity point in the prime-order subgroup.
  const rawKey=bs58.decode(address);
  const point=Point.fromBytes(rawKey,false);
  if (point.is0() || !point.isTorsionFree()) throw Error("Invalid public key.");
  return rawKey;
}
export function signatureBytes(signature) {
  if (typeof signature!=="string" || signature.length>90) throw Error("Invalid signature.");
  const raw=bs58.decode(signature);
  if (raw.length!==64) throw Error("Invalid signature.");
  return raw;
}
export async function verifier(address) {
  const key=await crypto.subtle.importKey("raw",publicKeyBytes(address),"Ed25519",false,["verify"]);
  return async (text,signature)=>{
    if (!await crypto.subtle.verify("Ed25519",key,signatureBytes(signature),bytes(text))) {
      throw Error("Signature verification failed.");
    }
  };
}
export async function verify(address,text,signature) {
  return (await verifier(address))(text,signature);
}
