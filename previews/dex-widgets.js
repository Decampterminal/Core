import {createSelect} from "../frontend/ui.js";
import {areaSource} from "./area-tree.js";
import {gmgn,jupiter,raydium,dexAreas,coins,sol,usdc,chains,periods,validCA,chartSource,swapLink,quote,poolCandles} from "./dex-data.js";
import {createSeriesPlot} from "./series-plot.js";
import {tool} from "./series-library.js";
import {widgetLogo} from "./widget-logo.js";
import {short} from "../chat-core/identity.js";

const key=id=>"decapm-dex-v1-"+id;
function read(id) {
  try {return JSON.parse(localStorage.getItem(key(id)))??{};} catch {return {};}
}
function save(id,state) {
  try {localStorage.setItem(key(id),JSON.stringify(state));} catch { /* This window only. */ }
}
function picker(root,label,options,value) {
  const button=root.querySelector('[aria-label="'+label+'"]');
  button.id=root.id+"-"+label.replaceAll(" ","-").toLowerCase();
  const control=createSelect(button,options,value);
  return {button,set:control.setValue};
}

function chart(root,id,initial,open) {
  const saved=read(id);
  let chain="sol",address=coins[2].mint,period=periods.has(saved.period)?saved.period:"15m";
  if(validCA(saved.chain,saved.address)) ({chain,address}=saved);
  if(initial) ({chain,address}=initial);
  const find=selector=>root.querySelector(selector);
  root.classList.add("dex-panel","dex-chart");
  root.innerHTML='<div class="bar"><h3>GMGN chart</h3><a target="_blank" rel="noopener noreferrer">GMGN ↗</a></div>'+
    '<form class="action-row" novalidate><button type="button" aria-label="Network"></button>'+
    '<input aria-label="Token address" placeholder="Token address" spellcheck="false" autocomplete="off" maxlength="96">'+
    '<button class="primary" type="submit">Load</button></form>'+
    '<div class="action-row dex-options"><button type="button" aria-label="Chart interval"></button>'+
    '<button type="button" class="dex-source">Pool chart</button></div>'+
    '<small class="dex-status" role="status"></small><div class="series-body"></div>'+
    '<div class="action-row dex-links"><button type="button">Jupiter</button><button type="button">Raydium</button></div>';
  const network=picker(root,"Network",[...chains],chain),range=picker(root,"Chart interval",[...periods.keys()].map(p=>[p,p]),period);
  find("h3").prepend(widgetLogo(gmgn));
  find(".dex-links button:first-child").prepend(widgetLogo(jupiter));
  find(".dex-links button:last-child").prepend(widgetLogo(raydium));
  const source=find(".dex-source"),input=find("input"),body=find(".series-body"),status=find(".dex-status");
  const lifetime=new AbortController();
  let pool=false,plot,controller,frame,timer;
  function stop() {
    clearTimeout(timer);
    controller?.abort();
    plot?.dispose();
    plot=frame=null;
    body.replaceChildren();
  }
  function fallback() {
    pool=true;
    load("GMGN unavailable · ");
  }
  async function load(note="") {
    stop();
    source.textContent=pool?"Try GMGN":"Pool chart";
    const name=chains.get(chain)+" · "+short(address);
    find(".bar a").href="https://gmgn.ai/"+chain+"/token/"+address;
    find(".dex-links").hidden=chain!=="sol";
    if(!navigator.onLine) {status.textContent="Offline · "+name;return;}
    if(!pool) {
      frame=document.createElement("iframe");
      frame.title="GMGN · "+name;
      frame.referrerPolicy="no-referrer";
      frame.setAttribute("sandbox","allow-scripts allow-same-origin");
      frame.allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'";
      frame.src=chartSource(chain,address,period);
      status.textContent="Loading GMGN · "+name;
      frame.onload=e=>{
        if(e.target!==frame) return;
        clearTimeout(timer);
        status.textContent="GMGN · "+name;
      };
      timer=setTimeout(fallback,20000);
      body.append(frame);
      return;
    }
    const signal=(controller=new AbortController()).signal;
    status.textContent=note+"Loading GeckoTerminal…";
    try {
      const rows=await poolCandles(chain,address,period,AbortSignal.any([signal,AbortSignal.timeout(15000)]));
      if(signal.aborted) return;
      const canvas=document.createElement("div"),reading=document.createElement("output");
      canvas.className="series-plot";
      canvas.setAttribute("role","img");
      reading.className="series-read";
      body.append(canvas,reading);
      const precision=Math.min(12,Math.max(2,4-Math.floor(Math.log10(rows.at(-1).close))));
      plot=createSeriesPlot(canvas,{kind:"candles",symbol:name+" / USD",sym:"USD",precision},period,{volume:true},reading);
      plot.draw(rows);
      status.textContent=note+"GeckoTerminal · "+name+" · USD · "+new Date(rows.at(-1).time*1000).toISOString().slice(0,16).replace("T"," ")+" UTC";
      const credit=document.createElement("a");
      credit.href="https://www.tradingview.com/";
      credit.rel="noopener noreferrer";
      credit.target="_blank";
      credit.className="dex-attribution";
      credit.textContent="TradingView";
      body.append(credit);
    } catch {
      if(!signal.aborted) status.textContent=note+"Pool data unavailable · "+name+". Retry or open GMGN.";
    }
  }
  function pending() {
    const edited=input.value.trim()!==address || network.button.value!==chain;
    for(const button of root.querySelectorAll(".dex-links button")) button.disabled=edited;
    input.removeAttribute("aria-invalid");
    if(edited) status.textContent="Load the new address to update the chart and swaps.";
    else status.textContent=(pool?"GeckoTerminal":"GMGN")+" · "+chains.get(chain)+" · "+short(address);
  }
  input.oninput=network.button.onchange=pending;
  function select(token) {
    chain=token.chain;
    address=token.address;
    network.set(chain);
    input.value=address;
    pending();
    save(id,{chain,address,period});
    pool=false;
    load();
  }
  input.value=address;
  find("form").onsubmit=e=>{
    e.preventDefault();
    const next=network.button.value,value=input.value.trim();
    if(!validCA(next,value)) {
      input.setAttribute("aria-invalid","true");
      status.textContent="Enter a valid "+chains.get(next)+" address. Current chart unchanged.";
      return;
    }
    select({chain:next,address:value});
  };
  range.button.onchange=()=>{period=range.button.value;save(id,{chain,address,period});load();};
  source.onclick=()=>{pool=!pool;load();};
  find(".dex-options").append(tool("Reload token chart","reload",()=>load()));
  find(".dex-links button:first-child").onclick=()=>open(jupiter,{chain,address});
  find(".dex-links button:last-child").onclick=()=>open(raydium,{chain,address});
  for(const event of ["online","offline"]) window.addEventListener(event,()=>load(),{signal:lifetime.signal});
  const unsubscribe=window.afterbellChartFailure?.(url=>{if(frame?.src===url && navigator.onLine) fallback();});
  if(initial) save(id,{chain,address,period});
  load();
  return {select,dispose(){lifetime.abort();unsubscribe?.();stop();}};
}

