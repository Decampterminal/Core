import {tokens,periods,allPeriods,day,bucket,historyUrl,parseHistory,reconcile,recordTransaction,groupFor,aggregate,availableHistory,compareOrder} from "./candles.js";
import {solanaFeed} from "./solana-feed.js";
import {openCache} from "./candle-cache.js";

const now=()=>Math.floor(Date.now()/1000);
const delay=90_000;

export function marketFeed(render) {
  const series=tokens.flatMap(token=>allPeriods.map(period=>({
    token,period,bars:[],updated:0,coveredBefore:0,snapshot:0,requested:0,loading:false,error:false
  })));
  const get=(token,period=day)=>series.find(s=>s.token===token && s.period===period);
  const dirty=new Set(),fills=[],pinned=new Set();
  const trades=new Map(tokens.map(token=>[token,[]]));
  function rememberTrades(token,{signature,slot,index,time,swaps}) {
    const current=trades.get(token);
    if (current.length===50 && slot<current.at(-1).slot) return;
    const events=swaps.map((swap,event)=>({...swap,signature,slot,index,time,event}));
    trades.set(token,[...events,...current].sort((a,b)=>compareOrder(b,a)).slice(0,50));
  }
  let cache,saving=false,saveFailed=false,active=get(tokens[0]),ready=false,paused=true,frame;
  let interval,session;
  let cooldown=0;
  const attempts=[];
  function repaint() {
    if(!frame) frame=requestAnimationFrame(()=>{frame=0;render();});
  }
  async function flush(retry=false) {
    if (!cache || saving || (saveFailed && !retry)) return;
    saving=true;
    const before=cache.recovery;
    let pending;
    try {
      while (dirty.size || fills.length) {
        await cache.save(()=>{
          pending={series:[...dirty],fills:fills.splice(0)};
          dirty.clear();
          return pending;
        });
        pending=undefined;
      }
      if (saveFailed || before!==cache.recovery) repaint();
      saveFailed=false;
    } catch {
      // Keep the unsaved batch until Refresh or reconnect. A storage error
      // must not disable persistence for the remainder of this session.
      if (pending) {
        for (const s of pending.series) dirty.add(s);
        fills.unshift(...pending.fills);
      }
      saveFailed=true;
      repaint();
    } finally {saving=false;}
  }
  function changed(s) {
    if (cache) {
      if (!dirty.size) queueMicrotask(flush);
      dirty.add(s);
    }
    repaint();
  }
  function fillHistory(s) {
    if (s.bars.length===s.period.count || (!s.error && navigator.onLine)) return;
    const stamp=now();
    const {bars,updated}=availableHistory(series,s,stamp);
    if (bars.length<=s.bars.length) return;
    s.bars=reconcile(s.bars,bars,s.period,s.latest?.time??0,stamp);
    s.updated=Math.max(s.updated,updated);
    changed(s);
  }
  async function load(s) {
    const {token,period}=s;
    const time=Date.now();
    if (paused || !ready || s.loading || time-s.requested<(s.error?60000:delay)) return;
    while (attempts.length && attempts[0]<=time-60000) attempts.shift();
    if (time<cooldown || attempts.length>=6) {
      s.error=true;
      fillHistory(s);
      repaint();
      return;
    }
    attempts.push(time);
    const {signal}=session;
    const group=groupFor(period);
    const targets=group.periods.map(p=>get(token,p));
    for (const target of targets) {
      target.requested=time;
      target.loading=true;
    }
    repaint();
    try {
      const response=await fetch(historyUrl(token,group),{
        signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),credentials:"omit"
      });
      if (response.status===429) cooldown=Date.now()+60000;
      if (!response.ok) throw Error("History unavailable");
      const history=parseHistory(await response.json(),token,group,now());
      if (signal.aborted) return;
      const stamp=now();
      for (const target of targets) {
        // An inactive pool can have no candle for the current interval.
        // Keep the actual chart window without fabricating a current quote.
        const {seconds,count}=target.period;
        const cutoff=bucket(stamp,seconds)-seconds*count;
        const bars=aggregate(history,target.period).filter(b=>b.time>cutoff);
        if (!bars.length) {target.error=true;continue;}
        target.bars=reconcile(target.bars,bars,target.period,target.latest?.time??0,stamp)
          .filter(b=>b.time>cutoff);
        target.coveredBefore ||= Math.floor(time/1000);
        target.snapshotStart=Math.floor(time/1000);
        target.snapshot=target.updated=stamp;
        target.error=false;
        changed(target);
      }
    } catch {if (!signal.aborted) for (const target of targets) target.error=true;}
    finally {
      if (!signal.aborted) {
        for (const target of targets) target.loading=false;
        // A failed request can finish either before or after a finer series.
        for (const target of targets) if (target!==active) fillHistory(target);
        fillHistory(active);
        repaint();
      }
    }
  }
  function refresh() {
    load(active);
    for(const current of pinned) load(current);
    for (const token of tokens) load(get(token));
    // Warm both short views for the selected pool, after visible data.
    load(get(active.token,periods[0]));
  }
  const solana=solanaFeed((token,tx)=>{
    const receivedAt=now();
    rememberTrades(token,tx);
    if (cache) {
      fills.push({token,...tx});
      // Bound the retry queue to the same 512 receipts per pool as SQLite.
      if (saveFailed && fills.length>512) {
        let count=0;
        for (let i=fills.length-1;i>=0;i--) {
          if (fills[i].token===token && ++count>512) fills.splice(i,1);
        }
      }
    }
    if (tx.source==="history") {
      if (cache) queueMicrotask(flush);
      repaint();
      return;
    }
    // Keep the current candle even before its history is requested. A change
    // of interval must not replace a live price with an older pool snapshot.
    for (const period of allPeriods) {
      const s=get(token,period);
      recordTransaction(s,tx,receivedAt);
      changed(s);
    }
  },repaint);
  function pause() {
    paused=true;
    clearInterval(interval);
    session?.abort();
    for (const s of series) if (s.loading) {s.loading=false;s.requested=0;}
    solana.stop();
    flush();
    repaint();
  }
  function resume() {
    if (!ready || document.hidden || !paused || !navigator.onLine) return;
    paused=false;
    if (saveFailed) flush(true);
    session=new AbortController();
    refresh();
    solana.start();
    interval=setInterval(()=>{refresh();repaint();},15000);
  }
  async function start() {
    try {
      cache=await openCache();
      const restored=await cache.restore(series,now());
      solana.restore(restored);
      for (const tx of restored) rememberTrades(tx.token,tx);
      for (const s of series) {
        if (s.bars.length && s.updated<=now()) s.coveredBefore=s.updated;
        if (s.bars.length===s.period.count && s.updated<=now() && s.updated>=now()-90) s.requested=s.updated*1000;
      }
    } catch {cache=null;}
    ready=true;
    fillHistory(active);
    for(const current of pinned) fillHistory(current);
    repaint();
    resume();
  }
  document.addEventListener("visibilitychange",()=>document.hidden?pause():resume());
  window.addEventListener("pagehide",pause);
  window.addEventListener("pageshow",resume);
  window.addEventListener("offline",pause);
  window.addEventListener("online",()=>{
    for (const s of series) s.requested=0;
    resume();
  });
  start();
  return {
    get,
    pin(series) {
      pinned.add(series);
      fillHistory(series);
      load(series);
      return ()=>pinned.delete(series);
    },
    trades:token=>trades.get(token),
    select(token,period) {
      active=get(token,period);
      solana.select(token);
      fillHistory(active);
      load(active);
      repaint();
    },
    status(s) {
      if (!s.bars.length) {
        if (!navigator.onLine) return "Offline";
        return s.error && !s.loading?"Unavailable":"Loading";
      }
      if (!navigator.onLine) return "Cached";
      if (s.error && s.bars.length<s.period.count) return "Partial";
      if (s.latest && now()-s.latest.time<90) {
        if (s.latest.source==="rpc") return "Recent";
        if (s.latest.source==="socket" && solana.connected(s.token)) return "Live";
      }
      if (s.snapshot && now()-s.snapshot<180) {
        if (s.bars.at(-1).time+s.period.seconds<now()-120) return "Delayed";
        return "Snapshot";
      }
      return "Cached";
    },
    configure(info) {
      for(const s of series) {
        if(s.latest) s.latest={...s.latest,source:"cache",host:undefined};
      }
      solana.reconfigure(info);
      repaint();
    },
    get provider(){return solana.provider;},
    get storage(){
      if (!ready) return "Opening local SQLite…";
      if (!cache) return "Storage unavailable · prices are kept in this tab only";
      if (saveFailed) return "Could not save prices. Free space and select Refresh to retry.";
      if (cache.recovery==="previous") return "Restored from the previous SQLite snapshot";
      if (cache.recovery==="empty") return "Market cache damaged. Reconnect to download prices.";
      if (cache.recovery==="rebuilt") return "SQLite cache rebuilt on this device";
      if (cache.recovery==="readonly") return "Market cache is read-only. Free space to save prices.";
      return "SQLite cache on this device";
    },
    retry(){flush(true);active.requested=0; load(active);solana.retry();}
  };
}
