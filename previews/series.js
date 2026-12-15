import {createModal,createSelect} from "../frontend/ui.js";
import {catalog,lookup,chartURL,tagFor} from "./chart-catalog.js";
import {areaSource} from "./area-tree.js";
import {widgetDocument,wrapperURL} from "../desktop/chart-frame.cjs";
import {choicesFor,defaultPeriod,durations} from "./series-data.js";
import {seriesFeed} from "./series-feed.js";
import {createSeriesPlot} from "./series-plot.js";
import {badge,icon,tool,chartLibrary} from "./series-library.js";

const options=[["line","Line chart"],["volume","Volume"],["sma","SMA 20"],["ema","EMA 50"],["bands","Bollinger 20, 2σ"],["rsi","RSI 14"]];
const key=id=>"afterbell-instrument-v1-"+id;
function preferences(id,c) {
  let stored;
  try {stored=JSON.parse(localStorage.getItem(key(id)));} catch { /* Temporary settings. */ }
  const prefs={period:choicesFor(c).includes(stored?.period)?stored.period:defaultPeriod(c)};
  for(const [name] of options) prefs[name]=stored?.[name]===true || (name==="volume" && stored?.[name]!==false);
  return prefs;
}
function save(id,prefs) {
  try {localStorage.setItem(key(id),JSON.stringify(prefs));return true;} catch {return false;}
}
function settingsPanel() {
  const root=document.createElement("section");
  root.id="series-settings";
  root.setAttribute("aria-labelledby","series-title");
  root.innerHTML='<div class="bar"><h2 id="series-title"></h2><button data-close aria-label="Close chart settings">×</button></div>'+
    '<p class="series-note"></p><div id="studies"></div><p class="study-requirement" hidden></p><p class="series-details"></p>'+
    '<div class="action-row"><button type="button" class="primary" data-close>Done</button><button type="button" id="refresh-series">Refresh</button><button type="button" id="view-online">TradingView</button></div>';
  document.body.append(root);
  const modal=createModal(root);
  return (c,prefs,data,apply,refresh,switchTo)=>{
    const online=root.querySelector("#view-online");
    online.hidden=!["Binance","Coinbase"].includes(c.provider);
    online.onclick=()=>{modal.close();switchTo(lookup("tv:"+c.tv));};
    const needs=root.querySelector(".study-requirement");
    function requirements() {
      const have=data?.bars?.length??0;
      const wanted=Math.max(prefs.ema?50:0,prefs.sma||prefs.bands?20:0,prefs.rsi?15:0);
      needs.hidden=!have || have>=wanted;
      needs.textContent=needs.hidden?"":"Some studies need "+wanted+" observations. Select a longer history.";
    }
    requirements();
    root.querySelector("h2").textContent=c.symbol;
    root.querySelector(".series-note").textContent=c.provider+" · "+(c.kind==="sentiment"?"Daily index from 0 to 100.":
      c.kind==="fx"?"Daily reference rates on published dates.":"Spot market · volume in "+c.sym+". The latest candle may change.");
    const list=root.querySelector("#studies");
    list.replaceChildren();
    for(const [name,label] of options) {
      if(c.kind!=="candles" && (name==="line" || name==="volume")) continue;
      const b=document.createElement("button");
      b.type="button";b.textContent=label;b.dataset.indicator=name;
      b.setAttribute("aria-pressed",String(prefs[name]));
      b.onclick=()=>{
        prefs[name]=!prefs[name];
        b.setAttribute("aria-pressed",String(prefs[name]));
        apply();requirements();
      };
      list.append(b);
    }
    const stamp=data?.bars.at(-1)?.time;
    const status=data?.status||"Loading";
    root.querySelector(".series-details").textContent=(stamp?
      status+" · "+data.bars.length+" values · Last observation "+new Date(stamp*1000).toISOString().slice(0,16).replace("T"," ")+" UTC. ":
      status+". ")+(data?.storage===false?"Storage is unavailable. Changes are temporary.":"History is cached locally when available.")+
      (c.provider==="Binance"?" If this market is unavailable in your region, choose a USD or KRW pair.":"");
    root.querySelector("#refresh-series").onclick=()=>{modal.close();refresh();};
    modal.present();
  };
}
function header(host,c,browse,share) {
  const bar=document.createElement("div");
  bar.className="bar";
  bar.innerHTML='<div class="series-id">'+badge(c)+'<div><h2></h2><small></small></div></div><div class="series-value"><strong></strong><small></small></div>';
  const name=bar.querySelector("h2");
  name.textContent=c.symbol;
  name.classList.toggle("market-pair-title",!!c.quote);
  const source=bar.querySelector(".series-id small");
  source.textContent=c.kind==="widget"?"Pinned · "+c.tv:c.provider;
  const swap=tool("Change "+c.symbol+" chart","more",browse);
  swap.classList.add("series-change");
  bar.firstChild.append(swap);
  host.append(bar);
  const post=tool("Add "+c.symbol+" to chat","share",()=>share(tagFor(c)));
  return {bar,source,post,value:bar.querySelector("strong"),change:bar.querySelector(".series-value small")};
}

