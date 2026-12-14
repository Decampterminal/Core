import {settingsControl} from "../frontend/connection-control.js";
import {tickerImage} from "../frontend/ui.js";
import {badge,icon,tool} from "./series-library.js";
import watchlist from "../widget-starter/examples/watchlist.json";

function node(tag,className,text) {
  const el=document.createElement(tag);
  if (className) el.className=className;
  if (text!==undefined) el.textContent=text;
  return el;
}

export function sparkline(bars,color) {
  const values=bars.map(b=>b.close);
  const min=Math.min(...values),range=Math.max(...values)-min;
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("class","widget-trend");
  svg.setAttribute("viewBox","0 0 240 38");
  svg.setAttribute("preserveAspectRatio","none");
  svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(svg.namespaceURI,"polyline");
  path.setAttribute("points",values.map((n,i)=>(i*240/(values.length-1)).toFixed(2)+","+
    (range?36-34*(n-min)/range:19).toFixed(2)).join(" "));
  path.setAttribute("stroke",color);
  path.setAttribute("fill","none");
  path.setAttribute("stroke-width","1.8");
  path.setAttribute("stroke-linejoin","round");
  path.setAttribute("vector-effect","non-scaling-stroke");
  svg.append(path);
  return svg;
}

function tickerHeader(root,tickers,index) {
  const meta=node("div","widget-meta"),status=node("span");
  const ticker=node(tickers?"button":"span","widget-ticker");
  if(tickers) {
    ticker.type="button";
    ticker.setAttribute("aria-haspopup","dialog");
    ticker.onclick=()=>tickers.choose(index);
  }
  meta.append(ticker,status);
  let remove;
  if(tickers?.remove) {
    remove=tool("Remove from watchlist","minus",()=>{
      const list=root.parentElement;
      tickers.remove(index);
      const next=list.children[index]??list.lastElementChild;
      (next?.querySelector(".widget-ticker")??list.parentElement.querySelector(".widget-add-ticker")).focus();
    });
    meta.append(remove);
  }
  root.append(meta);
  let previous;
  return series=>{
    const {token,period}=series;
    const pair=token.symbol??token.sym+" / USDC";
    if(previous!==pair) {
      previous=pair;
      ticker.innerHTML=(tickerImage(token.sym)||badge(token))+"<b></b>"+(tickers?icon("more"):"");
      ticker.querySelector("b").textContent=pair;
      if(tickers) ticker.setAttribute("aria-label","Change ticker · "+pair);
      remove?.setAttribute("aria-label","Remove "+pair+" from watchlist");
    }
    status.textContent=period.range+" · "+series.status;
  };
}

function drawMarket(root,block,s) {
  const {token,period,bars,last,change,volume}=s;
  root.replaceChildren();
  const price=n=>n==null?"—":n.toFixed(token.precision);
  if (block.type==="quote") {
    const figure=node("div","widget-figure",price(last));
    const color=change==null?"":change<0?"loss":"gain";
    figure.append(node("span",color,change==null?"—":(change>=0?"+":"")+change.toFixed(2)+"%"));
    root.append(figure);
    if (block.trend && bars.length>1) root.append(sparkline(bars,color?"var(--"+color+")":"#aaa"));
  } else {
    const values=bars.length===period.count?{
      open:price(bars[0].open),high:price(Math.max(...bars.map(b=>b.high))),
      low:price(Math.min(...bars.map(b=>b.low))),volume
    }:{};
    const list=node("div","widget-stats");
    for (const key of block.fields) {
      const cell=node("div");
      const label=key==="volume" && token.quote?"Volume ("+token.sym+")":key[0].toUpperCase()+key.slice(1);
      cell.append(node("small","",label),node("strong","",values[key]??"—"));
      list.append(cell);
    }
    root.append(list);
  }
}

