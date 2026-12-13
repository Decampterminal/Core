import {hash,room,signable,validBody,validSlot,validRetryKey} from "./messages.mjs";
import {validId} from "./wallets.mjs";

export const pageSize=1000;
export const batchDigest=h=>hash(JSON.stringify([room,h.number,h.previous,h.count,h.size,h.sha256,h.blobId]));
const check=(ok,message)=>{if (!ok) throw Error(message);};
const digest=value=>typeof value==="string" && /^[a-f0-9]{64}$/.test(value);
// Even maximal JSON escaping of three 256-character identifiers, a 500-character
// body, a numeric slot and a hex request key takes under 8 KiB per row.
const maxBytes=pageSize*8192;

export function validBatchHeader(h,expectedDigest) {
  return h!=null && Number.isSafeInteger(h.number) && h.number>0 && h.count===pageSize &&
    (h.number===1?h.previous==="genesis":digest(h.previous)) && digest(h.sha256) &&
    Number.isSafeInteger(h.size) && h.size>0 && h.size<=maxBytes && validId(h.blobId) &&
    digest(expectedDigest) && h.digest===expectedDigest && batchDigest(h)===expectedDigest;
}

// One ticket and at most one wallet-scoped request per visible post.
function rowKeys([wallet,grant,slot,,,retryKey]) {
  const keys=[JSON.stringify(["ticket",grant,slot])];
  if (retryKey!==undefined) keys.push(JSON.stringify(["request",wallet,retryKey]));
  return keys;
}

// A grant belongs to exactly one wallet in a room. Check the whole addition
// before committing any keys so a failed archive read can be retried.
export function batchIndex() {
  const spent=new Set(),owners=new Map();
  return rows=>{
    const keys=new Set(),newOwners=new Map();
    for (const row of rows) {
      const [wallet,grant]=row;
      const owner=owners.get(grant)??newOwners.get(grant);
      check(owner===undefined || owner===wallet,"conflicting grant owner");
      if (owner===undefined) newOwners.set(grant,wallet);
      for (const key of rowKeys(row)) {
        check(!spent.has(key) && !keys.has(key),"replayed ticket or post request");
        keys.add(key);
      }
    }
    for (const [grant,wallet] of newOwners) owners.set(grant,wallet);
    for (const key of keys) spent.add(key);
  };
}

function textOf(bytes,size) {
  if (typeof bytes==="string") {
    check(bytes.length<=size && bytes.isWellFormed() && Buffer.byteLength(bytes)===size,"blob mismatch");
    return bytes;
  }
  check(bytes instanceof Uint8Array && bytes.byteLength===size,"blob mismatch");
  // Preserve the BOM if present and reject invalid UTF-8 instead of silently
  // replacing bytes before hashing. Only the canonical JSON spelling is valid.
  try { return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes); }
  catch { throw Error("invalid UTF-8"); }
}

// The caller supplies the independently trusted digest. Never accept the
// candidate's own digest as proof of order or release partially verified rows.
export function readPage(header,bytes,expectedDigest,ports) {
  const h={...header};
  check(validBatchHeader(h,expectedDigest),"untrusted header");
  const text=textOf(bytes,h.size);
  check(hash(text)===h.sha256 && ports.encodeBlobId(text)===h.blobId,"blob mismatch");
  let decoded;
  try { decoded=JSON.parse(text); } catch { throw Error("bad encoding"); }
  check(Array.isArray(decoded) && decoded.length===4,"bad encoding");
  const [domain,n,previous,rows]=decoded;
  check(domain===room && n===h.number && previous===h.previous && Array.isArray(rows) &&
    rows.length===pageSize,"wrong page");
  for (const row of rows) {
    check(Array.isArray(row) && (row.length===5 || row.length===6),"bad row");
    const [wallet,grant,slot,body,signature,retryKey]=row;
    check(validId(wallet) && validId(grant) && validId(signature) && validSlot(slot) &&
      validBody(body) && (retryKey===undefined || validRetryKey(retryKey)),"invalid row");
    Object.freeze(row);
  }
  check(JSON.stringify(decoded)===text,"bad encoding");
  const include=batchIndex();
  include(rows);
  for (const [wallet,grant,slot,body,signature,retryKey] of rows) {
    const event={kind:"post",wallet,grant,slot,value:hash(body),retryKey};
    check(ports.verifySignature(wallet,signable(event),signature)===true,"invalid author");
  }
  return Object.freeze({rows:Object.freeze(rows),previous:n===1?null:previous});
}