function nativePanel({host,c,id,prefs,browse,share,switchTo},watch,configure) {
  const {value,change,source,post}=header(host,c,browse,share);
  const mood=c.kind==="sentiment";
  if(mood) {
    const link=document.createElement("a");
    link.href="https://alternative.me/crypto/fear-and-greed-index/";
    link.target="_blank";link.rel="noopener noreferrer";
    link.textContent="Alternative.me";
    source.replaceChildren(link);
  }
  const root=document.createElement("div");
  root.className="series-body";
  root.innerHTML='<div class="series-plot" role="img"></div><output class="series-read" aria-live="polite"></output>'+
    '<span class="series-legend"></span><div class="series-empty"><span></span><button type="button">Retry</button></div>';
  host.append(root);
  const el=root.querySelector(".series-plot"),empty=root.querySelector(".series-empty"),reading=root.querySelector("output");
  const tools=document.createElement("div");
  tools.className="chart-tools series-tools action-row";
  tools.innerHTML='<button class="pair-period" type="button"></button><button class="series-state" type="button"></button>';
  const picker=tools.firstChild,status=tools.lastChild;
  picker.setAttribute("aria-label",c.symbol+" period");
  const studies=tool(c.symbol+" indicators and data","tune",open);
  const brand=document.querySelector("#quote .chart-tools a").cloneNode(true);
  brand.setAttribute("aria-label",c.symbol+" · Lightweight Charts by TradingView");
  if(c.tv) brand.href=chartURL(c.tv);
  tools.append(studies,post,brand);
  host.append(tools);
  status.onclick=open;
  createSelect(picker,choicesFor(c).map(v=>[v,v]),prefs.period);
  picker.onchange=()=>{
    prefs.period=picker.value;
    persist();
    start();
  };
  let data,active,plot,temporary=false;
  const money=new Intl.NumberFormat("en-US",{minimumFractionDigits:c.precision,maximumFractionDigits:c.precision});
  function persist(){temporary=!save(id,prefs);}
  function open() {
    configure(c,prefs,temporary?{...data,storage:false}:data,()=>{persist();paint();},()=>active?.refresh(),switchTo);
  }
  function paint() {
    plot?.dispose();
    plot=createSeriesPlot(el,c,prefs.period,prefs,reading);
    const legend=options.filter(([name])=>!["line","volume"].includes(name) && prefs[name]).map(([,label])=>label);
    root.querySelector(".series-legend").textContent=legend.join(" · ");
    if(data) draw(data);
  }
  function draw(next) {
    data=next;
    const {bars}=data,last=bars.at(-1);
    value.textContent=last?money.format(last.close):"—";
    let detail="",move;
    if(mood) detail=last?.classification??"";
    else if(last) {
      const reference=c.kind==="fx" || durations[prefs.period]>=86400?bars.at(-2):
        bars.find(b=>b.time===last.time-86400);
      if(reference?.close>0) {
        move=(last.close/reference.close-1)*100;
        const unit=c.kind==="fx"?"1d":durations[prefs.period]>=86400?prefs.period:"24h";
        detail=(move>0?"+":"")+move.toFixed(2)+"% · "+unit;
      }
    }
    change.textContent=detail;
    change.className=move>0?"gain":move<0?"loss":"";
    status.textContent=data.status;
    status.dataset.state=data.status;
    status.dataset.tip=(!data.storage||temporary?"Storage unavailable · ":"")+c.provider+" · "+
      (last?new Date(last.time*1000).toISOString().slice(0,16).replace("T"," ")+" UTC":"Chart settings");
    status.setAttribute("aria-label",c.symbol+" · "+data.status+" · data settings");
    empty.hidden=!!last;
    empty.querySelector("span").textContent=({Offline:"No local history",Loading:"Loading "+c.symbol+"…"})[data.status]??"Data unavailable";
    empty.querySelector("button").hidden=data.status==="Loading";
    plot.draw(bars);
  }
  function start() {
    active?.close();
    data=undefined;paint();
    active=watch(c,prefs.period,draw);
  }
  empty.querySelector("button").onclick=()=>active?.refresh();
  start();
  return ()=>{active?.close();plot.dispose();};
}
function onlinePanel({host,c,id,prefs,browse,share,switchTo}) {
  const {bar,post}=header(host,c,browse,share);
  bar.lastElementChild.replaceChildren(post);
  const body=document.createElement("div");
  body.className="series-body";
  const tools=document.createElement("div");
  tools.className="chart-tools series-tools action-row";
  const picker=document.createElement("button");
  picker.type="button";
  picker.className="pair-period";
  picker.setAttribute("aria-label",c.symbol+" initial period");
  createSelect(picker,Object.keys(durations).map(v=>[v,v]),prefs.period);
  const link=document.createElement("a");
  link.href=chartURL(c.tv);
  link.target="_blank";link.rel="noopener noreferrer";link.textContent="TradingView ↗";
  const info=document.createElement("small");
  info.textContent="Online";
  tools.append(picker,info,tool("Reload "+c.symbol,"reload",load));
  const local=[...catalog.values()].find(item=>item.kind==="candles" && item.tv===c.tv)??
    (/^BINANCE:[A-Z0-9]{2,14}USDT$/.test(c.tv)?lookup("series:"+c.tv.slice(8,-4)):null);
  if(local?.kind==="candles") {
    const back=document.createElement("button");
    back.type="button";back.textContent="Local";back.className="local-return";
    back.dataset.tip="Return to "+local.symbol;
    back.onclick=()=>switchTo(local);
    tools.append(back);
  }
  tools.append(link);
  host.append(body,tools);
  let timeout,activeFrame;
  const controller=new AbortController();
  const frameOrigin=location.protocol==="afterbell:"?"afterbell://chart":"null";
  function failed() {
    clearTimeout(timeout);
    activeFrame=undefined;
    info.textContent="Unavailable";
    body.innerHTML='<div class="series-empty"><span>Unable to load TradingView</span><button type="button">Retry</button></div>';
    body.querySelector("button").onclick=load;
  }
  window.addEventListener("message",e=>{
    if(!activeFrame || activeFrame.contentWindow!==e.source || e.origin!==frameOrigin) return;
    if(e.data==="afterbell-chart-failed") failed();
    if(e.data==="afterbell-chart-loaded") {
      clearTimeout(timeout);
      info.textContent="Online";
    }
  },{signal:controller.signal});
  function load() {
    clearTimeout(timeout);
    activeFrame=undefined;
    body.replaceChildren();
    if(!navigator.onLine) {
      info.textContent="Offline";
      body.innerHTML='<div class="series-empty"><span>Connect to view TradingView</span></div>';
      return;
    }
    const view=document.createElement("iframe");
    view.title="TradingView · "+c.tv;
    view.referrerPolicy="no-referrer";
    view.setAttribute("sandbox","allow-scripts allow-same-origin");
    view.setAttribute("allow","camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
    view.src=location.protocol==="afterbell:"?wrapperURL(c.tv,prefs.period):
      "data:text/html;charset=utf-8,"+encodeURIComponent(widgetDocument(c.tv,prefs.period));
    info.textContent="Loading";
    timeout=setTimeout(failed,30000);
    activeFrame=view;
    body.append(view);
  }
  picker.onchange=()=>{prefs.period=picker.value;save(id,prefs);load();};
  for(const event of ["online","offline"]) window.addEventListener(event,load,{signal:controller.signal});
  load();
  return ()=>{controller.abort();clearTimeout(timeout);body.replaceChildren();};
}
export function seriesViews() {
  const browse=chartLibrary(),configure=settingsPanel(),watch=seriesFeed();
  const views=new Map();
  return {
    browse,watch,
    copyPreferences(fromId,toId) {
      const c=lookup(areaSource(fromId));
      if(!c || c.external || areaSource(toId)!==c.id || fromId===toId) return false;
      return save(toId,views.get(fromId)?.prefs??preferences(fromId,c));
    },
    dock(panes,open,share,switchTo) {
      for(const [id,view] of views) if(panes.get(id)!==view.host) {
        view.dispose();
        view.host.replaceChildren();
        views.delete(id);
      }
      for(const [id,host] of panes) {
        // The area owns the controls; the catalog ID still identifies the
        // feed so equal instrument/period pairs can share one subscription.
        const c=lookup(areaSource(id));
        if(!c || c.external || views.has(id)) continue;
        const prefs=preferences(id,c);
        const panel={host,c,id,prefs,share,browse:()=>open(id),switchTo:item=>switchTo(id,item)};
        const dispose=c.kind==="widget"?onlinePanel(panel):nativePanel(panel,watch,configure);
        views.set(id,{host,prefs,dispose});
      }
    }
  };
}
