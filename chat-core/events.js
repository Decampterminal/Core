// The v1 domain and tuple order are part of the signed format. Do not change
// them when adding a new transport or storage adapter.
import {hash,isKey,verifier} from "./crypto.js";

export const roomId="afterbell/public-room/demo/v1";
export const start="start";
export const initial=()=>Object.freeze({own:Object.freeze([])});
export const empty=()=>({rows:Object.freeze([]),state:initial(),head:start});
export function check(ok) {if (!ok) throw Error("Chat history failed verification.");}
export function checkEnvelope(row) {
  check(row && Object.keys(row).length===8 && Number.isSafeInteger(row.seq) && row.seq>0 &&
    isKey(row.id) && (row.previous===start || isKey(row.previous)) &&
    ["post","message","delete","vote","demo-top-up"].includes(row.kind) &&
    typeof row.sig==="string" && row.sig.length<=90 && typeof row.value==="string" && row.value.length<=64 &&
    Number.isSafeInteger(row.at) && (row.text===null || typeof row.text==="string" && row.text.length<=500));
}
const payload=(address,{seq,previous,kind,value,at})=>
  JSON.stringify([roomId,address,seq,previous,kind,value,at]);
export function checkBody(text) {
  // Reject strings that would not survive a UTF-8 and SQLite round trip.
  check(typeof text==="string" && text.length<=500 && text.trim().length>0 &&
    !/[\u0000\uD800-\uDFFF]/u.test(text));
}
const hasBody=kind=>kind==="post" || kind==="message";
// Verify a single envelope using the expected author and chain position.
// A body may be absent during replay only. extend() checks signed deletions.
async function authenticate(address,verify,row,seq,previous,legacy=false) {
  if (!legacy) checkEnvelope(row);
  const {kind,value,at,sig,text=null}=row;
  check(typeof kind==="string" && kind.length<=16 && typeof value==="string" && value.length<=64 &&
    Number.isSafeInteger(at) && at>=0 && at<=8640000000000000);
  const input={seq,previous,kind,value,at};
  const signed=payload(address,input);
  const id=await hash(signed);
  if (!legacy) check(row.seq===seq && row.previous===previous && row.id===id);
  await verify(signed,sig);
  if (hasBody(kind) && text!==null) {
    checkBody(text);
    check(await hash(text)===value);
  } else check(text===null);
  return Object.freeze({...input,id,sig,text});
}

export async function verifyMessage(address,row,seq,previous) {
  const event=await authenticate(address,await verifier(address),row,seq,previous);
  check(hasBody(event.kind) && event.text!==null);
  return event;
}
// V1 posts had a spend limit and the first batch closed after three posts.
// Count only authenticated events. A normal desktop history has no such data.
const legacyLimit=legacy=>128+100*(legacy?.topUps??0);
const batchSize=1000,firstBatch=3;
export const canDelete=(post,state)=>post.batch==null || post.batch===state.legacy?.batches;
export async function createEvent(identity,chain,kind,data,now=Date.now()) {
  if (kind==="message") checkBody(data);
  else {
    check(kind==="delete");
    check(chain.state.own.some(p=>p.id===data.id && canDelete(p,chain.state)));
  }
  return signEvent(identity,chain,kind,data,now);
}

// Only the browser simulation selects this writer. No runtime switch is
// exposed to a session, a peer, a transfer file or an installed widget.
export async function createPreviewEvent(identity,chain,kind,data,now=Date.now()) {
  if (kind==="delete") return createEvent(identity,chain,kind,data,now);
  if (kind==="post") {
    checkBody(data);
    check(previewCounts(chain.state).balance>0);
  } else check(kind==="demo-top-up" && data==="100");
  return signEvent(identity,chain,kind,data,now);
}

export function previewCounts({legacy}) {
  const backups=legacy?.batches??0;
  const balance=legacyLimit(legacy)-(legacy?.posts??0);
  return {balance,waiting:(legacy?.pending??0)+(backups?0:batchSize-firstBatch),backups};
}

async function signEvent(identity,chain,kind,data,now) {
  const value=hasBody(kind)?await hash(data):kind==="delete"?data.id:data;
  const e={seq:chain.rows.length+1,previous:chain.head,kind,value,at:now};
  const text=payload(identity.address,e);
  return {...e,id:await hash(text),sig:await identity.sign(text),text:hasBody(kind)?data:null};
}

function apply(state,live,rows,event) {
  const {seq,id,kind,value,at,text}=event;
  if (kind==="message") {
    check(isKey(value));
    live.set(id,Object.freeze({id,position:seq-1,at,text,digest:value}));
  } else if (kind==="delete") {
    const target=live.get(value);
    check(target && canDelete(target,state));
    rows[target.position]=Object.freeze({...rows[target.position],text:null});
    live.delete(value);
    if (target.batch!=null) {check(state.legacy.pending>0);state.legacy.pending--;}
  } else if (kind==="vote") {
    // Authenticate reactions signed by earlier builds without re-enabling them.
    const [target,direction]=value.split(":");
    check(value===target+":"+direction && (live.has(target) || /^sample-\d+$/.test(target)));
    check(["up","down","clear"].includes(direction));
  } else {
    const legacy=state.legacy??={posts:0,topUps:0,pending:0,batches:0};
    if (kind==="post") {
      check(legacy.posts<legacyLimit(legacy) && isKey(value));
      live.set(id,Object.freeze({id,position:seq-1,at,text,digest:value,batch:legacy.batches}));
      legacy.posts++;
      if (++legacy.pending===(legacy.batches?batchSize:firstBatch)) {
        legacy.pending=0;
        legacy.batches++;
      }
    } else {
      check(kind==="demo-top-up" && value==="100");
      legacy.topUps++;
    }
  }
}

// Verify an entire contiguous extension before exposing anything. A null post
// is legal only when a later signed deletion in this history accounts for it.
export async function extend(address,base,events,{legacy=false,active=()=>true}={}) {
  const verify=await verifier(address);
  const rows=base.rows.slice(),state={...base.state};
  if (state.legacy) state.legacy={...state.legacy};
  const live=new Map(state.own.map(p=>[p.id,p]));
  let previous=base.head;
  for (const row of events) {
    check(active());
    const event=await authenticate(address,verify,row,rows.length+1,previous,legacy);
    apply(state,live,rows,event);
    rows.push(event);
    previous=event.id;
  }
  state.own=Object.freeze([...live.values()]);
  if (state.legacy) Object.freeze(state.legacy);
  check(active() && state.own.every(post=>typeof post.text==="string"));
  return Object.freeze({state:Object.freeze(state),rows:Object.freeze(rows),head:previous});
}
