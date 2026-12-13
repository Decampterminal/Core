import {schnorr} from "@noble/curves/secp256k1.js";
import {sha256} from "@noble/hashes/sha2.js";
import {bytesToHex,hexToBytes,randomBytes} from "@noble/hashes/utils.js";
import {isKey,verify} from "./crypto.js";
import {check,checkBody} from "./events.js";

// A public note is a different signed domain from the private peer journal.
// No journal sequence, history hash, backup key, or RPC credential belongs in it.
export const channel="afterbell-global-v1";
export const publicLimit=200,historySeconds=7*86400;
// Only immutable results of this verifier can enter the offline public cache.
const verified=new WeakSet();
export const isVerifiedPublic=note=>verified.has(note);
const domain="Afterbell public chat · v1";
const hex=(text,length)=>typeof text==="string" && text.length===length && /^[a-f0-9]+$/.test(text);
const idOf=e=>bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([0,e.pubkey,e.created_at,e.kind,e.tags,e.content]))));
function body(address,pubkey,time,nonce,text) {
  return [domain,"Public message. Anyone can read and retain it.",address,pubkey,String(time),nonce,JSON.stringify(text)].join("\n");
}
function checkText(text) {
  checkBody(text);
  check(text===text.trim() && !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text));
}
export async function verifyPublic(event,now=Math.floor(Date.now()/1000)) {
  check(event && typeof event==="object" && !Array.isArray(event));
  // Verify a copy. No sender-owned references survive an asynchronous check.
  const {id,kind,created_at:at,pubkey,content:text,sig,tags}=event;
  check(kind===1 && hex(id,64) && hex(pubkey,64) && hex(sig,128) &&
    Number.isSafeInteger(at) && at>0 && at<=now+90);
  checkText(text);
  check(Array.isArray(tags) && tags.length===2 && Array.isArray(tags[0]) && tags[0].length===2 &&
    tags[0][0]==="t" && tags[0][1]===channel && Array.isArray(tags[1]) && tags[1].length===4);
  const [key,address,nonce,signature]=tags[1];
  check(key==="afterbell" && isKey(address) && hex(nonce,32) && typeof signature==="string" && signature.length<=90);
  const clean={id,kind,pubkey,created_at:at,content:text,sig,tags:[["t",channel],[key,address,nonce,signature]]};
  check(idOf(clean)===id && schnorr.verify(hexToBytes(sig),hexToBytes(id),hexToBytes(pubkey)));
  await verify(address,body(address,pubkey,at,nonce,text),signature);
  for(const tag of clean.tags) Object.freeze(tag);
  Object.freeze(clean.tags);
  const note=Object.freeze({id,at:at*1000,text,address,signature,public:true,event:Object.freeze(clean)});
  verified.add(note);
  return note;
}
export function publicSigner(identity,active) {
  let secret;
  return {
    async note(text) {
      check(active());
      checkText(text);
      secret??=schnorr.utils.randomSecretKey();
      const pubkey=bytesToHex(schnorr.getPublicKey(secret));
      const created_at=Math.floor(Date.now()/1000);
      const nonce=bytesToHex(randomBytes(16));
      const {address}=identity;
      const sig=await identity.sign(body(address,pubkey,created_at,nonce,text));
      check(active() && secret && Math.abs(Date.now()/1000-created_at)<120);
      const event={kind:1,pubkey,created_at,tags:[["t",channel],["afterbell",address,nonce,sig]],content:text};
      event.id=idOf(event);
      event.sig=bytesToHex(schnorr.sign(hexToBytes(event.id),secret));
      const verified=await verifyPublic(event);
      check(active());
      return verified;
    },
    clear(){secret?.fill(0);secret=undefined;}
  };
}
