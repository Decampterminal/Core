import {settingsControl} from "../frontend/connection-control.js";
import {tickerImage} from "../frontend/ui.js";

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

function drawMarket(root,block,s,continued) {
  const {token,period,bars,last,change,status,volume}=s;
  root.replaceChildren();
  if (!continued) {
    const meta=node("div","widget-meta");
    // The image is bundled by the room and only selected by a known market symbol.
    meta.innerHTML=tickerImage(token.sym);
    meta.append(node("b","",token.sym+" / USDC"),node("span","",period.range+" · "+status));
    root.append(meta);
  }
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
      cell.append(node("small","",key[0].toUpperCase()+key.slice(1)),node("strong","",values[key]??"—"));
      list.append(cell);
    }
    root.append(list);
  }
}

// Keep interactive elements and the user's focus stable across feed updates.
export function renderCard(root,manifest,manage,settings) {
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
  if(actions.childElementCount) bar.append(actions);
  root.replaceChildren(bar);
  const markets=[],clocks=[];
  for (const [index,b] of manifest.blocks.entries()) {
    if (b.type==="text") root.append(node("p","",b.text));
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
      const el=node("div","widget-market");
      root.append(el);
      const previous=manifest.blocks[index-1];
      const continued=b.type==="stats" && previous?.type==="quote" && previous.symbol===b.symbol;
      let priorBars,stamp;
      markets.push(get=>{
        const series=get(b.symbol),last=series.bars.at(-1);
        // Older corrections replace the series. Only the open candle mutates in place.
        const next=[series.status,last?.time,last?.open,last?.high,last?.low,last?.close,last?.volume].join("/");
        if (series.bars===priorBars && next===stamp) return;
        drawMarket(el,b,series,continued);
        priorBars=series.bars;
        stamp=next;
      });
    }
  }
  return {markets,clocks};
}