function marketBlock(parent,b,tickers,slot,continued=false) {
  const el=node("div","widget-market");
  parent.append(el);
  const header=continued?null:tickerHeader(el,tickers,slot);
  const body=node("div","widget-data");
  el.append(body);
  let priorBars,stamp;
  return get=>{
    const series=get(tickers?.symbol(slot)??b.symbol),last=series.bars.at(-1);
    // Older corrections replace the series. Only the open candle mutates in place.
    const next=[series.token.sym,series.token.quote,series.period.range,series.status,
      last?.time,last?.open,last?.high,last?.low,last?.close,last?.volume].join("/");
    if (series.bars===priorBars && next===stamp) return;
    header?.(series);
    drawMarket(body,b,series);
    priorBars=series.bars;
    stamp=next;
  };
}

function watchlistView(root,actions,tickers) {
  const list=node("div","widget-watchlist"),rows=[];
  const add=tool("Add ticker","plus",()=>tickers.add(()=>{
    list.lastElementChild?.querySelector(".widget-ticker").focus();
  }));
  add.classList.add("widget-add-ticker");
  add.setAttribute("aria-haspopup","dialog");
  actions.prepend(add);
  root.append(list);
  return get=>{
    const count=tickers.count();
    while(rows.length>count) {
      rows.pop();
      list.lastElementChild.remove();
    }
    while(rows.length<count) rows.push(marketBlock(list,{type:"quote"},tickers,rows.length));
    for(const update of rows) update(get);
  };
}

// Keep interactive elements and the user's focus stable across feed updates.
export function renderCard(root,manifest,manage,settings,addClock,tickers) {
  const bar=node("div","bar");
  bar.append(node("h3","",manifest.name));
  const actions=node("div","action-row widget-controls");
  const usesMarket=manifest.blocks.some(b=>b.type==="quote" || b.type==="stats");
  if(settings && usesMarket) actions.append(settingsControl(manifest.name+" RPC settings",settings));
  if (manage) {
    const label="Manage "+manifest.name;
    const button=usesMarket?node("button","widget-more","•••"):settingsControl(label,manage);
    if(!usesMarket) button.className="widget-more widget-config";
    button.setAttribute("aria-label",label);
    button.setAttribute("aria-haspopup","dialog");
    button.dataset.tip="Manage widget";
    button.onclick=manage;
    actions.append(button);
  }
  if(addClock) {
    const button=tool("Add clock","plus",addClock);
    button.setAttribute("aria-haspopup","dialog");
    actions.append(button);
  }
  root.replaceChildren(bar);
  const markets=[],clocks=[];
  if(tickers?.add) markets.push(watchlistView(root,actions,tickers));
  if(actions.childElementCount) bar.append(actions);
  for (const [index,b] of manifest.blocks.entries()) {
    if(tickers?.add && b.type==="quote") continue;
    if (b.type==="text") {
      // Older installed copies retain the starter's original USDC footer.
      if(manifest.id===watchlist.id && b.text.trim()==="Prices and volume are denominated in USDC.") continue;
      root.append(node("p","",b.text));
    }
    else if (b.type==="clock") {
      const row=node("div","widget-clock"),label=node("div");
      const date=node("small"),time=node("span","widget-time");
      const day=new Intl.DateTimeFormat("en-US",{timeZone:b.zone,weekday:"short",month:"short",day:"numeric"});
      const clock=new Intl.DateTimeFormat("en-GB",{timeZone:b.zone,timeStyle:"medium",hourCycle:"h23"});
      label.append(node("b","",b.label),date);
      row.append(label,time);
      root.append(row);
      clocks.push(now=>{
        date.textContent=day.format(now);
        time.textContent=clock.format(now);
      });
    } else {
      const previous=manifest.blocks[index-1];
      const continued=b.type==="stats" && previous?.type==="quote" && previous.symbol===b.symbol;
      const slot=continued?index-1:index;
      markets.push(marketBlock(root,b,tickers,slot,continued));
    }
  }
  return {markets,clocks};
}