function swap(root,id,initial,open) {
  const provider=areaSource(id),saved=read(id);
  const name=provider===jupiter?"Jupiter":"Raydium";
  const find=selector=>root.querySelector(selector);
  root.classList.add("dex-panel","dex-swap");
  root.innerHTML='<div class="bar"><h3></h3><small>Solana</small></div>'+
    '<form class="swap-form" novalidate>'+
    '<div class="swap-box"><small>You pay</small><div class="action-row">'+
    '<input inputmode="decimal" aria-label="Amount" placeholder="0.00" maxlength="40" autocomplete="off" value="1">'+
    '<button type="button" aria-label="Pay token"></button></div></div>'+
    '<button type="button" aria-label="Reverse pair" class="swap-flip">⇅</button>'+
    '<div class="swap-box"><small>Estimated output</small><div class="action-row">'+
    '<output>—</output><button type="button" aria-label="Receive token"></button></div></div>'+
    '<label class="swap-address" hidden>Custom mint<input spellcheck="false" autocomplete="off" maxlength="96" placeholder="Solana mint address"></label>'+
    '<div class="action-row dex-links"><button type="submit" class="primary">Get quote</button>'+
    '<a target="_blank" rel="noopener noreferrer"></a></div></form>'+
    '<small class="dex-status" role="status"></small><button class="swap-chart" type="button"></button>';
  find("h3").append(widgetLogo(provider),dexAreas.get(provider));
  const amount=find('[aria-label="Amount"]'),custom=find(".swap-address input"),link=find("a");
  const result=find("output"),submit=find('[type="submit"]'),status=find(".dex-status"),chartButton=find(".swap-chart");
  const options=[...coins.map(({sym,mint})=>[mint,sym]),["custom","Custom"]];
  const pay=picker(root,"Pay token",options,sol),receive=picker(root,"Receive token",options,usdc);
  const mint=control=>control.button.value==="custom"?custom.value.trim():control.button.value;
  const symbol=m=>coins.find(item=>item.mint===m)?.sym??short(m);
  link.textContent=name+" ↗";
  let controller,timer;
  function cancel() {
    controller?.abort();
    clearTimeout(timer);
    result.textContent="—";
    submit.disabled=false;
  }
  function update() {
    cancel();
    const from=mint(pay),to=mint(receive),url=swapLink(provider,from,to);
    const unknown=pay.button.value==="custom" || receive.button.value==="custom";
    find(".swap-address").hidden=!unknown;
    chartButton.hidden=link.hidden=!url;
    link.removeAttribute("href");
    submit.disabled=!url;
    if(!url) {
      status.textContent=from===to?"Choose two different tokens.":"Enter a valid Solana mint address.";
      return;
    }
    link.href=url;
    const token=to===sol?from:to;
    chartButton.replaceChildren(widgetLogo(gmgn),"GMGN · "+symbol(token)+" ↗");
    chartButton.onclick=()=>open(gmgn,{chain:"sol",address:token});
    status.textContent=unknown?"Verify this mint. Jupiter supplies token decimals.":"Review the final swap in "+name+".";
    save(id,{from,to});
  }
  function pair(from,to) {
    const set=(control,m)=>{
      if(coins.some(c=>c.mint===m)) control.set(m);
      else {control.set("custom");custom.value=m;}
    };
    set(pay,from);set(receive,to);
    update();
  }
  function select({address}) {pair(sol,address===sol?usdc:address);}
  for(const [current,other] of [[pay,receive],[receive,pay]]) current.button.onchange=()=>{
    if(current.button.value===other.button.value) other.set(current.button.value===sol?usdc:sol);
    update();
  };
  find(".swap-flip").onclick=()=>pair(mint(receive),mint(pay));
  amount.oninput=custom.oninput=update;
  find("form").onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled) return;
    cancel();
    const signal=(controller=new AbortController()).signal;
    submit.disabled=true;
    status.textContent="Checking "+name+"…";
    try {
      const units=await quote(provider,mint(pay),mint(receive),amount.value.trim(),AbortSignal.any([signal,AbortSignal.timeout(12000)]));
      if(signal.aborted) return;
      result.textContent=units;
      status.textContent="Estimate expires in 30s. Review the pair and enter the amount on "+name+".";
      timer=setTimeout(()=>{result.textContent="—";status.textContent="Quote expired. Get a new quote.";},30000);
    } catch(error) {
      if(signal.aborted) return;
      status.textContent=/^(Enter a positive|Use up to|Amount out|Unknown mint|Rate limited)/.test(error.message)?
        error.message:"No quote available. Check the pair or try again.";
    } finally {if(!signal.aborted) submit.disabled=false;}
  };
  if(initial) select(initial);
  else if(swapLink(provider,saved.from,saved.to) && coins.some(c=>c.mint===saved.from || c.mint===saved.to)) pair(saved.from,saved.to);
  else update();
  return {select,dispose:cancel};
}

export function dexWidgets(open) {
  const active=new Map();
  let pending;
  return {
    target(id,token) {
      if(active.has(id)) active.get(id).select(token);
      else pending={id,token};
    },
    dock(panels) {
      for(const [id,view] of active) if(!panels.has(id)) {view.dispose();active.delete(id);}
      for(const [id,root] of panels) if(!active.has(id)) {
        const mount=areaSource(id)===gmgn?chart:swap;
        active.set(id,mount(root,id,pending?.id===id?pending.token:null,open));
      }
      pending=null;
    }
  };
}
