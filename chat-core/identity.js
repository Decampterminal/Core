import {verify,verifier} from "./crypto.js";
import bs58 from "bs58";
import {getWallets} from "@wallet-standard/app";

const registry = getWallets();
const format = "afterbell-chat-key-v1";
const bytes = value => new TextEncoder().encode(value);
const random = n => crypto.getRandomValues(new Uint8Array(n));
const encode = raw => bs58.encode(new Uint8Array(raw));
export const short = id => id.slice(0,4) + "…" + id.slice(-4);
const loginWindow=120000;
export const sessionLifetime=30*60*1000;
function loginText(address,start,scope="Local and global chat") {
  const origin=globalThis.location?.origin??"afterbell://room";
  return [
    "Afterbell chat login",origin==="null"?"Offline preview":origin,address,scope,
    "Confirm ownership for chat only. No transfer or transaction.",
    "Nonce: "+encode(random(32)),"Issued: "+new Date(start).toISOString(),
    "Expires: "+new Date(start+loginWindow).toISOString()
  ].join("\n");
}
async function authorize(address, sign, extra) {
  const start=Date.now(),challenge=loginText(address,start);
  await verify(address,challenge,await sign(challenge));
  if (Date.now()<start || Date.now()-start>=loginWindow) throw Error("Login expired. Please try again.");
  return {address, sign, ...extra};
}