// A complete oldest-first export must reach genesis from the pinned newest
// digest. Hold only identifiers across pages and return a summary on success.
export function verifyBatchChain(batches,expectedDigest,ports) {
  check(Array.isArray(batches) && batches.length>0 && digest(expectedDigest),"missing batch chain or anchor");
  let next=expectedDigest;
  const include=batchIndex();
  for (let n=batches.length;n>0;n--) {
    const page=batches[n-1],header={...page?.header};
    check(header.number===n,"batch sequence mismatch");
    const {rows,previous}=readPage(header,page.bytes,next,ports);
    include(rows);
    next=previous;
  }
  check(next===null,"incomplete batch chain");
  return Object.freeze({batches:batches.length,messages:batches.length*pageSize,digest:expectedDigest});
}

// Only registered pages (and immutable pages from the old journal) leave the
// ordered queue. Full previews can be discarded without losing a live message.
export function uploadQueue(ports) {
  const fixed=new Map(),pending=new Map(),drafts=new Map();
  const latest=()=>fixed.size+Math.floor(pending.size/pageSize);
  let tail=[];
  function pack(rows,number,previous) {
    check(rows.length===pageSize && rows.every(row=>row[3]!==null),"missing journal body");
    const bytes=JSON.stringify([room,number,previous,rows]);
    const blobId=ports.encodeBlobId(bytes);
    check(validId(blobId),"blob encoding");
    const meta={number,previous,count:rows.length,size:Buffer.byteLength(bytes),sha256:hash(bytes),blobId};
    const header=Object.freeze({...meta,digest:batchDigest(meta)});
    return Object.freeze({header,bytes});
  }
  function batch(number) {
    if (!Number.isSafeInteger(number) || number<1 || number>latest()) return undefined;
    if (fixed.has(number)) return fixed.get(number);
    if (!drafts.has(number)) {
      // A deletion can move rows across several pages. Derive only the prefix
      // needed for this lookup, including all changed predecessor commitments.
      let n=fixed.size,previous=fixed.get(n)?.header.digest??"genesis";
      const rows=[];
      for (const row of pending.values()) {
        rows.push(row);
        if (rows.length!==pageSize) continue;
        n++;
        if (!drafts.has(n)) drafts.set(n,pack(rows,n,previous));
        previous=drafts.get(n).header.digest;
        if (n===number) break;
        rows.length=0;
      }
    }
    return drafts.get(number);
  }
  // Preflight the encoder before charging a post that completes a page. A
  // preview is not a commitment and its bytes are never written to SQLite.
  function preview(row) {
    if (pending.size%pageSize!==pageSize-1) return null;
    const number=latest()+1;
    const previous=batch(number-1)?.header.digest??"genesis";
    // Most appends touch only the trailing partial page. A removed row in
    // an earlier page invalidates this shortcut until the next full page.
    if (!tail) tail=pending.values().drop(pending.size-pageSize+1).toArray();
    return pack([...tail,row],number,previous);
  }
  function lock(page) {
    const n=page.header.number;
    if (fixed.has(n)) return;
    fixed.set(n,page);
    drafts.delete(n);
    const ids=pending.keys();
    for (let i=0;i<pageSize;i++) pending.delete(ids.next().value);
  }
  function add(id,row,preview) {
    pending.set(id,row);
    if (pending.size%pageSize===0) tail=[];
    else tail?.push(row);
    if (preview) drafts.set(preview.header.number,preview);
  }
  function remove(id) {
    const index=tail?.indexOf(pending.get(id))??-1;
    pending.delete(id);
    if (index>=0) tail.splice(index,1);
    else {
      tail=null;
      drafts.clear();
    }
  }
  function status() {
    const ready=Math.floor(pending.size/pageSize),waiting=pending.size%pageSize;
    return Object.freeze({pageSize,locked:fixed.size,ready,next:ready?fixed.size+1:null,
      waiting,needed:pageSize-waiting});
  }
  function verify(number,candidate) {
    const expected=batch(number);
    check(expected,"unknown batch");
    const {rows,previous}=readPage(candidate?.header,candidate?.bytes,expected.header.digest,ports);
    return Object.freeze({header:expected.header,rows,previous});
  }
  function snapshot(archived) {
    check(Number.isSafeInteger(archived) && archived>=0 && archived<=fixed.size,"unknown checkpoint");
    const head=fixed.get(archived)?.header??null,tail=[];
    for (let n=archived+1;n<=fixed.size;n++) {
      for (const row of JSON.parse(fixed.get(n).bytes)[3]) tail.push(Object.freeze(row));
    }
    for (const row of pending.values()) tail.push(row);
    return Object.freeze({head,tail:Object.freeze(tail)});
  }
  return {batch,preview,lock,add,remove,snapshot,status,verify,
    get latest(){return latest();},
    get waiting(){return pending.size%pageSize;},
    get awaitingUpload(){return pending.size;},
    has:id=>pending.has(id),get:id=>pending.get(id),
    validate(){for (const row of pending.values()) check(row[3]!==null,"missing journal body");}};
}
