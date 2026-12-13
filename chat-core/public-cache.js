import {sqlite,checkedDatabase,localStore,request,sameBytes} from "../shared/local-store.js";
import {verifyPublic,isVerifiedPublic,historySeconds,publicLimit} from "./public-events.js";

// A bounded public cache. Neither the private journal nor any network transport
// is reachable from this store. A mirror holds the same commit, not an older tip.
const files=localStore("afterbell-global","files");
const primary="recent.sqlite",mirror="recent.mirror.sqlite";
const maxBytes=2*1024*1024;
const cutoff=()=>(Math.floor(Date.now()/1000)-historySeconds)*1000;
const schema="CREATE TABLE notes(id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL)";
const snapshot=store=>Promise.all([primary,mirror].map(key=>request(store.get(key))));
const rows=(db,sql,args)=>db.exec(sql,args)[0]?.values??[];

class NewerCache extends Error {}

function open(SQL,data) {
  if(!(data instanceof Uint8Array) || data.length>maxBytes) return;
  let db;
  try {
    db=checkedDatabase(SQL,data);
    const version=rows(db,"PRAGMA user_version")[0][0];
    if(version>1) throw new NewerCache("A newer version of decapm wrote this cache.");
    // Version zero is the original three-column cache. Never execute triggers
    // or accept a view as a substitute for the signed-event table.
    const tables=rows(db,"SELECT type,name FROM sqlite_schema WHERE type!='index'");
    const columns=rows(db,"PRAGMA table_xinfo(notes)");
    const expected=[["id","TEXT",1],["at","INTEGER",0],["body","TEXT",0]];
    if(tables.length!==1 || tables[0][0]!=="table" || tables[0][1]!=="notes" ||
       columns.length!==expected.length || !columns.every(([,name,type,,,pk,hidden],i)=>
         name===expected[i][0] && type===expected[i][1] && pk===expected[i][2] && !hidden))
      throw Error("Unexpected public cache schema");
    return db;
  } catch(error) {
    db?.close();
    if(error instanceof NewerCache) throw error;
  }
}

function write(store,db,notes) {
  db.run("PRAGMA secure_delete=ON; BEGIN; PRAGMA user_version=1");
  const insert=db.prepare("INSERT OR REPLACE INTO notes(id,at,body) VALUES(?,?,?)");
  try {
    for(const note of notes) insert.run([note.id,note.at,JSON.stringify(note.event)]);
  } finally {insert.free();}
  db.run("DELETE FROM notes WHERE at<? OR id IN (SELECT id FROM notes ORDER BY at DESC,id DESC LIMIT -1 OFFSET ?)",[cutoff(),publicLimit]);
  db.run("COMMIT");
  const bytes=db.export();
  if(bytes.length>maxBytes) throw Error("Public cache too large");
  // Both puts share one strict IndexedDB transaction. Even the first file
  // remains unchanged if the second write fails or quota is exhausted.
  store.put(bytes,primary);
  store.put(bytes,mirror);
}

export async function readPublic(consume,allowed=()=>true) {
  const SQL=await sqlite();
  const before=await files("readonly",snapshot);
  if(!allowed() || before.every(v=>v===undefined)) return;
  const db=open(SQL,before[0])??open(SQL,before[1]);
  if(!db) throw Error("No readable public cache");
  let records,total,legacy;
  try {
    records=rows(db,"SELECT id,at,body FROM notes WHERE at>=? ORDER BY at DESC,id DESC LIMIT ?",[cutoff(),publicLimit]);
    total=rows(db,"SELECT COUNT(*) FROM notes")[0][0];
    legacy=rows(db,"PRAGMA user_version")[0][0]===0;
  } finally {db.close();}

  // Verify outside the IDB transaction. A readable primary is authoritative:
  // a bad signature or changed timestamp never causes replay from its mirror.
  const valid=[];
  for(let i=0;i<records.length;i++) {
    if(!allowed()) return;
    const [id,at,body]=records[i];
    let note;
    try {note=await verifyPublic(JSON.parse(body));}
    catch {continue;}
    if(!allowed()) return;
    if(note.id===id && note.at===at && note.at>=cutoff()) {
      valid.push(note);
      consume(note);
    }
    if(i%10===9) await new Promise(resolve=>setTimeout(resolve,0));
  }

  if(!allowed() || (!legacy && valid.length===total && sameBytes(...before))) return;
  // Repair missing/damaged files, migrate legacy caches and remove expired or
  // invalid rows. A concurrent live write always wins over an older read.
  await files("readwrite",async store=>{
    const current=await snapshot(store);
    if(!allowed() || !current.every((data,i)=>sameBytes(data,before[i]))) return;
    const clean=new SQL.Database();
    try {clean.run(schema);write(store,clean,valid);}
    finally {clean.close();}
  });
}

export async function savePublic(notes) {
  const batch=Array.from(notes);
  if(!batch.length) return;
  if(!batch.every(note=>isVerifiedPublic(note) && note.at<=Date.now()+90000))
    throw Error("Expected verified public messages");
  const SQL=await sqlite();
  return files("readwrite",async store=>{
    // Merge inside the same transaction so independent windows cannot replace
    // each other's messages with an out-of-date in-memory database.
    let db=open(SQL,await request(store.get(primary)))??open(SQL,await request(store.get(mirror)));
    try {
      if(!db) {
        db=new SQL.Database();
        db.run(schema);
      }
      write(store,db,batch);
    } finally {db?.close();}
  });
}
