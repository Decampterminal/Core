import pools from "../desktop/pools.json" with {type:"json"};
import bs58 from "bs58";

// Orca Whirlpool accounts on Solana mainnet. PYTH is token B in its pool.
export const tokens = [
  {name:"Jupiter",sym:"JUP",decimals:6,precision:5,
    mint:"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    pool:pools[0]},
  {name:"Bonk",sym:"BONK",decimals:5,precision:9,
    mint:"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    pool:pools[1]},
  {name:"Pyth",sym:"PYTH",decimals:6,precision:5,inverted:true,
    mint:"HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
    pool:pools[2]}
];
export const periods = [
  {label:"1 hour",range:"1h",seconds:60,count:60},
  {label:"4 hours",range:"4h",seconds:300,count:48},
  {label:"1 day",range:"24h",seconds:900,count:96},
  {label:"1 week",range:"7d",seconds:3600,count:168}
];
export const day = periods[2];
const DAY=86400, WEEK=7*DAY;
// The one-week view and the hourly interval share a single series and cache.
export const candlePeriods = [
  periods[3],
  {range:"30d",seconds:4*3600,count:180},
  {range:"90d",seconds:DAY,count:90},
  {range:"26w",seconds:WEEK,count:26}
];
export const interval=({seconds})=>seconds===WEEK?"1w":seconds===DAY?"1d":
  seconds>=3600?seconds/3600+"h":seconds/60+"m";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ORCA = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
export function bucket(time,seconds) {
  // Unix time starts on a Thursday. Anchor weekly bars to Monday 00:00 UTC.
  const origin=seconds===WEEK?4*DAY:0;
  return origin+Math.floor((time-origin)/seconds)*seconds;
}

// Anchor event:Traded, Borsh little endian. Ignore logs emitted by other programs
// in the same transaction, including nested calls and swaps on other pools.
export function decodeSwaps(token,{err,logs}) {
  if (err !== null || !Array.isArray(logs)) return [];
  const swaps = [], stack = [];
  for (const line of logs) {
    if (typeof line!=="string") return [];
    const enter = /^Program (\w+) invoke \[(\d+)\]$/.exec(line);
    if (enter) {
      const depth=Number(enter[2]);
      if (depth!==stack.length+1 || depth>64) return [];
      stack.push({program:enter[1],start:swaps.length});
      continue;
    }
    const exit=/^Program (\w+) (success$|failed:)/.exec(line);
    if (exit) {
      const frame=stack.pop();
      if (frame?.program!==exit[1]) return [];
      // A failed parent also rolls back any swaps logged by its children.
      if (exit[2]!=="success") swaps.length=frame.start;
    } else if (stack.at(-1)?.program===ORCA && line.startsWith("Program data: 4cpJr5MroJ")) {
      let bytes;
      try { bytes=Uint8Array.from(atob(line.slice(14)),c=>c.charCodeAt(0)); }
      catch { continue; }
      const data=new DataView(bytes.buffer);
      if (bytes.length<121 || data.getBigUint64(0)!==0xe1ca49af932ba096n ||
          bs58.encode(bytes.subarray(8,40))!==token.pool || bytes[40]>1) continue;
      // 8 discriminator + 32 pool + 1 direction + 2 x u128 sqrt prices.
      const input=Number(data.getBigUint64(73,true)), output=Number(data.getBigUint64(81,true));
      if (!input || !output) continue;
      const sell=Boolean(bytes[40])!==Boolean(token.inverted);
      const volume=(sell?output:input)/1e6;
      const amount=(sell?input:output)/10**token.decimals;
      swaps.push({price:volume/amount,volume,amount,side:sell?"sell":"buy"});
    }
  }
  // A truncated invocation has no known result.
  return stack.length?swaps.slice(0,stack[0].start):swaps;
}

// Two responses cover the four range presets. Fetch longer intervals on demand.
export const historyGroups=[
  {seconds:60,count:240,periods:periods.slice(0,2)},
  {seconds:900,count:672,periods:periods.slice(2)},
  {seconds:4*3600,count:180,periods:[candlePeriods[1]]},
  {seconds:DAY,count:182,periods:candlePeriods.slice(2)}
];
export const allPeriods=historyGroups.flatMap(group=>group.periods);
export const groupFor=period=>historyGroups.find(group=>group.periods.includes(period));

export function aggregate(bars,{seconds,count}) {
  const result=[];
  for (const b of bars) {
    const time=bucket(b.time,seconds);
    const current=result.at(-1);
    if (current?.time===time) {
      current.high=Math.max(current.high,b.high);
      current.low=Math.min(current.low,b.low);
      current.close=b.close;
      current.volume+=b.volume;
    } else result.push({time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume});
  }
  return result.slice(-count);
}

// If a longer history request fails, roll up only consecutive smaller bars
// from the same pool. Discard a leading partial interval with an unknown open.
export function availableHistory(series,target,now) {
  const {seconds,count}=target.period;
  const oldest=bucket(now,seconds)-(count-1)*seconds;
  let best={bars:[],updated:0};
  for (const {token,period,bars,updated} of series) {
    if (token!==target.token || period.seconds>=seconds || seconds%period.seconds || bars.length<2) continue;
    let start=bars.length-1;
    while (start>0 && bars[start].time-bars[start-1].time===period.seconds) start--;
    const first=Math.max(oldest,bars[start].time);
    const end=bars.at(-1).time+period.seconds;
    const rolled=aggregate(bars.slice(start),target.period)
      .filter(b=>b.time>=first && (b.time+seconds<=end || b.time===bucket(now,seconds)));
    if (rolled.length>best.bars.length) best={bars:rolled,updated};
  }
  return best;
}

export function historyUrl(token,{seconds,count}) {
  const [unit,size]=seconds>=DAY?["day",DAY]:seconds>=3600?["hour",3600]:["minute",60];
  const query=new URLSearchParams({aggregate:seconds/size,limit:count,
    currency:"token",token:token.inverted?"quote":"base",include_empty_intervals:true});
  return "https://api.geckoterminal.com/api/v2/networks/solana/pools/"+token.pool+"/ohlcv/"+unit+"?"+query;
}

export function validBar(bar,seconds,now) {
  const {time,open,high,low,close,volume}=bar;
  return Number.isSafeInteger(time) && time>0 && time<=now && time===bucket(time,seconds) &&
    [open,high,low,close].every(n=>Number.isFinite(n) && n>0) &&
    high>=Math.max(open,close) && low<=Math.min(open,close) &&
    Number.isFinite(volume) && volume>=0;
}

export function parseHistory(json,token,period,now) {
  const rows=json.data?.attributes?.ohlcv_list;
  if (json.meta?.base?.address!==token.mint || json.meta?.quote?.address!==USDC ||
      !Array.isArray(rows) || !rows.length) throw Error("Missing USDC pool data");
  return parseCandles(rows,period,now);
}

export function parseCandles(rows,period,now) {
  const bars=new Map();
  for (const [time,open,high,low,close,volume] of rows) {
    const bar={time,open,high,low,close,volume};
    if (!validBar(bar,period.seconds,now)) throw Error("Invalid candle");
    bars.set(time,bar);
  }
  return [...bars.values()].sort((a,b)=>a.time-b.time).slice(-period.count);
}

// Solana block time picks the bucket. Within it, slot and event order
// determine the open and close even when RPC responses arrive out of order.
export const compareOrder=(a,b)=>a.slot-b.slot || a.index-b.index || (a.event??0)-(b.event??0);

export function addTrade(bars,{seconds,count},time,{price,volume},order,coverage={}) {
  if (!Number.isSafeInteger(time) || time<=0 || !Number.isFinite(price) || price<=0 ||
      !Number.isFinite(volume) || volume<=0) return false;
  const start=bucket(time,seconds);
  const end=Math.max(start,bars.at(-1)?.time??0);
  const cutoff=end-count*seconds;
  if (start<=cutoff) return false;
  const last=bars.at(-1);
  const bar=last?.time===start?last:bars.find(b=>b.time===start);
  if (bar) {
    bar.high=Math.max(bar.high,price);
    bar.low=Math.min(bar.low,price);
    if (order && bar.firstOrder && compareOrder(order,bar.firstOrder)<0) {
      bar.open=price;
      bar.firstOrder=order;
    }
    if (!order || !bar.lastOrder || compareOrder(order,bar.lastOrder)>0) {
      bar.close=price;
      if (order) {bar.lastOrder=order;bar.lastTime=time;}
    }
    // Keep the first history baseline plus the known trades independent
    // of later snapshots. A backfilled trade can already be in a newer total.
    if (time >= (coverage.coveredBefore??0)) {
      const plus=n=>Math.round((n+volume)*1e6)/1e6;
      const observed=plus(bar.observedVolume??bar.volume);
      bar.volume=time<coverage.snapshotStart ? Math.max(bar.volume,observed) : plus(bar.volume);
      if (order) bar.observedVolume=observed;
    }
  } else {
    const next={time:start,open:price,high:price,low:price,close:price,volume};
    if (order) {next.firstOrder=next.lastOrder=order;next.lastTime=time;}
    const position=bars.findIndex(b=>b.time>start);
    if (position<0) bars.push(next);
    else bars.splice(position,0,next);
  }
  while (bars.length && bars[0].time<=cutoff) bars.shift();
  return true;
}

export function recordTransaction(series,tx,receivedAt) {
  const {bars,period}=series;
  const old=bucket(tx.time,period.seconds)<bars.at(-1)?.time;
  let applied=false;
  tx.swaps.forEach((trade,event)=>{
    const order={slot:tx.slot,index:tx.index,event};
    if (addTrade(bars,period,tx.time,trade,order,series)) applied=true;
  });
  if (!applied) return;
  // A correction to an earlier candle needs setData rather than a tail update.
  if (old) series.bars=bars.slice();
  if (!series.latest || compareOrder(tx,series.latest)>0) series.latest=tx;
  series.updated=receivedAt;
}

// A REST snapshot can include trades already delivered by the socket. Never
// sum two overlapping bars. Reconcile settled buckets with the next snapshot.
export function reconcile(bars,history,period,lastTrade,now) {
  const merged=new Map(bars.map(b=>[b.time,b]));
  for (const bar of history) {
    const local=merged.get(bar.time);
    if (!local || bar.time+period.seconds<=now-180) {
      merged.set(bar.time,bar);
      continue;
    }
    const combined={...bar,observedVolume:local.observedVolume??local.volume,
      lastOrder:local.lastOrder,lastTime:local.lastTime};
    // Snapshot refreshes and the live indicator have a 90 s window. A
    // newer trade in an adjacent bucket cannot extend this one's window.
    const latest=local.lastTime??lastTrade;
    if (latest>=bar.time && latest<bar.time+period.seconds && latest>=now-90) {
      combined.high=Math.max(bar.high,local.high);
      combined.low=Math.min(bar.low,local.low);
      combined.close=local.close;
      combined.volume=Math.max(bar.volume,local.volume);
    }
    merged.set(bar.time,combined);
  }
  // Use the latest observed bucket. The API can lag the wall clock by a minute.
  const end=Math.max(history.at(-1)?.time??0,bars.at(-1)?.time??0);
  const cutoff=end-period.count*period.seconds;
  return [...merged.values()].filter(b=>b.time>cutoff).sort((a,b)=>a.time-b.time);
}
