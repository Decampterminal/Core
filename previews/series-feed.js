import {checkedDatabase,localStore,request,sqlite} from "../shared/local-store.js";
import {historyURL,parseSeries,validSample,decodeTick,combineTick,durations} from "./series-data.js";

const files=localStore("afterbell-series","files");
const current="history.sqlite",previous="history.previous.sqlite";
const seconds=()=>Math.floor(Date.now()/1000);
const schema="CREATE TABLE IF NOT EXISTS series(id TEXT PRIMARY KEY, saved INTEGER NOT NULL, payload TEXT NOT NULL)";
const key=(c,period)=>[c.provider,c.id,period].join(" / ");
const labels=new Set(["Extreme Fear","Fear","Neutral","Greed","Extreme Greed",""]);
function database(SQL,bytes) {
  if(!(bytes instanceof Uint8Array) || bytes.length>9000000) return;
  let db;
  try {
    db=checkedDatabase(SQL,bytes);
    db.exec("SELECT id,saved,payload FROM series LIMIT 1");
    return db;
  } catch {db?.close();}
}
async function cached(c,period) {
  const SQL=await sqlite();
  return files("readonly",async store=>{
    for(const id of [current,previous]) {
      const db=database(SQL,await request(store.get(id)));
      if(!db) continue;
      try {
        const row=db.exec("SELECT saved,payload FROM series WHERE id=?",[key(c,period)])[0]?.values[0];
        if(!row || row[1].length>200000) continue;
        const bars=JSON.parse(row[1]),saved=row[0];
        if(Number.isSafeInteger(saved) && saved<=Date.now()+5000 && Array.isArray(bars) && bars.length>0 &&
          bars.length<=365 && bars.every((b,i)=>validSample(c,period,b,Math.floor(saved/1000)) &&
            (!i || b.time>bars[i-1].time) && (c.kind!=="sentiment" || labels.has(b.classification))))
          return {bars,saved};
      } catch { /* Try the preceding checked snapshot. */ }
      finally {db.close();}
    }
  });
}
async function save(c,period,bars,saved) {
  const SQL=await sqlite();
  await files("readwrite",async store=>{
    let before=await request(store.get(current));
    let db=database(SQL,before);
    if(!db) {
      before=await request(store.get(previous));
      db=database(SQL,before);
      if(!db) {before=undefined;db=new SQL.Database();}
    }
    try {
      db.run(schema);
      // The first offline copy must include each new panel, even when its
      // first refresh lands just after another chart's initial write.
      const existed=!!db.exec("SELECT 1 FROM series WHERE id=?",[key(c,period)]).length;
      db.run("INSERT INTO series VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET saved=excluded.saved,payload=excluded.payload WHERE excluded.saved>=series.saved",
        [key(c,period),saved,JSON.stringify(bars)]);
      db.run("DELETE FROM series WHERE id IN (SELECT id FROM series ORDER BY saved DESC,id LIMIT -1 OFFSET 48)");
      const next=db.export();
      store.put(existed && before?before:next,previous);
      store.put(next,current);
    } finally {db.close();}
  });
}
// Upbit limits requests from browser origins. Even two visible KRW charts
// share one queue. A panel discarded while waiting never starts its request.
let upbitAfter=0;
async function waitForUpbit(signal) {
  while(upbitAfter>Date.now()) {
    signal.throwIfAborted();
    await new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(t);reject(signal.reason);};
      const t=setTimeout(()=>{signal.removeEventListener("abort",stop);resolve();},upbitAfter-Date.now());
      signal.addEventListener("abort",stop,{once:true});
    });
  }
  signal.throwIfAborted();
  upbitAfter=Date.now()+10300;
}
async function getJSON(c,period,signal) {
  if(c.provider==="Upbit") await waitForUpbit(signal);
  const response=await fetch(historyURL(c,period,seconds()),{signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
    cache:"no-store",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer"});
  if(!response.ok) throw Error("History request failed");
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let size=0,result="";
  for(;;) {
    const {value,done}=await reader.read();
    if(done) break;
    if((size+=value.byteLength)>524288) {await reader.cancel();throw Error("Oversized response");}
    result+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(result+decoder.decode());
}
function subscribe(c,period,emit) {
  let bars=[],saved=0,lastFlush=0,received=0,latestTick=0,flushed;
  let controller,ws,poll,retry,watchdog,pending,stopped=false,storage=true,state="Loading";
  const lifetime=new AbortController();
  const online=()=>!stopped && navigator.onLine && document.visibilityState!=="hidden";
  const daily=c.kind!=="candles";
  const stamp=()=>bars.at(-1)?.time??0;
  const delayed=()=>seconds()-stamp()>(daily?(c.kind==="fx"?5:2)*86400:durations[period]+180);
  function draw(status) {
    if(stopped) return;
    state=status;
    emit({bars,status,saved,storage});
  }
  function flush() {
    if(!bars.length || !saved || bars===flushed) return;
    flushed=bars;
    lastFlush=Date.now();
    save(c,period,bars,saved).then(()=>{
      if(!storage){storage=true;draw(state);}
    },()=>{storage=false;flushed=undefined;draw(state);});
  }
  function stopStream() {
    clearTimeout(watchdog);
    clearTimeout(retry);
    if(ws) {const old=ws;ws=undefined;old.close();}
    latestTick=0;
  }
  function schedule(delay) {
    clearTimeout(poll);
    if(online()) poll=setTimeout(refresh,delay);
  }
  function stream() {
    if(ws || !online() || c.provider!=="Binance" || !bars.length) return;
    let socket;
    try {socket=new WebSocket("wss://data-stream.binance.vision/ws/"+c.sym.toLowerCase()+"usdt@kline_"+period);}
    catch {return;}
    ws=socket;
    const arm=()=>{
      clearTimeout(watchdog);
      watchdog=setTimeout(()=>{if(ws===socket)socket.close();},30000);
    };
    arm();
    socket.onmessage=e=>{
      if(ws!==socket || !online() || typeof e.data!=="string" || e.data.length>8192) return;
      let packet;
      try{packet=JSON.parse(e.data);}catch{return;}
      const bar=decodeTick(c,period,packet,seconds());
      if(!bar || packet.E<=latestTick) return;
      const next=combineTick(bars,bar,period);
      if(!next) {
        if(!controller) refresh();
        return;
      }
      latestTick=packet.E;
      arm();
      if(next===bars) return;
      bars=next;
      saved=received=Date.now();
      draw("Live");
      if(packet.k.x || saved-lastFlush>30000) flush();
    };
    socket.onclose=()=>{
      if(ws!==socket) return;
      stopStream();
      if(!online()) return;
      if(state==="Live") draw("Snapshot");
      retry=setTimeout(stream,15000);
      schedule(7000);
    };
  }
  async function refresh() {
    if(!online() || controller) return;
    const run=controller=new AbortController(),started=Date.now();
    if(!bars.length) draw("Loading");
    try {
      const rows=parseSeries(c,period,await getJSON(c,period,run.signal),seconds());
      if(controller!==run || !online()) return;
      if(!rows.length || rows.at(-1).time<stamp()) throw Error("History moved backwards");
      if(received>started && rows.at(-1).time===stamp()) rows[rows.length-1]=bars.at(-1);
      if(c.kind==="candles" && rows.at(-1).time===stamp() && rows.at(-1).volume<bars.at(-1).volume)
        rows[rows.length-1]=bars.at(-1);
      bars=rows;saved=Date.now();
      draw(delayed()?"Delayed":daily?"Daily":latestTick && saved-received<30000?"Live":"Snapshot");
      flush();
      stream();
      schedule(daily?1800000:ws?180000:45000);
    } catch {
      if(controller!==run || stopped) return;
      if(state!=="Live" || !ws) draw(bars.length?"Cached":navigator.onLine?"Unavailable":"Offline");
      schedule(60000);
    } finally {if(controller===run)controller=undefined;}
  }
  function pause() {
    clearTimeout(poll);
    controller?.abort();
    controller=undefined;
    stopStream();
    flush();
    draw(bars.length?"Cached":"Offline");
  }
  function resume() {
    if(!online()) return pause();
    if(!pending) refresh();
  }
  for(const event of ["online","offline","pageshow"]) window.addEventListener(event,resume,{signal:lifetime.signal});
  document.addEventListener("visibilitychange",resume,{signal:lifetime.signal});
  window.addEventListener("pagehide",pause,{signal:lifetime.signal});
  draw("Loading");
  pending=cached(c,period).then(value=>{
    if(!value || stopped || saved) return;
    ({bars,saved}=value);flushed=bars;
    draw("Cached");
  }).catch(()=>{storage=false;}).finally(()=>{pending=null;resume();});
  return {retry:resume,stop(){stopped=true;lifetime.abort();pause();}};
}

export function seriesFeed() {
  const sources=new Map();
  return function watch(c,period,render) {
    const id=key(c,period);
    let source=sources.get(id);
    if(!source) {
      source={listeners:new Set()};
      sources.set(id,source);
      source.handle=subscribe(c,period,data=>{
        source.value=data;
        for(const fn of source.listeners) fn(data);
      });
    }
    source.listeners.add(render);
    render(source.value);
    return {refresh:source.handle.retry,close(){
      source.listeners.delete(render);
      if(!source.listeners.size && sources.get(id)===source) {
        sources.delete(id);
        source.handle.stop();
      }
    }};
  };
}
