// Optional Wallet Standard adapter for the Node-based paid-room model.
// The renderer and widgets never receive a general-purpose signing function.
import {createPublicKey,verify} from "node:crypto";
import {publicKeyBytes,signatureBytes} from "../chat-core/crypto.js";
import {connect} from "../chat-core/identity.js";
import {createRoom,room,history,archivedHistory} from "./room.mjs";

// Consensus, recovery and archive readers need a synchronous verifier.
function verifyWithKeys(address,text,signature,keys) {
  try {
    if (typeof text!=="string" || !text.isWellFormed()) return false;
    const raw=signatureBytes(signature);
    let key=keys?.get(address);
    if (!key) {
      const x=Buffer.from(publicKeyBytes(address)).toString("base64url");
      key=createPublicKey({format:"jwk",key:{kty:"OKP",crv:"Ed25519",x}});
    }
    if (!verify(null,Buffer.from(text,"utf8"),key,raw)) return false;
    // Only cache validated public keys, never the result of a signature check.
    if (keys && !keys.has(address)) {
      if (keys.size>=256) keys.delete(keys.keys().next().value);
      keys.set(address,key);
    }
    return true;
  } catch {
    return false;
  }
}

export const verifySolanaSignature=(address,text,signature)=>verifyWithKeys(address,text,signature);

export function createSolanaRoom(policy,ports,options) {
  const keys=new Map();
  const verified={...ports,verifySignature:(address,text,sig)=>verifyWithKeys(address,text,sig,keys)};
  const ledger=createRoom(policy,verified,options);
  const {sendPost,deletePost}=ledger;
  const sessions=new Set();
  let closed=false;

  async function signIn(wallet,{publishAndWaitForProof,onLogout,valid=()=>true}={}) {
    const allowed=()=>!closed && valid();
    const identity=await connect(wallet,{scope:room,valid:allowed});
    const {address,expiresAt}=identity;
    function close() {
      sessions.delete(close);
      identity.close();
    }
    try {
      if (!allowed()) throw Error("Login cancelled.");
      identity.onEnd(reason=>{
        sessions.delete(close);
        onLogout?.(reason);
      });
      sessions.add(close);
    } catch (error) {
      close();
      throw error;
    }

    function checkSession(input) {
      if (closed || !identity.active()) throw Error("Wallet session ended.");
      if (input?.wallet!==undefined && input.wallet!==address) throw Error("Wrong wallet.");
    }
    const hooks={
      signText:identity.sign,
      publishAndWaitForProof:typeof publishAndWaitForProof==="function"?event=>{
        checkSession(event);
        return publishAndWaitForProof(event);
      }:undefined
    };
    return Object.freeze({
      address,expiresAt,close,
      get active(){return !closed && identity.active();},
      async sendPost(input) {
        checkSession(input);
        return sendPost({wallet:address,requestId:input.requestId,body:input.body},hooks);
      },
      async deletePost(input) {
        checkSession(input);
        return deletePost({wallet:address,messageId:input.messageId},hooks);
      }
    });
  }
  return Object.freeze({
    ledger,signIn,
    history:(archived=0)=>history(ledger.snapshot(archived),verified),
    archivedHistory:()=>archivedHistory(verified),
    close() {
      closed=true;
      for (const end of sessions) end();
      ledger.close();
      keys.clear();
    }
  });
}
