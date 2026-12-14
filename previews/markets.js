import {createModal,tickerImage} from "../frontend/ui.js";
import {createTrend} from "../frontend/charts.js";
import {tokens,interval} from "./candles.js";
import {compact,price,sign,percent,summary,savedChoice,periodPicker,createPlot,pairCharts} from "./chart-view.js";
import {createTrades,transactionLink} from "./trades.js";
import {marketFeed} from "./market-feed.js";
import {installWidgets} from "./widgets.js";
import {seriesViews} from "./series.js";
import {installConnectionSettings} from "./connection-ui.js";
import {roomQuery} from "./chat-window.js";

const $=selector=>document.querySelector(selector);
const tokenKey="afterbell-chart-token";
function row(token) {
  const b=document.createElement("button");
  b.className="market-row";
  b.innerHTML='<span class="name"><span class="coin">'+tickerImage(token.sym)+'</span><span><b>'+token.sym+
    '</b><small></small></span></span><span></span><span></span><span class="volume"></span>'+
    '<span aria-hidden="true" class="mini"></span>';
  $("#rows").append(b);
  return {button:b,trend:createTrend(b.querySelector(".mini"))};
}
function drawRow(row,s,status) {
  const {button:b,trend}=row;
  const {token,bars}=s,{last,change,volume}=summary(s);
  b.querySelector("small").textContent=["Cached","Delayed"].includes(status)?status:token.name;
  b.children[1].textContent=price(last,token);
  b.children[2].textContent=percent(change);
  b.children[2].className=sign(change);
  b.children[3].textContent=volume;
  if (row.bars!==bars || row.last!==last || row.first!==bars[0]?.time) {
    trend.set(bars.map(bar=>({time:bar.time,value:bar.close})),(change??0)>=0);
    row.bars=bars;
    row.last=last;
    row.first=bars[0]?.time;
  }
}

