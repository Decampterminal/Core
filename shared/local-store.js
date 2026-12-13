import initSqlJs from "sql.js";
import wasmBinary from "sql.js/dist/sql-wasm-browser.wasm";

// One bundled SQLite engine, independent IndexedDB stores for each kind of data.
let engine;
export const sqlite=()=>engine??=initSqlJs({wasmBinary});

export const sameBytes=(a,b)=>a===b || (a instanceof Uint8Array && b instanceof Uint8Array &&
  a.length===b.length && a.every((byte,i)=>byte===b[i]));

// Check the full file before migrations or exposing any rows to the UI.
export function checkedDatabase(SQL,bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length<100) throw Error("Missing SQLite file.");
  const db=new SQL.Database(bytes);
  try {
    db.run("PRAGMA trusted_schema=OFF");
    const pageSize=db.exec("PRAGMA page_size")[0].values[0][0];
    const pageCount=db.exec("PRAGMA page_count")[0].values[0][0];
    if (bytes.length!==pageSize*pageCount ||
        db.exec("PRAGMA integrity_check")[0]?.values[0][0]!=="ok") throw Error("Invalid SQLite file.");
    return db;
  } catch (error) {db.close();throw error;}
}

export const request=op=>new Promise((resolve,reject)=>{
  op.onsuccess=()=>resolve(op.result);
  op.onerror=()=>reject(op.error);
});

export function localStore(name,table) {
  let connection;
  async function connect() {
    const open=indexedDB.open(name,1);
    open.onupgradeneeded=()=>open.result.createObjectStore(table);
    const conn=await request(open);
    conn.onversionchange=()=>{conn.close();connection=null;};
    conn.onclose=()=>{connection=null;};
    return conn;
  }
  // Only await IDB requests inside run. Signing and other asynchronous work
  // must happen outside the transaction so the browser can't commit early.
  return async function transact(mode,run) {
    const pending=connection??=connect();
    let conn;
    try {conn=await pending;} catch (error) {
      if (pending===connection) connection=null;
      throw error;
    }
    const tx=conn.transaction(table,mode,mode==="readwrite"?{durability:"strict"}:{});
    const complete=new Promise((resolve,reject)=>{
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error??Error("Local transaction aborted"));
    });
    try {
      const result=await run(tx.objectStore(table));
      await complete;
      return result;
    } catch(error) {
      try {tx.abort();} catch { /* Already closed. */ }
      await complete.catch(()=>{});
      throw error;
    }
  };
}
