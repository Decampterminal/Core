import {libraryChart,widgetMarket} from "./chart-catalog.js";
import {summary} from "./chart-view.js";
import {symbols} from "./widget-format.js";
import watchlist from "../widget-starter/examples/watchlist.json";

const storage="afterbell-widget-tickers-v1";
const period={range:"24h",count:24,seconds:3600};
const valid=value=>symbols.includes(value) || (typeof value==="string" && value.startsWith("series:") &&
  widgetMarket(libraryChart(value)));
const chartId=value=>symbols.includes(value) && value!=="active"?"chart:"+value:value;

function snapshot(token,{bars,status}) {
  // Use the same hourly candles as the chart. Gaps must not make older
  // observations count toward the latest 24 hourly buckets.
  const start=bars.at(-1)?.time-(period.count-1)*period.seconds;
  const recent=bars.slice(-period.count).filter(b=>b.time>=start);
  return {token,bars:recent,period,status,...summary({bars:recent,period})};
}

export function widgetTickers(series,getMarket,refresh) {
  const preferences=new Map(),feeds=new Map();
  try {
    const saved=JSON.parse(localStorage.getItem(storage));
    if(Array.isArray(saved)) for(const pair of saved) {
      if(!Array.isArray(pair) || typeof pair[0]!=="string") continue;
      const [key,value]=pair;
      if(key.endsWith("/rows")?Array.isArray(value) && value.every(valid):valid(value)) preferences.set(key,value);
    }
  } catch { /* Use each block's original ticker. */ }
  function save() {
    try {localStorage.setItem(storage,JSON.stringify([...preferences]));}
    catch { /* Keep changes in memory when storage is unavailable. */ }
  }
  function forget(id) {
    for(const key of preferences.keys()) if(key.startsWith(id+"~") || key.startsWith(id+"/")) preferences.delete(key);
    save();
  }
  // Copies have separate area IDs. A modified source block starts with its
  // new default. The installed JSON is never rewritten by a display choice.
  function bind(id,manifest) {
    const key=i=>id+"/"+i+"/"+manifest.blocks[i].symbol;
    const original=i=>preferences.get(key(i))??manifest.blocks[i].symbol;
    // The built-in list starts with quotes followed by its help text. Keep
    // existing per-row selections when the user first changes its length.
    const quotes=manifest.blocks.filter(b=>b.type==="quote");
    const editable=manifest.id===watchlist.id && quotes.length>0 &&
      manifest.blocks.every((b,i)=>b.type===(i<quotes.length?"quote":"text"));
    const listKey=id+"/"+quotes.map(b=>b.symbol).join(",")+"/rows";
    const initial=editable?quotes.map((_,i)=>original(i)):null;
    const rows=()=>preferences.get(listKey)??initial;
    const symbol=editable?i=>rows()[i]:original;
    function update(next) {
      preferences.set(listKey,next);
      save();
      refresh();
    }
    function choose(i,added) {
      const adding=i===null,target=adding?null:chartId(symbol(i));
      series.browse({ticker:true,adding,target,active:adding?rows().map(chartId):[],
        label:adding?manifest.name:manifest.name+" · "+(libraryChart(target)?.symbol??"Follow chart"),
        choose(item) {
          const value=!item?"active":item.kind==="pool"?item.sym:item.id;
          if(!valid(value)) return;
          if(editable) {
            if(adding && rows().includes(value)) return;
            const next=rows().slice();
            next[adding?next.length:i]=value;
            update(next);
            added?.();
            return;
          }
          if(value===manifest.blocks[i].symbol) preferences.delete(key(i));
          else preferences.set(key(i),value);
          save();
          refresh();
        }});
    }
    if(!editable) return {symbol,choose};
    return {symbol,choose,count:()=>rows().length,add:done=>choose(null,done),
      remove:i=>update(rows().filter((_,index)=>index!==i))};
  }
  function get(symbol) {
    if(!symbol.startsWith("series:")) return getMarket(symbol);
    if(!feeds.has(symbol)) {
      const token=libraryChart(symbol),entry={};
      feeds.set(symbol,entry);
      entry.handle=series.watch(token,"1h",data=>{
        entry.value=snapshot(token,data);
        // watch() provides its first snapshot synchronously during refresh.
        if(entry.handle) refresh();
      });
    }
    return feeds.get(symbol).value;
  }
  function releaseUnused(used) {
    for(const [symbol,entry] of feeds) if(!used.has(symbol)) {
      entry.handle.close();
      feeds.delete(symbol);
    }
  }
  return {bind,get,releaseUnused,forget};
}
