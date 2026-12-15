import {createModal} from "../frontend/ui.js";
import {tokenAvatar} from "./token-avatar.js";
import {widgetLogo} from "./widget-logo.js";
import {parseCandles} from "./candles.js";
import {createSeriesPlot} from "./series-plot.js";
import {icon} from "./series-library.js";
import {ed25519} from "@noble/curves/ed25519.js";
import {sha256} from "@noble/hashes/sha2.js";
import bs58 from "bs58";

// Pump's original launch pool is the bonding curve PDA for this mint.
// Deriving it locally also supports launch rows saved before charts existed.
function launchPool(mint) {
  const address=bs58.decode(mint);
  if(address.length!==32) throw Error("Invalid mint");
  const text=new TextEncoder();
  const program=bs58.decode("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
  const seeds=[...text.encode("bonding-curve"),...address];
  const end=[...program,...text.encode("ProgramDerivedAddress")];
  for(let bump=255;bump>=0;bump--) {
    const hash=sha256(Uint8Array.from([...seeds,bump,...end]));
    if(!ed25519.utils.isValidPublicKey(hash,true)) return bs58.encode(hash);
  }
  throw Error("Missing launch pool");
}

const period={seconds:60,count:120};
async function candles({pool,mint,signal}) {
  const url="https://api.geckoterminal.com/api/v2/networks/solana/pools/"+pool+
    "/ohlcv/minute?aggregate=1&limit="+period.count+"&currency=usd&token=base";
  const response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(response.status===404) return [];
  if(response.status===429) throw Error("Rate limited");
  if(!response.ok) throw Error("Chart unavailable");
  const json=await response.json(),rows=json.data?.attributes?.ohlcv_list;
  if(json.meta?.base?.address!==mint || !Array.isArray(rows) || rows.length>period.count ||
     !rows.every(Array.isArray)) throw Error("Invalid launch data");
  return parseCandles(rows,period,Date.now()/1000);
}

export function pumpChart() {
  const panel=document.getElementById("pump-chart");
  const find=selector=>panel.querySelector(selector);
  const canvas=find(".series-plot"),reading=find(".series-read"),message=find(".launch-message");
  const refresh=find(".series-action"),status=find(".launch-address small");
  let current;
  const modal=createModal(panel,{onClose(){
    current.controller.abort();
    clearInterval(current.timer);
    current.plot?.dispose();
    current=null;
  }});

  async function copy({mint,signal}) {
    status.textContent="Copying mint address…";
    try {
      await navigator.clipboard.writeText(mint);
      if(!signal.aborted) status.textContent="Mint address copied";
    } catch {
      if(!signal.aborted) status.textContent="Copy failed · Select the mint address below";
    }
  }

  async function update(view) {
    if(view.busy || document.hidden || view.signal.aborted) return;
    view.busy=refresh.disabled=true;
    message.textContent=view.plot?"":"Loading 1m candles…";
    try {
      const bars=await candles(view);
      if(view.signal.aborted) return;
      if(!bars.length) {
        message.textContent=view.plot?"No new candles":"Waiting for the first candle…";
        return;
      }
      const last=bars.at(-1);
      if(!view.plot) {
        const precision=Math.min(12,Math.max(2,4-Math.floor(Math.log10(last.close))));
        canvas.hidden=false;
        view.plot=createSeriesPlot(canvas,{kind:"candles",symbol:view.symbol+" / USD",sym:"USD",precision},
          "1m",{volume:true,maxBarSpacing:28},reading);
      }
      view.plot.draw(bars);
      find(".series-legend").textContent=bars.length===1?"1 candle · Waiting for more trades":"";
      message.textContent="";
      find(".launch-last").textContent="Last candle · "+new Date(last.time*1000).toISOString().slice(0,16).replace("T"," ")+" UTC";
    } catch(error) {
      if(view.signal.aborted) return;
      message.textContent=error.message==="Rate limited"?"Rate limited · Try again shortly":
        view.plot?"Refresh failed · Showing previous candles":"Chart unavailable · Retry or open "+view.source;
    } finally {
      if(!view.signal.aborted) view.busy=refresh.disabled=false;
    }
  }

  refresh.innerHTML=icon("reload");
  refresh.onclick=()=>update(current);
  find(".launch-actions button").onclick=()=>copy(current);
  find(".launch-gmgn").prepend(widgetLogo("widget:gmgn:chart"));
  find(".launch-gmgn").onclick=()=>{
    const address=current.mint;
    modal.close();
    document.dispatchEvent(new CustomEvent("afterbell:gmgn",{detail:{chain:"sol",address}}));
  };
  return (item,href,source="Pump.fun")=>{
    const {mint,symbol,name,pool}=item;
    const controller=new AbortController();
    const view=current={mint,symbol,source,controller,signal:controller.signal,pool:pool??launchPool(mint)};
    find("h2").textContent=name?symbol+" · "+name:symbol;
    tokenAvatar(find(".bar>div"),item);
    find(".bar small").textContent=(pool?"Solana pool":"Pump.fun launch pool")+" · 1m · USD";
    find(".launch-address div").textContent=mint;
    find(".launch-actions a").href=href;
    find(".launch-actions a").textContent=source+" ↗";
    find(".launch-pool").hidden=source==="GeckoTerminal";
    find(".launch-pool").href="https://www.geckoterminal.com/solana/pools/"+view.pool;
    find(".launch-last").textContent="";
    find(".series-legend").textContent="";
    canvas.hidden=true;
    modal.present();
    copy(view);
    update(view);
    view.timer=setInterval(()=>update(view),60000);
  };
}
