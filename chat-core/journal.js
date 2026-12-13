import {checkedDatabase,localStore,request,sameBytes,sqlite} from "../shared/local-store.js";
import {check,empty,extend,createEvent,createPreviewEvent,start,verifyMessage} from "./events.js";
import {isKey} from "./crypto.js";

const room=localStore("afterbell-room-v2","room");
const writer=typeof __ROOM_PREVIEW__!=="undefined" && __ROOM_PREVIEW__?createPreviewEvent:createEvent;
export const read=key=>room("readonly",store=>request(store.get(key)));

const schema=`PRAGMA user_version=1;
  CREATE TABLE owner(address TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, previous TEXT NOT NULL,
    kind TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL,
    signature TEXT NOT NULL, body TEXT
  )`;
const insert="INSERT INTO events(seq,id,previous,kind,value,at,signature,body) VALUES(?,?,?,?,?,?,?,?)";
const fields=e=>[e.seq,e.id,e.previous,e.kind,e.value,e.at,e.sig,e.text??null];

function decode(SQL,bytes,address) {
  const db=checkedDatabase(SQL,bytes);
  try {
    check(!db.exec("SELECT 1 FROM sqlite_schema WHERE type NOT IN ('table','index') OR (type='table' AND name NOT IN ('owner','events'))").length);
    check(db.exec("PRAGMA user_version")[0].values[0][0]===1);
    const owners=db.exec("SELECT address FROM owner")[0].values;
    check(owners.length===1 && owners[0][0]===address);
    const rows=db.exec("SELECT seq,id,previous,kind,value,at,signature,body FROM events ORDER BY seq");
    return (rows[0]?.values??[]).map(([seq,id,previous,kind,value,at,sig,text])=>
      ({seq,id,previous,kind,value,at,sig,text}));
  } finally {db.close();}
}

// Only a new journal or a verified legacy migration writes the full history.
// An append inserts one event and redacts a deleted post in the same commit.
function encode(SQL,bytes,address,events) {
  const db=new SQL.Database(bytes);
  try {
    db.run("PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; BEGIN");
    if (bytes===undefined) {
      db.run(schema);
      db.run("INSERT INTO owner VALUES(?)",[address]);
    }
    const statement=db.prepare(insert);
    try {
      for (const event of events) {
        if (event.kind==="delete") db.run("UPDATE events SET body=NULL WHERE id=? AND kind IN ('post','message')",[event.value]);
        statement.run(fields(event));
      }
    } finally {statement.free();}
    db.run("COMMIT");
    return db.export();
  } finally {db.close();}
}

const equal=(a,b)=>a===b || JSON.stringify(a)===JSON.stringify(b);
const canonical=rows=>JSON.stringify(rows.map(fields));
export class RecoveryAvailable extends Error {
  constructor(token,count) {
    super("Verified recovery copy available.");
    this.token=token;
    this.count=count;
  }
}
export class Conflict extends Error {}

// An independent high-water mark detects a restored older IndexedDB snapshot.
// It is a local witness only. Absence of all local evidence cannot prove freshness.
function checkPin(key,chain) {
  let raw;
  try {raw=localStorage.getItem(key);} catch {return false;}
  if (raw===null) return false;
  const {seq,head}=JSON.parse(raw);
  check(Number.isSafeInteger(seq) && seq>=0 && seq<=chain.rows.length &&
    (seq===0?"start":chain.rows[seq-1].id)===head);
  return seq===chain.rows.length;
}
function pinned(key,chain) {
  try {return checkPin(key,chain);} catch {return false;}
}
function pin(key,chain) {
  try {
    localStorage.setItem(key,JSON.stringify({seq:chain.rows.length,head:chain.head}));
  } catch { /* A blocked preference store does not invalidate a committed SQLite file. */ }
}

