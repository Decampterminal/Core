// Read the actual packaged app's market store. No test events, prices or clock.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import initSqlJs from "sql.js";
import {stored} from "../tests/room-helpers.js";
import {tokens,day,bucket,decodeSwaps,validBar} from "../previews/candles.js";
import network from "./network.json" with {type:"json"};

const jup=tokens.find(t=>t.sym==="JUP");
const usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const marketFile=["afterbell-markets","files","candles.sqlite"];
const sql=initSqlJs();

export async function snapshot(page,signature) {
  const bytes=await stored(page,marketFile);
  assert.equal(bytes?.subarray(0,15).toString(),"SQLite format 3");
  const SQL=await sql;
  const db=new SQL.Database(bytes);
  try {
    const rows=(query,args)=>db.exec(query,args)[0]?.values??[];
    assert.deepEqual(rows("PRAGMA integrity_check"),[["ok"]]);
    assert.deepEqual(rows("PRAGMA foreign_key_check"),[]);
    const tx=rows("SELECT slot,time,price,volume FROM fills WHERE pool=? AND signature=?",[jup.pool,signature]);
    assert.equal(tx.length,1,"The live transaction must be committed exactly once");
    const [[slot,time,price,volume]]=tx;
    const events=rows("SELECT event,side,amount,volume FROM swap_events WHERE pool=? AND signature=? ORDER BY event",
      [jup.pool,signature]).map(([event,side,amount,volume],index)=>{
      assert.equal(event,index);
      return {side,amount,volume,price:volume/amount};
    });
    assert.ok(events.length);
    assert.equal(events.at(-1).price,price);
    assert.equal(events.at(-1).volume,volume);
    const bars=rows("SELECT time,open,high,low,close,volume FROM candles WHERE pool=? AND seconds=? ORDER BY time",
      [jup.pool,day.seconds]).map(([time,open,high,low,close,volume])=>({time,open,high,low,close,volume}));
    assert.equal(bars.length,day.count,"Incomplete JUP/USDC 24h history");
    const now=Math.floor(Date.now()/1000);
    for(const [i,bar] of bars.entries()) {
      assert.ok(validBar(bar,day.seconds,now));
      if(i) assert.equal(bar.time-bars[i-1].time,day.seconds,"Gap in 15-minute history");
    }
    const candle=bars.find(b=>b.time===bucket(time,day.seconds));
    assert.ok(candle && events.every(event=>event.price>=candle.low && event.price<=candle.high),
      "The swap is missing from its candle");
    return {bytes,proof:{hash:createHash("sha256").update(bytes).digest("hex"),slot,time,events,
      intervalSeconds:day.seconds,count:bars.length,close:bars.at(-1).close,candle}};
  } finally {db.close();}
}

async function rpc(method,params) {
  const response=await fetch("https://"+network.fallback+"/",{method:"POST",redirect:"error",
    headers:{"Content-Type":"application/json"},credentials:"omit",signal:AbortSignal.timeout(10000),
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
  assert.ok(response.ok,"Receipt lookup failed with HTTP "+response.status);
  const packet=await response.json();
  assert.ok(packet.jsonrpc==="2.0" && packet.id===1 && !packet.error && "result" in packet,
    "Invalid "+method+" response");
  return packet.result;
}

function vaultChange(meta,mint) {
  const before=meta.preTokenBalances.find(b=>b.owner===jup.pool && b.mint===mint);
  assert.ok(before,"Missing pool vault");
  const after=meta.postTokenBalances.find(b=>b.accountIndex===before.accountIndex);
  assert.equal(after?.owner,jup.pool);
  assert.equal(after.mint,mint);
  assert.equal(before.uiTokenAmount.decimals,6);
  assert.equal(after.uiTokenAmount.decimals,6);
  return BigInt(after.uiTokenAmount.amount)-BigInt(before.uiTokenAmount.amount);
}

// Compare the full precision quantities in the accessible trade rows. The
// visible compact cells round large amounts and are not adequate evidence.
export function verifyDisplay(display,proof) {
  const number=new Intl.NumberFormat("en-US",{maximumFractionDigits:6});
  const stamp=new Date(proof.time*1000).toISOString().slice(0,19).replace("T"," ");
  const start=new Date(proof.candle.time*1000).toISOString().slice(0,16).replace("T"," ");
  assert.equal(display.price,proof.close.toFixed(jup.precision));
  assert.equal(display.range,"24h range · "+day.count+" of "+day.count+" candles · 15m each");
  assert.ok(display.chart.startsWith(start+" UTC"),"Wrong candle selected");
  assert.deepEqual(display.rows,proof.events.toReversed().map(s=>
    (s.side==="buy"?"Buy ":"Sell ")+number.format(s.amount)+" JUP at "+s.price.toFixed(jup.precision)+
    " USDC · Total "+number.format(s.volume)+" USDC · "+stamp+" UTC · Slot "+proof.slot+" · Show candle"));
}

// The public RPC may index a newly confirmed transaction later than the socket.
export async function verifyReceipt(signature,proof) {
  assert.equal(await rpc("getGenesisHash",[]),network.genesisHash);
  let tx;
  for(const timeout of [0,1000,2000,4000,8000]) {
    if(timeout) await sleep(timeout);
    tx=await rpc("getTransaction",[signature,{encoding:"jsonParsed",commitment:"confirmed",maxSupportedTransactionVersion:1}]);
    if(tx) break;
  }
  assert.equal(tx?.transaction.signatures[0],signature);
  assert.equal(tx.meta.err,null);
  assert.equal(tx.slot,proof.slot);
  assert.equal(tx.blockTime,proof.time);
  const swaps=decodeSwaps(jup,{err:tx.meta.err,logs:tx.meta.logMessages});
  assert.deepEqual(swaps,proof.events);
  const base=vaultChange(tx.meta,jup.mint),quote=vaultChange(tx.meta,usdc);
  // Vault deltas are in base units. A buy removes JUP and adds USDC.
  const net=field=>swaps.reduce((sum,s)=>sum+(s.side==="buy"?1n:-1n)*BigInt(Math.round(s[field]*1e6)),0n);
  assert.equal(base,-net("amount"));
  assert.equal(quote,net("volume"));
  return {rpc:network.fallback,cluster:network.cluster,pool:jup.pool,signature,slot:tx.slot,
    blockTime:new Date(tx.blockTime*1000).toISOString(),swaps,
    vaultDeltaBaseUnits:{JUP:base.toString(),USDC:quote.toString()}};
}
