import {checkedDatabase,localStore,request,sqlite} from "../shared/local-store.js";
import {bucket,compareOrder,validBar,tokens} from "./candles.js";

const file="candles.sqlite",previous="candles.previous.sqlite";
const files=localStore("afterbell-markets","files");
// Keep the original fills columns so caches from earlier versions remain
// readable. Each transaction now also owns its ordered pool events.
const schema=`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS candles (
  pool TEXT, seconds INTEGER, time INTEGER, open REAL, high REAL, low REAL,
  close REAL, volume REAL, saved INTEGER, PRIMARY KEY(pool,seconds,time)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS fills (
  pool TEXT, signature TEXT, slot INTEGER, position INTEGER, time INTEGER,
  price REAL, volume REAL, PRIMARY KEY(pool,signature)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS swap_events (
  pool TEXT, signature TEXT, event INTEGER, side TEXT, amount REAL, volume REAL,
  PRIMARY KEY(pool,signature,event),
  FOREIGN KEY(pool,signature) REFERENCES fills(pool,signature) ON DELETE CASCADE
) WITHOUT ROWID`;

function rows(db,query,args) {
  return db.exec(query,args)[0]?.values??[];
}

function restore(db,series,now) {
  const fills=[];
  for (const token of tokens) {
    const recent=rows(db,`SELECT signature,slot,position,time,price,f.volume,event,side,amount,e.volume
      FROM (SELECT * FROM fills WHERE pool=? ORDER BY slot DESC,position DESC LIMIT 512) f
      LEFT JOIN swap_events e USING(pool,signature)
      ORDER BY slot DESC,position DESC,signature,event`,[token.pool]);
    let tx;
    for (const [signature,slot,index,time,price,volume,event,side,amount,total] of recent) {
      if (typeof signature!=="string" || !signature || signature.length>128 ||
          !Number.isSafeInteger(slot) || slot<=0 || !Number.isSafeInteger(index) || index<0 ||
          !Number.isSafeInteger(time) || time<=0 || time>now+5 ||
          !Number.isFinite(price) || !Number.isFinite(volume) || price<=0 || volume<=0) continue;
      if (tx?.signature!==signature) {
        tx={token,signature,slot,index,time,swaps:[],source:"cache"};
        fills.push(tx);
      }
      if (event===null) {
        // Older caches contain only the final price and total. Direction
        // cannot be inferred from a price change.
        tx.swaps.push({price,volume,amount:volume/price,side:null});
      } else if (event===tx.swaps.length && (side==="buy" || side==="sell") &&
          Number.isFinite(amount) && amount>0 && Number.isFinite(total) && total>0 &&
          Number.isFinite(total/amount) && total/amount>0) {
        tx.swaps.push({price:total/amount,volume:total,amount,side});
      }
    }
  }
  const valid=fills.filter(tx=>tx.swaps.length);
  for (const s of series) {
    const {seconds,count}=s.period;
    const values=rows(db,"SELECT time,open,high,low,close,volume,saved FROM candles WHERE pool=? AND seconds=? ORDER BY time DESC LIMIT ?",
      [s.token.pool,seconds,count]);
    const bars=[];
    let updated=0;
    for (const [time,open,high,low,close,volume,saved] of values.reverse()) {
      const bar={time,open,high,low,close,volume};
      if (!validBar(bar,seconds,now) || !Number.isSafeInteger(saved) || saved<time-5 || saved>now+5) continue;
      bars.push(bar);
      updated=Math.max(updated,saved);
    }
    s.bars=bars;
    s.updated=updated;
    if (!bars.length) continue;
    for (const tx of valid) {
      if (tx.token!==s.token) continue;
      const bar=bars.find(b=>b.time===bucket(tx.time,seconds));
      if (!bar) continue;
      if (!s.latest || compareOrder(tx,s.latest)>0) s.latest=tx;
      bar.lastOrder??={slot:tx.slot,index:tx.index,event:tx.swaps.length-1};
      bar.lastTime??=tx.time;
    }
  }
  return valid;
}