// Reconstruct a missing directory entry only from a verified author stream.
// A listed contact whose files disappeared must not be opened as an empty log.
async function directory(owner) {
  const key="contacts:"+owner,prefix="peer:"+owner+":";
  const [stored,keys]=await room("readonly",store=>Promise.all([
    request(store.get(key)),request(store.getAllKeys())
  ]));
  const contacts=Array.isArray(stored)?stored.filter(a=>isKey(a) && a!==owner):[];
  const peers=new Set(contacts);
  for (const name of keys) {
    if (typeof name!=="string") continue;
    for (const kind of ["head:","chat:","log:","replica:"]) {
      if (!name.startsWith(kind+prefix)) continue;
      const suffix=name.slice(kind.length+prefix.length);
      if (kind!=="chat:") peers.add(suffix);
      else if (suffix.endsWith(".sqlite")) peers.add(suffix.slice(0,-7));
    }
  }
  const pinPrefix="afterbell-checkpoint:"+prefix;
  let pins=[];
  try {pins=Object.keys(localStorage);} catch { /* Optional independent checkpoints. */ }
  for (const name of pins) if (name.startsWith(pinPrefix)) peers.add(name.slice(pinPrefix.length));
  check(!peers.has(owner) && [...peers].every(isKey));
  return {key,stored,peers,damaged:!equal(stored===undefined?[]:stored,[...peers])};
}

export class BackupRequired extends Error {}

// A repair can only use evidence at least as new as every known checkpoint.
// In particular, an older signed export cannot undo a later signed deletion.
function covers(chain,before) {
  return !before || !before.rows.length || chain.rows[before.rows.length-1]?.id===before.head;
}
function coversTip(chain,head) {
  return head===start || !isKey(head) || chain.rows.some(row=>row.id===head);
}
async function recover({SQL,address,bytes,copy,head,legacy,pinKey,active,expected,backup}) {
  const fresh=[bytes,head,legacy,copy].every(v=>v===undefined);
  const migrating=bytes===undefined && Array.isArray(legacy);
  let primary,mirror,verified,damage="";
  try {
    check(!fresh || !expected);
    check(fresh || migrating || (bytes!==undefined && legacy===undefined));
    const rows=fresh?[]:migrating?legacy:decode(SQL,bytes,address);
    primary=await extend(address,empty(),rows,{active,legacy:migrating});
    check(fresh || primary.head===head);
    if (!migrating) check(canonical(rows)===canonical(primary.rows));
    checkPin(pinKey,primary);
    verified=primary;
    if (copy!==undefined) check(Array.isArray(copy) && canonical(copy)===canonical(primary.rows));
  } catch {
    check(active());
    if (verified && pinned(pinKey,verified)) {
      damage="copy";
    } else {
      verified=undefined;
      if (legacy===undefined && Array.isArray(copy)) {
        try {
          mirror=await extend(address,empty(),copy,{active});
          const atPin=checkPin(pinKey,mirror);
          check(canonical(copy)===canonical(mirror.rows) && covers(mirror,primary));
          check(mirror.head===head || (atPin && coversTip(mirror,head)));
          verified=mirror;
          damage="file";
        } catch {check(active());}
      }
      // A surviving pinned primary also permits recovery of a missing tip.
      if (!verified && primary && !fresh && !migrating && pinned(pinKey,primary) &&
          coversTip(primary,head) && covers(primary,mirror)) {
        verified=primary;
        damage="records";
      }
    }
    if (!verified && !backup) throw new BackupRequired("No verified local copy.");
  }
  if (backup) {
    checkPin(pinKey,backup);
    if (!coversTip(backup,head) || !covers(backup,primary) || !covers(backup,mirror)) {
      throw new Conflict("Backup conflicts with saved records.");
    }
    if (!verified || damage) damage="records";
    verified=backup;
  }
  check(verified && active());
  return {chain:verified,damage,rebuild:!bytes || migrating || !!backup || damage==="file" || damage==="records"};
}

// No IndexedDB writes until *all* histories have been authenticated. Compare
// their original snapshots again inside the same transaction as the repairs.
async function commitPlans(plans,active,{identity,saved,directory,addPeer}={}) {
  await room("readwrite",async store=>{
    const contactsKey=directory?.key??(addPeer && "contacts:"+addPeer.owner);
    const [profile,contacts,snapshots]=await Promise.all([
      identity?.profile?request(store.get("profile")):undefined,
      contactsKey?request(store.get(contactsKey)):undefined,
      Promise.all(plans.map(plan=>plan.snapshot(store)))
    ]);
    if (!active() || (identity?.profile && !equal(profile,saved)) ||
        (directory && !equal(contacts,directory.stored)) ||
        plans.some((plan,i)=>!plan.matches(snapshots[i]))) {
      throw new Conflict("Chat changed in another session.");
    }
    for (const plan of plans) plan.write(store);
    if (directory?.damaged && contacts!==undefined) store.put(contacts,"quarantine-"+contactsKey);
    if (identity?.profile && !equal(profile,identity.profile)) store.put(identity.profile,"profile");
    if (directory && !equal([...directory.peers],contacts===undefined?[]:contacts)) store.put([...directory.peers],contactsKey);
    if (addPeer && !(contacts??[]).includes(addPeer.address)) store.put([...(contacts??[]),addPeer.address],contactsKey);
  });
  for (const plan of plans) plan.apply();
}

