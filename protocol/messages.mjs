import {createHash} from "node:crypto";
import {validId} from "./wallets.mjs";

export const room="afterbell/public-room/paid/v2";
export const hash=data=>createHash("sha256").update(data).digest("hex");
export const validBody=s=>typeof s==="string" && s.isWellFormed() && s.trim() && !s.includes("\0") && s.length<=500;
export const validSlot=n=>Number.isSafeInteger(n) && n>=0 && !Object.is(n,-0);
export const validRetryKey=key=>typeof key==="string" && /^[a-f0-9]{64}$/.test(key);
export function postRequestKey(wallet,requestId) {
  if (!validId(wallet) || !validId(requestId)) throw Error("invalid post request");
  return hash(JSON.stringify([room,"post-request/v1",wallet,requestId]));
}
export function signable(e) {
  // Preserve the exact signed bytes of older posts and deletion events.
  const fields=[room,e.kind,e.wallet,e.grant,e.slot,e.value];
  if (e.retryKey!==undefined) fields.push(e.retryKey);
  return JSON.stringify(fields);
}
export const messageId=e=>hash(signable(e));

const check=(ok,label)=>{if (!ok) throw Error(label);};
function post(wallet,grant,slot,body,retryKey) {
  const event={kind:"post",wallet,grant,slot,value:hash(body),body};
  if (retryKey!=null) event.retryKey=retryKey;
  return event;
}

// Raw request IDs stay local. Another device can commit the same signed
// request key under a different ticket before this outbox receives its ACK.
export function outgoingPosts(wallets,ports,store) {
  const nextTicket=wallet=>wallets.nextTicket(wallet,store.skipHeld);
  function lookup(wallet,requestId) {
    check(validId(wallet) && validId(requestId),"invalid post request");
    return store.get(wallet,requestId);
  }
  function confirmed(wallet,requestId,body) {
    const original=wallets.posted(wallet,postRequestKey(wallet,requestId));
    if (!original) return null;
    if (body!==undefined) check(hash(body)===original.value,"post request conflict");
    return Object.freeze({wallet,requestId,grant:original.grant,slot:original.slot,messageId:original.id,
      state:original.deleted?"deleted":"confirmed",event:null});
  }
  function describe(row) {
    const {wallet,requestId,grant,slot,body,signature,retryKey}=row;
    check(validId(wallet) && validId(requestId) && validId(grant) && validSlot(slot) &&
      /^[a-f0-9]{64}$/.test(row.messageId),"invalid outbox record");
    check(retryKey===null || retryKey===postRequestKey(wallet,requestId),"outbox request mismatch");
    const spent=wallets.ticket(row);
    const ref={wallet,requestId,grant,slot,messageId:row.messageId};
    if (spent) {
      check(body===null && signature===null,"unresolved outbox record");
      const state=spent.id!==row.messageId?"conflict":spent.deleted?"deleted":"confirmed";
      return Object.freeze({...ref,state,event:null});
    }
    check(validBody(body),"missing outbox body");
    const event=post(wallet,grant,slot,body,retryKey);
    check(messageId(event)===row.messageId,"outbox message mismatch");
    if (signature!==null) {
      check(validId(signature) && ports.verifySignature(wallet,signable(event),signature)===true,"bad signature");
      event.signature=signature;
    }
    return Object.freeze({...ref,state:signature===null?"reserved":"queued",event:Object.freeze(event)});
  }
  function preparePost({wallet,requestId,body}={}) {
    check(validBody(body),"invalid body");
    const prior=confirmed(wallet,requestId,body);
    if (prior) return prior;
    const old=lookup(wallet,requestId);
    if (old) {
      check(messageId(post(wallet,old.grant,old.slot,body,old.retryKey))===old.messageId,"post request conflict");
      return describe(old);
    }
    const ticket=nextTicket(wallet);
    check(ticket,"no available ticket");
    const retryKey=postRequestKey(wallet,requestId);
    const event=post(wallet,ticket.grant,ticket.slot,body,retryKey);
    const row={...ticket,requestId,body,retryKey,messageId:messageId(event),signature:null};
    store.reserve(row);
    return describe(row);
  }
  function queuePost({wallet,requestId,signature,body}={}) {
    if (body!==undefined) check(validBody(body),"invalid body");
    const prior=confirmed(wallet,requestId,body);
    if (prior) return prior;
    const row=lookup(wallet,requestId);
    check(row,"unknown post request");
    if (row.body===null) return describe(row);
    if (body!==undefined) check(body===row.body,"post request conflict");
    check(validId(signature),"bad signature");
    if (row.signature!==null) {
      check(signature===row.signature,"signature conflict");
      return describe(row);
    }
    const queued=describe({...row,signature});
    store.sign(row,signature);
    return queued;
  }
  function cancelPost({wallet,requestId}={}) {
    const row=lookup(wallet,requestId);
    if (!row) return false;
    check(row.body!==null && row.signature===null,"ticket already signed or spent");
    store.cancel(row);
    return true;
  }
  function postStatus(wallet,requestId) {
    const prior=confirmed(wallet,requestId);
    if (prior) return prior;
    const row=lookup(wallet,requestId);
    return row?describe(row):null;
  }
  function pendingPosts(wallet) {
    check(validId(wallet),"invalid wallet");
    return Object.freeze(store.pending(wallet).map(describe));
  }
  return {preparePost,queuePost,cancelPost,postStatus,pendingPosts,
    validate(){for (const row of store.rows()) describe(row);}};
}

function shareAttempt() {
  const inFlight=new Map();
  return (key,operation)=>{
    if (!inFlight.has(key)) inFlight.set(key,Promise.resolve().then(operation).finally(()=>inFlight.delete(key)));
    return inFlight.get(key);
  };
}

// Never hold the database or reducer lock while waiting for a wallet or peer.
// A timeout leaves the exact signed event in the outbox for the next attempt.
export function postSender({preparePost,queuePost,postStatus,accept}) {
  const shared=shareAttempt();
  return async function sendPost({wallet,requestId,body},{signText,publishAndWaitForProof}={}) {
    const job=body===undefined?postStatus(wallet,requestId):preparePost({wallet,requestId,body});
    check(job,"unknown post request");
    if (!job.event) return job;
    return shared(job.messageId,async()=>{
      check(typeof publishAndWaitForProof==="function","missing post transport");
      let queued=job;
      if (job.state==="reserved") {
        check(typeof signText==="function","missing post signer");
        const signature=await signText(signable(job.event));
        queued=queuePost({wallet,requestId,signature,body:job.event.body});
      }
      if (queued.state==="queued") {
        const proof=await publishAndWaitForProof(queued.event);
        accept(queued.event,proof);
      }
      return postStatus(wallet,requestId);
    });
  };
}

// A deletion signs the original ticket and post ID. It never reserves a slot.
export function deletionSender({prepareDelete,accept}) {
  const shared=shareAttempt();
  return async function deletePost(target,{signText,publishAndWaitForProof}={}) {
    const job=prepareDelete(target);
    if (job.state==="deleted") return job;
    check(job.state==="deletable","batch sealed for upload");
    return shared(job.messageId,async()=>{
      check(typeof signText==="function" && typeof publishAndWaitForProof==="function","missing delete hooks");
      const signature=await signText(signable(job.event));
      check(validId(signature),"bad signature");
      // The page may have been registered while the wallet prompt was open.
      const signed=prepareDelete(job,signature);
      if (signed.state==="deleted") return signed;
      check(signed.state==="deletable","batch sealed for upload");
      const proof=await publishAndWaitForProof(signed.event);
      accept(signed.event,proof);
      return prepareDelete(job);
    });
  };
}