export function installMarkets(mobile) {
  let choice=savedChoice(),token=tokens[0],period=choice.period,hover;
  try {
    const sym=localStorage.getItem(tokenKey);
    token=tokens.find(t=>t.sym===sym)??token;
  } catch { /* Browser storage is optional for charts. */ }
  const feed=marketFeed(render);
  const plot=createPlot($("#chart"),$("#chart-reading"),time=>{hover=time;stats();});
  const showChart=()=>document.dispatchEvent(new Event("afterbell:chart"));
  const trades=createTrades((time,price)=>{showChart();plot.inspectTrade(time,price);});
  const rows=tokens.map(row);
  const settings=installConnectionSettings(feed.configure);
  const charts=pairCharts(feed,settings);
  const series=seriesViews();
  const widgets=installWidgets(symbol=>{
    const s=symbol==="active" ? feed.get(token,period) : feed.get(tokens.find(t=>t.sym===symbol));
    return {...s,...summary(s),status:feed.status(s)};
  },settings,series);
  const info=createModal($("#data-dialog"));
  periodPicker($("#range"),choice,next=>{
    choice=next;
    period=choice.period;
    select(token);
  });
  $("#market-status").onclick=()=>info.present();
  $("#data-settings").onclick=()=>{info.close();settings();};
  $("#retry-feed").onclick=()=>{feed.retry();info.close();};
  function stats() {
    const {bars}=feed.get(token,period);
    const bar=bars.find(b=>b.time===hover);
    const selected=bar?[bar]:bars;
    const metrics=selected.length?[price(selected[0].open,token),
      price(Math.max(...selected.map(b=>b.high)),token),price(Math.min(...selected.map(b=>b.low)),token),
      compact.format(selected.reduce((sum,b)=>sum+b.volume,0))]:[];
    $("#open-label").textContent=bar?"Close":"Open";
    if (bar) metrics[0]=price(bar.close,token);
    $("#stats").querySelectorAll("strong").forEach((e,i)=>e.textContent=metrics[i]??"—");
  }
  function render() {
    const s=feed.get(token,period);
    const status=feed.status(s);
    const {change,last}=summary(s);
    $("#price").textContent=price(last,token);
    $("#move").textContent=percent(change)+" · "+period.range;
    $("#move").className=sign(change);
    $("#market-status").dataset.state=status;
    $("#market-status").textContent=choice.id.startsWith("bars-")?status:status+" · "+interval(period);
    $("#data-range").textContent=period.range+" range · "+s.bars.length+" of "+period.count+" candles · "+interval(period)+" each";
    $("#chart-empty").hidden=Boolean(s.bars.length);
    $("#chart-empty").textContent=status==="Loading"?"Loading candles…":status==="Offline"?"No saved candles":"No price data";
    $("#data-time").textContent=s.updated?"Last update "+new Date(s.updated*1000).toLocaleString("en-US"):"Waiting for data";
    if (status==="Delayed") {
      const start=new Date(s.bars.at(-1).time*1000).toISOString().slice(0,16).replace("T"," ");
      $("#data-time").textContent="Last candle · "+start+" UTC";
    }
    const tx=s.latest;
    $("#data-swap").hidden=!tx;
    if (tx) {
      const swap=tx.swaps.at(-1);
      const time=new Date(tx.time*1000).toISOString().slice(tx.source==="cache"?0:11,19).replace("T"," ");
      $("#swap-time").textContent="Last swap · "+time+" UTC · Slot "+tx.slot;
      $("#swap-price").textContent=price(swap.price,token)+" USDC × "+compact.format(swap.amount)+" "+token.sym;
      $("#swap-link").href=transactionLink(tx.signature);
    }
    $("#data-rpc").textContent="Solana RPC · "+(tx?.host||feed.provider);
    $("#data-storage").textContent=feed.storage;
    $("#data-status").textContent=({
      Live:"Receiving confirmed swaps from Solana. The open candle is provisional.",
      Recent:"Recent confirmed swap from a Solana RPC lookup. The current candle may be incomplete.",
      Snapshot:"Showing the latest pool snapshot while waiting for a new swap.",
      Delayed:"No recent candle for this pool. Showing the last available close.",
      Partial:"Only part of this range is available. Retrying pool history automatically.",
      Cached:"Showing saved prices. The chart may be out of date.",
      Loading:"Requesting pool history and connecting to Solana.",
      Offline:"Reconnect to load this period.",
      Unavailable:"Pool history is unavailable. Retrying automatically."
    })[status];
    plot.draw(s);
    trades.update(s,feed.trades(token));
    stats();
    rows.forEach((b,i)=>{
      const series=feed.get(tokens[i]);
      drawRow(b,series,feed.status(series));
    });
    charts.refresh();
    widgets.refresh();
  }
  function markSelected() {
    for(const root of [$("#rows"),roomQuery("#feed")]) {
      root.querySelectorAll("[data-token]").forEach(b=>
        b.setAttribute("aria-pressed",tokens[Number(b.dataset.token)]===token));
    }
  }
  function select(next) {
    if (token!==next) {
      try {localStorage.setItem(tokenKey,next.sym);} catch { /* Keep the in-memory selection. */ }
    }
    token=next;
    hover=undefined;
    $("h1").textContent=token.name;
    $("#pair").textContent=token.sym+" / USDC";
    $("#coin").innerHTML=tickerImage(token.sym);
    $("#pool-link").href="https://www.geckoterminal.com/solana/pools/"+token.pool;
    $("#data-title").textContent=token.sym+" / USDC · Orca";
    markSelected();
    feed.select(token,period);
    render();
  }
  function ticker(b,index) {
    b.dataset.token=index;
    b.setAttribute("aria-pressed",tokens[index]===token);
    b.onclick=()=>{
      widgets.showMarkets();
      showChart();
      select(tokens[index]);
      if(mobile.matches) {
        if(location.hash!=="#markets")location.hash="markets";
        $("main").scrollTop=0;
      }
    };
  }
  rows.forEach(({button},index)=>ticker(button,index));
  select(token);
  return {ticker,widgets,trades,settings,charts,series};
}