function write(db,series,fills) {
  db.run("BEGIN");
  const insert=db.prepare("INSERT INTO candles VALUES(?,?,?,?,?,?,?,?,?)");
  try {
    for (const {token,period,bars,updated} of series) {
      if (!bars.length) continue;
      const key=[token.pool,period.seconds];
      const saved=rows(db,"SELECT MAX(saved) FROM candles WHERE pool=? AND seconds=?",key)[0][0];
      if (saved>updated) continue;
      db.run("DELETE FROM candles WHERE pool=? AND seconds=?",key);
      for (const b of bars) insert.run([...key,b.time,b.open,b.high,b.low,b.close,b.volume,updated]);
    }
  } finally {insert.free();}
  const insertSwap=db.prepare("INSERT OR IGNORE INTO swap_events VALUES(?,?,?,?,?,?)");
  try {
    for (const {token,signature,slot,index,time,swaps} of fills) {
      const {price,volume}=swaps.at(-1);
      db.run("INSERT OR IGNORE INTO fills VALUES(?,?,?,?,?,?,?)",[token.pool,signature,slot,index,time,price,volume]);
      swaps.forEach((swap,event)=>insertSwap.run([token.pool,signature,event,swap.side,swap.amount,swap.volume]));
    }
  } finally {insertSwap.free();}
  for (const pool of new Set(fills.map(f=>f.token.pool))) {
    db.run(`DELETE FROM fills WHERE pool=? AND signature IN
      (SELECT signature FROM fills WHERE pool=? ORDER BY slot DESC,position DESC LIMIT -1 OFFSET 512)`,[pool,pool]);
  }
  db.run("COMMIT");
}

// A readable file can still have a missing column, orphaned swap or an
// impossible candle. Reject the entire snapshot before exposing any of it.
function validated(SQL,bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return;
  let db;
  try {
    db=checkedDatabase(SQL,bytes);
    const tables=rows(db,"SELECT type,name FROM sqlite_schema WHERE type!='index'");
    if (tables.some(([type,name])=>type!=="table" || !["candles","fills","swap_events"].includes(name)) ||
        !tables.some(([,name])=>name==="candles") || !tables.some(([,name])=>name==="fills")) throw Error("Invalid market file");
    // Legacy snapshots have no swap_events table.
    db.run(schema);
    if (rows(db,"PRAGMA foreign_key_check").length ||
        rows(db,`SELECT 1 FROM candles WHERE NOT coalesce(
          seconds>0 AND time>0 AND saved>=time-5 AND open>0 AND close>0 AND
          high>=max(open,close) AND low<=min(open,close) AND low>0 AND volume>=0,0) LIMIT 1`).length ||
        rows(db,`SELECT 1 FROM fills WHERE NOT coalesce(length(signature) BETWEEN 1 AND 128 AND
          slot>0 AND position>=0 AND time>0 AND price>0 AND volume>0,0) LIMIT 1`).length ||
        rows(db,`SELECT 1 FROM swap_events WHERE NOT coalesce(side IN ('buy','sell') AND
          amount>0 AND volume>0,0) LIMIT 1`).length ||
        rows(db,`SELECT 1 FROM swap_events GROUP BY pool,signature
          HAVING min(event)!=0 OR max(event)!=count(*)-1 LIMIT 1`).length) throw Error("Invalid market rows");
    return db;
  } catch {db?.close();}
}

export async function openCache() {
  const SQL=await sqlite();
  let recovery="";
  // Only replaceable market data can roll back. Promote a good snapshot
  // immediately, even offline. Preserve damaged bytes in the same transaction.
  async function open(store) {
    const primary=await request(store.get(file));
    const current=validated(SQL,primary);
    if (current) return {db:current,bytes:primary};
    const fallback=await request(store.get(previous));
    const earlier=validated(SQL,fallback);
    const damaged=primary!==undefined || fallback!==undefined;
    const db=earlier??new SQL.Database();
    try {
      if (!earlier) db.run(schema);
      if (damaged) {
        recovery=earlier?"previous":"empty";
        if (store.transaction.mode==="readwrite") {
          if (primary!==undefined) store.put(primary,"candles.quarantine.sqlite");
          if (earlier) store.put(fallback,file);
          else {
            if (fallback!==undefined) store.put(fallback,"candles.previous.quarantine.sqlite");
            store.delete(file);
            store.delete(previous);
          }
        } else recovery="readonly";
      }
      return {db,bytes:earlier?fallback:undefined};
    } catch (error) {db.close();throw error;}
  }
  return {
    get recovery(){return recovery;},
    async restore(series,now) {
      const load=mode=>files(mode,async store=>{
        const {db}=await open(store);
        try {return restore(db,series,now);} finally {db.close();}
      });
      try {return await load("readwrite");}
      catch (error) {
        // Even a full device may still read the previous snapshot.
        if (!recovery) throw error;
        return load("readonly");
      }
    },
    async save(takeBatch) {
      await files("readwrite",async store=>{
        const {db,bytes}=await open(store);
        try {
          const {series,fills}=takeBatch();
          write(db,series,fills);
          const next=db.export();
          store.put(bytes??next,previous);
          store.put(next,file);
        } finally {db.close();}
      });
      if (recovery==="empty" || recovery==="readonly") recovery="rebuilt";
    }
  };
}