async function prepareJournal(identity,active,{observer,expected=false,backup}={}) {
  const {address}=identity;
  check(isKey(address) && (!observer || (isKey(observer) && observer!==address)));
  const key=observer?"peer:"+observer+":"+address:address;
  const file="chat:"+key+".sqlite",headKey="head:"+key,legacyKey="log:"+key;
  const copyKey="replica:"+key,pinKey="afterbell-checkpoint:"+key;
  const snapshot=store=>Promise.all([file,headKey,legacyKey,copyKey].map(k=>request(store.get(k))));
  const SQL=await sqlite();
  let [bytes,head,legacy,copy]=await room("readonly",snapshot);
  const result=await recover({SQL,address,bytes,copy,head,legacy,pinKey,active,expected,backup});
  let chain=result.chain,busy=false;
  const matches=([stored,tip,old,mirror])=>tip===head && sameBytes(bytes,stored) && equal(old,legacy) && equal(copy,mirror);

  function plan(next,delta,{damage="",rebuild=false}={}) {
    const raw=rebuild?encode(SQL,undefined,address,next.rows):
      delta.length?encode(SQL,bytes,address,delta):bytes;
    if (raw!==bytes) check(canonical(decode(SQL,raw,address))===canonical(next.rows));
    const saveCopy=!!damage || copy===undefined || delta.length>0 || rebuild;
    return {
      snapshot,damage,key,address,head:next.head,
      matches,
      write(store) {
        checkPin(pinKey,next);
        if (damage==="file" || damage==="records") store.put({bytes,head,legacy},"quarantine:"+key);
        if (damage==="copy" || damage==="records") store.put({copy,head},"quarantine-copy:"+key);
        if (raw!==bytes) store.put(raw,file);
        if (saveCopy) store.put(next.rows,copyKey);
        if (head!==next.head) store.put(next.head,headKey);
        if (legacy!==undefined) store.delete(legacyKey);
      },
      apply() {
        bytes=raw;head=next.head;legacy=undefined;
        if (saveCopy) copy=next.rows;
        chain=next;
        pin(pinKey,chain);
      }
    };
  }

  async function transact(build,valid) {
    if (busy || !valid()) throw new Conflict("Session is busy or expired.");
    busy=true;
    try {
      const events=await build();
      const next=await extend(address,chain,events,{active:valid});
      await commitPlans([plan(next,next.rows.slice(chain.rows.length))],valid);
      return next.state;
    } finally {busy=false;}
  }
  const journal=Object.freeze({
    get state(){return chain.state;},
    get rows(){return chain.rows;},
    get tip(){return {seq:chain.rows.length,head:chain.head};},
    assertCurrent(){checkPin(pinKey,chain);},
    async checkStored(store){check(!busy && matches(await snapshot(store)));},
    async inspect({id,position,text},valid) {
      check(valid() && Number.isSafeInteger(position) && position>=0);
      const row=chain.rows[position];
      check(row && row.id===id && row.text===text);
      const previous=position?chain.rows[position-1].id:start;
      const event=await verifyMessage(address,row,position+1,previous);
      // Compare the live, verified record with the persisted snapshot.
      // This catches a concurrent edit, rollback or redaction after login.
      const stored=await room("readonly",snapshot);
      check(valid() && chain.rows[position]===row && matches(stored));
      checkPin(pinKey,chain);
      return event;
    },
    append(kind,data,valid) {
      check(!observer);
      return transact(async()=>[await writer(identity,chain,kind,data)],valid);
    },
    receive(events,valid) {
      check(observer && events.length>0);
      return transact(()=>events,valid);
    }
  });
  return {journal,initial:plan(chain,[],result)};
}

