import {pumpFeed} from "./pump-feed.js";
import {icon} from "./series-library.js";
import {transactionLink} from "./trades.js";
import {tokenAvatar} from "./token-avatar.js";
import {widgetLogo} from "./widget-logo.js";

// The second colon is outside the grammar for user-installed manifest IDs.
export const pumpArea="widget:pumpfun:launches";
export const pumpTitle="Pump.fun launches";
const localTime=new Intl.DateTimeFormat("en-GB",{timeStyle:"medium",hourCycle:"h23"});
const localDay=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric"});
const sol=new Intl.NumberFormat("en-US",{maximumFractionDigits:4});
const cap=new Intl.NumberFormat("en-US",{maximumFractionDigits:2});
const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:2});
function amount(n,format) {
  if(n===null) return "—";
  if(n>0 && n<.0001) return "<0.0001";
  return (n>=10000?compact:n<.01?sol:format).format(n);
}

function launchRow(item,notify,openChart) {
  const {mint,signature,symbol,name,seen,solAmount,marketCapSol}=item;
  const row=document.createElement("div");
  row.className="launch-grid launch-row";
  row.setAttribute("role","listitem");
  row.innerHTML='<button type="button" class="launch-token" aria-haspopup="dialog"><b></b><small></small></button>'+
    '<button type="button" class="launch-copy"><span></span><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H3v13h2"/></svg></button>'+
    '<span class="launch-buy"></span><span class="launch-cap"></span>'+
    '<a class="launch-tx" target="_blank" rel="noopener noreferrer"><time></time><small></small></a>'+
    '<a class="launch-site" target="_blank" rel="noopener noreferrer">'+icon("arrow")+'</a>';
  const [token,copy,buy,value,tx,site]=row.children;
  site.href="https://pump.fun/coin/"+mint;
  site.dataset.tip="Open "+symbol+" on Pump.fun";
  site.setAttribute("aria-label",site.dataset.tip);
  token.dataset.tip="Open chart and copy mint · "+name;
  token.setAttribute("aria-label",symbol+" · "+token.dataset.tip);
  token.onclick=()=>openChart(item,site.href);
  token.firstChild.textContent=symbol;
  token.lastChild.textContent=name;
  tokenAvatar(token,item);
  copy.dataset.tip="Copy mint · "+mint;
  copy.setAttribute("aria-label",copy.dataset.tip);
  copy.firstChild.textContent=mint.slice(0,4)+"…"+mint.slice(-4);
  copy.onclick=async()=>{
    try {await navigator.clipboard.writeText(mint);notify("Mint address copied");}
    catch {notify("Could not copy. Mint address · "+mint);}
  };
  buy.textContent=amount(solAmount,sol);
  value.textContent=amount(marketCapSol,cap);
  tx.href=transactionLink(signature);
  tx.dataset.tip="View creation transaction on Solana Explorer";
  tx.setAttribute("aria-label",tx.dataset.tip+" · "+symbol+" · "+localTime.format(seen));
  tx.firstChild.dateTime=new Date(seen).toISOString();
  tx.firstChild.textContent=localTime.format(seen);
  tx.lastChild.textContent=localDay.format(seen);
  return row;
}

function launchView(root,notify,openChart) {
  root.classList.add("pump-launches");
  root.innerHTML='<div class="bar"><div class="launch-title"><h3></h3>'+
    '<small role="status"><span>PumpPortal · </span><span class="launch-state"></span></small></div>'+
    '<div class="widget-controls action-row"><button type="button" class="series-action"><svg class="series-icon" aria-hidden="true" viewBox="0 0 24 24"></svg></button></div></div>'+
    '<div class="launch-scroll"><div class="launch-grid launch-columns">'+
    '<span data-tip="Open chart and copy mint">Chart<span> + copy</span></span><span>Mint</span><span class="launch-buy" data-tip="Initial buy in SOL">Buy (SOL)</span>'+
    '<span class="launch-cap" data-tip="Market cap at launch in SOL">Cap (SOL)</span><span class="launch-tx" data-tip="Time received on this device">Seen ↗</span><span>Site</span></div>'+
    '<div role="list" aria-label="New Pump.fun tokens"></div><p class="launch-empty"></p></div>';
  const title=root.querySelector("h3"),suffix=document.createElement("span");
  const split=pumpTitle.indexOf(" ");
  suffix.textContent=pumpTitle.slice(split);
  title.append(widgetLogo(pumpArea)," ",pumpTitle.slice(0,split),suffix);
  title.dataset.tip=pumpTitle;
  const state=root.querySelector(".launch-state"),button=root.querySelector("button");
  const scroll=root.querySelector(".launch-scroll"),list=root.querySelector('[role="list"]');
  const empty=root.querySelector(".launch-empty");
  let paused=false,status,rows,rendered;
  function draw() {
    const label=paused?"Paused":status;
    if(state.textContent!==label) state.textContent=label;
    if(!list.childElementCount) empty.textContent=label==="Live"?"Waiting for the next launch…":
      label==="Offline"?"Offline · No saved launches":label==="Paused"?"List paused":label+"…";
    if(paused || rows===rendered) return;
    // Insert at the head without replacing a focused link or losing the
    // reading position farther down the list.
    const follow=scroll.scrollTop<=1;
    const anchor=follow?null:[...list.children].find(el=>el.offsetTop>=scroll.scrollTop);
    const start=anchor?.offsetTop;
    const keep=new Set(rows);
    for(const row of rendered??[]) if(!keep.has(row)) list.lastElementChild.remove();
    const count=rows.length-list.childElementCount;
    list.prepend(...rows.slice(0,count).map(item=>launchRow(item,notify,openChart)));
    if(follow) scroll.scrollTop=0;
    else if(anchor?.isConnected) scroll.scrollTop+=anchor.offsetTop-start;
    empty.hidden=!!rows.length;
    rendered=rows;
  }
  function control() {
    button.dataset.tip=paused?"Resume launch list":"Pause launch list";
    button.setAttribute("aria-label",button.dataset.tip);
    button.firstChild.innerHTML=paused?'<path d="M7 4v16l12-8Z"/>':'<path d="M8 5v14M16 5v14"/>';
  }
  button.onclick=()=>{paused=!paused;control();draw();};
  control();
  return (next,items)=>{status=next;rows=items;draw();};
}

export function pumpLaunches(notify,openChart) {
  const views=new Map();
  const enable=pumpFeed((status,rows)=>{
    for(const [host,draw] of views) if(!host.hidden) draw(status,rows);
  });
  return hosts=>{
    for(const host of views.keys()) if(!hosts.has(host)) views.delete(host);
    for(const host of hosts) if(!views.has(host)) views.set(host,launchView(host,notify,openChart));
    enable([...hosts].some(host=>!host.hidden));
  };
}