// This is an app-specific Ed25519 chat identity. It has no transaction API.
async function wrappingKey(password,salt) {
  const secret = await crypto.subtle.importKey("raw",bytes(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey(
    {name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},secret,
    {name:"AES-GCM",length:256},false,["wrapKey","unwrapKey"]
  );
}
const params = (address,iv) => ({name:"AES-GCM",iv,additionalData:bytes(format+"|"+address)});
const base64url = raw => btoa(String.fromCharCode(...raw)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");

async function wrapProfile(key,address,password) {
  const salt = random(16), iv = random(12);
  const wrapped = await crypto.subtle.wrapKey("pkcs8",key,
    await wrappingKey(password,salt),params(address,iv));
  return {format,address,salt:encode(salt),iv:encode(iv),wrapped:encode(wrapped)};
}

export async function createProfile(password) {
  if (password.length < 12) throw Error("Use at least 12 characters.");
  const pair = await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
  const address = encode(await crypto.subtle.exportKey("raw",pair.publicKey));
  return unlock(await wrapProfile(pair.privateKey,address,password),password);
}

export async function importPrivateKey(value,password) {
  if (password.length<12) throw Error("Use at least 12 characters.");
  const text=value.trim();
  const invalid=()=>Error("Enter a valid 64-byte Solana keypair.");
  if (!text || text.length>1024) throw invalid();
  let keypair;
  try {
    if (text.startsWith("[")) {
      const array=JSON.parse(text);
      if (!Array.isArray(array) || array.length!==64 ||
        !array.every(n=>Number.isInteger(n) && n>=0 && n<=255)) throw invalid();
      keypair=Uint8Array.from(array);
      array.fill(0);
    } else keypair=bs58.decode(text);
    if (keypair.length!==64) throw invalid();
    const publicKey=keypair.subarray(32),address=encode(publicKey);
    const key=await crypto.subtle.importKey("jwk",{
      kty:"OKP",crv:"Ed25519",d:base64url(keypair.subarray(0,32)),x:base64url(publicKey)
    },"Ed25519",true,["sign"]);
    const challenge="decamp private key import";
    await verify(address,challenge,encode(await crypto.subtle.sign("Ed25519",key,bytes(challenge))));
    return await wrapProfile(key,address,password);
  } finally {keypair?.fill(0);}
}

export async function unlock(profile,password) {
  const {format:version,address,salt,iv,wrapped} = profile;
  if (version!==format || ![address,salt,iv,wrapped].every(v=>typeof v==="string" && v.length<=160)
      || bs58.decode(address).length!==32 || bs58.decode(salt).length!==16 || bs58.decode(iv).length!==12) {
    throw Error("Choose a decapm chat key file.");
  }
  const key = await crypto.subtle.unwrapKey("pkcs8",bs58.decode(wrapped),
    await wrappingKey(password,bs58.decode(salt)),params(address,bs58.decode(iv)),
    "Ed25519",false,["sign"]);
  const sign = async text => encode(await crypto.subtle.sign("Ed25519",key,bytes(text)));
  return authorize(address,sign,{profile:{format,address,salt,iv,wrapped}});
}

const supported=w=>typeof w?.features?.["standard:connect"]?.connect==="function" &&
  typeof w.features["solana:signMessage"]?.signMessage==="function";
const selected=accounts=>Array.isArray(accounts) && accounts.find(a=>
  Array.isArray(a?.chains) && a.chains.some(c=>typeof c==="string" && c.startsWith("solana:")) &&
  Array.isArray(a.features) && a.features.includes("solana:signMessage"));
const sameAccount=(account,address)=>account?.address===address &&
  account.publicKey instanceof Uint8Array && account.publicKey.length===32 && encode(account.publicKey)===address;
export function wallets() {
  return registry.get().filter(supported);
}

// Internal signer only. A disconnected account cannot revive an outstanding
// prompt by reconnecting with the same address before the promise resolves.
export async function connect(wallet,{valid=()=>true,scope}={}) {
  if (!supported(wallet) || !valid()) throw Error("Wallet unavailable.");
  const account=selected((await wallet.features["standard:connect"].connect()).accounts);
  const address=account?.address;
  if (!account || !sameAccount(account,address) || !valid()) throw Error("Choose a Solana account.");
  let ended=false,unsubscribe,onEnd,timer,ready=false;
  const prompts=new Set();
  const start=Date.now();
  let expiresAt=start+loginWindow;
  function close(reason) {
    if (ended) return;
    ended=true;
    clearTimeout(timer);
    for (const cancel of prompts) cancel();
    try {unsubscribe?.();} finally {if (reason) onEnd?.(reason);}
  }
  const changed=()=>close("Wallet changed. Sign in again.");
  const expired=()=>close("Session expired. Sign in again.");
  function active() {
    if (!ended) {
      if (Date.now()<start || Date.now()>=expiresAt) expired();
      else if (!supported(wallet) || !sameAccount(selected(wallet.accounts),address) ||
        !sameAccount(account,address) || (!ready && !valid())) changed();
    }
    return !ended;
  }
  function requireActive() {
    if (!active()) throw Error("Wallet disconnected or expired.");
  }
  try {
    unsubscribe=wallet.features["standard:events"]?.on("change",({accounts})=>{
      if (accounts!==undefined && !sameAccount(selected(accounts),address)) changed();
    });
    if (ended) unsubscribe?.();
    requireActive();
    timer=setTimeout(expired,loginWindow);
    timer.unref?.();
    const verifySignature=await verifier(address);
    async function sign(text) {
      requireActive();
      let cancel,results;
      const aborted=new Promise((_,reject)=>{
        cancel=()=>reject(Error("Wallet disconnected or expired."));
        prompts.add(cancel);
      });
      try {
        const prompt=Promise.resolve().then(()=>{
          requireActive();
          return wallet.features["solana:signMessage"].signMessage({account,message:bytes(text)});
        });
        results=await Promise.race([aborted,prompt]);
      } finally {prompts.delete(cancel);}
      requireActive();
      const result=results?.[0],expected=bytes(text);
      if (results?.length!==1 || !(result?.signedMessage instanceof Uint8Array) ||
          result.signedMessage.length!==expected.length || !expected.every((b,i)=>result.signedMessage[i]===b) ||
          !(result.signature instanceof Uint8Array) || result.signature.length!==64 ||
          (result.signatureType!==undefined && result.signatureType!=="ed25519")) throw Error("Invalid wallet response.");
      const signature=encode(result.signature);
      await verifySignature(text,signature);
      requireActive();
      return signature;
    }
    await sign(loginText(address,start,scope));
    requireActive();
    ready=true;
    clearTimeout(timer);
    expiresAt=Date.now()+sessionLifetime;
    timer=setTimeout(expired,sessionLifetime);
    timer.unref?.();
    return Object.freeze({address,sign,wallet,active,expiresAt,close,
      onEnd(listener){requireActive();onEnd=listener;}});
  } catch(error) {
    close();
    throw error;
  }
}