// Reject stale exports even when a second window added a whole new inbox.
export async function assertStored(owner,sources) {
  await room("readonly",async store=>{
    const [contacts=[]]=await Promise.all([request(store.get("contacts:"+owner)),
      ...[...sources.values()].map(journal=>journal.checkStored(store))]);
    check(Array.isArray(contacts) && contacts.length===sources.size-1 &&
      new Set(contacts).size===contacts.length && contacts.every(peer=>peer!==owner && sources.has(peer)));
  });
}

export async function openJournals(identity,active,{repair,saved,backups,beforeCommit}={}) {
  const owner=identity.address;
  const dir=await directory(owner);
  if (dir.damaged && !dir.peers.size && !backups) throw new BackupRequired("Missing contacts.");
  const expected=new Set(dir.peers);
  if (backups) for (const peer of backups.keys()) if (peer!==owner) dir.peers.add(peer);
  const plans=[],journals=new Map();
  for (const address of [owner,...dir.peers]) {
    check(active());
    const {journal,initial}=await prepareJournal(address===owner?identity:{address},active,{
      observer:address===owner?undefined:owner,expected:expected.has(address),backup:backups?.get(address)
    });
    journals.set(address,journal);
    plans.push(initial);
  }
  const repairs=plans.filter(p=>p.damage);
  if (repairs.length || dir.damaged) {
    if (backups) {
      // A file recovery must cover every unreadable stream. Never use it as
      // implicit approval to repair unrelated data that the file omits.
      if (repairs.some(p=>!backups.has(p.address))) throw new BackupRequired("Incomplete backup.");
    } else {
      const token=JSON.stringify([owner,dir.damaged,plans.map(p=>[p.key,p.head,p.damage])]);
      if (repair!==token) throw new RecoveryAvailable(token,repairs.length);
    }
  }
  if (beforeCommit) await beforeCommit();
  await commitPlans(plans,active,{identity,saved,directory:dir});
  return journals;
}

// A newly approved live link can create an inbox, never authorize a repair.
export async function openInbox(address,owner,active) {
  const {journal,initial}=await prepareJournal({address},active,{observer:owner});
  check(!initial.damage);
  await commitPlans([initial],active,{addPeer:{owner,address}});
  return journal;
}

// Import all verified author streams in a single transaction. The current
// session must be reopened afterwards so no old writer can extend a stale tip.
export async function restoreJournals(owner,current,chains,active) {
  const SQL=await sqlite(),plans=[];
  check(chains.has(owner));
  for (const [address,chain] of chains) {
    const key=address===owner?owner:"peer:"+owner+":"+address;
    const before=current.get(address);
    const n=before?.rows.length??0;
    if (chain.rows.length<n || (n && chain.rows[n-1].id!==before.tip.head)) {
      throw new Conflict("The file is older or contains a fork.");
    }
    const pinKey="afterbell-checkpoint:"+key;
    checkPin(pinKey,chain);
    if (before && chain.rows.length===n) continue;
    const bytes=encode(SQL,undefined,address,chain.rows);
    check(canonical(decode(SQL,bytes,address))===canonical(chain.rows));
    plans.push({address,key,chain,bytes,pinKey,before});
  }
  if (!plans.length) return false;
  await room("readwrite",async store=>{
    const contactKey="contacts:"+owner;
    const [contacts,...stored]=await Promise.all([request(store.get(contactKey)),
      ...plans.map(({key})=>Promise.all(["head:"+key,"replica:"+key,"chat:"+key+".sqlite","log:"+key]
        .map(k=>request(store.get(k)))))]);
    const directory=new Set(contacts??[]);
    if (!active()) throw new Conflict("Session expired.");
    for (const [i,{address,key,chain,bytes,pinKey,before}] of plans.entries()) {
      const [tip,copy,raw,legacy]=stored[i];
      if (legacy!==undefined || tip!==before?.tip.head || !equal(copy,before?.rows) ||
          (before?canonical(decode(SQL,raw,address))!==canonical(before.rows):raw!==undefined)) {
        throw new Conflict("Chat changed in another session.");
      }
      checkPin(pinKey,chain);
      store.put(bytes,"chat:"+key+".sqlite");
      store.put(chain.rows,"replica:"+key);
      store.put(chain.head,"head:"+key);
      if (address!==owner) directory.add(address);
    }
    store.put([...directory],contactKey);
  });
  for (const plan of plans) pin(plan.pinKey,plan.chain);
  return true;
}
