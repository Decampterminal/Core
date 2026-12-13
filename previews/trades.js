import {bucket} from "./candles.js";

const $=id=>document.getElementById(id);
const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:2});
const short=new Intl.NumberFormat("en-US",{notation:"compact",maximumSignificantDigits:5});
const decimal=new Intl.NumberFormat("en-US",{maximumFractionDigits:6});
const quantity=value=>value>=1000?compact.format(value):decimal.format(value);
export const transactionLink=signature=>"https://explorer.solana.com/tx/"+encodeURIComponent(signature);

function tradeRow(trade,token,inspect) {
  const {signature,slot,event,time,side,amount,volume}=trade;
  const row=document.createElement("div");
  row.className="trade-row";
  row.setAttribute("role","listitem");
  row.innerHTML=`<button type="button" class="trade-fields" aria-controls="chart">
    <span></span><span></span><span></span><span class="trade-total"></span><time></time>
    </button><a target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg></a>`;
  const [button,link]=row.children;
  const [direction,price,size,total,clock]=button.children;
  const buy=side==="buy";
  direction.textContent=side?(buy?"Buy":"Sell"):"—";
  price.textContent=trade.price.toFixed(token.precision);
  const prefix=side?(buy?"+":"−"):"";
  const full=document.createElement("span"),narrow=document.createElement("span");
  full.className="trade-full";
  narrow.className="trade-short";
  full.textContent=prefix+quantity(amount);
  narrow.textContent=prefix+(amount<1?decimal:short).format(amount);
  size.append(full,narrow);
  if (side) size.className=buy?"gain":"loss";
  total.textContent=quantity(volume);
  clock.dateTime=new Date(time*1000).toISOString();
  const date=clock.dateTime.slice(0,10);
  clock.textContent=clock.dateTime.slice(11,19);
  const day=document.createElement("small");
  day.textContent=date.slice(5);
  clock.append(day);
  const stamp=date+" "+clock.firstChild.textContent+" UTC";
  const details=(side?direction.textContent:"Swap")+" "+decimal.format(amount)+" "+token.sym+
    " at "+price.textContent+" USDC · Total "+decimal.format(volume)+" USDC · "+stamp+" · Slot "+slot;
  link.href=transactionLink(signature);
  link.setAttribute("aria-label","Open Solana Explorer · "+stamp+" · Slot "+slot+" · Swap "+(event+1));
  link.title="View transaction on Solana Explorer";
  button.onclick=()=>inspect(time,trade.price);
  return {row,update(today,available) {
    day.hidden=date===today;
    button.disabled=!available;
    button.title=details+(available?" · Show candle":" · Outside chart history");
    button.setAttribute("aria-label",button.title);
  }};
}

// Reuse each event's node. Inserting a new trade must not replace the link
// under keyboard focus or drag someone reading older rows back to the top.
export function createTrades(inspect) {
  const toggle=$("trades-toggle"),panel=$("trade-panel"),list=$("trade-list");
  const rows=new Map();
  let previous,series,trades;
  function draw() {
    const {token,period,bars}=series;
    const today=new Date().toISOString().slice(0,10);
    const following=list.scrollTop<=1 || token!==previous;
    const anchor=following?null:[...list.children].find(row=>row.offsetTop>=list.offsetTop+list.scrollTop);
    const offset=anchor?.offsetTop;
    const times=new Set(bars.map(b=>b.time));
    const keep=new Set(trades);
    for (const [trade,entry] of rows) if (!keep.has(trade)) {
      entry.row.remove();
      rows.delete(trade);
    }
    for (const [i,trade] of trades.entries()) {
      if (!rows.has(trade)) rows.set(trade,tradeRow(trade,token,inspect));
      const entry=rows.get(trade);
      entry.update(today,times.has(bucket(trade.time,period.seconds)));
      if (list.children[i]!==entry.row) list.insertBefore(entry.row,list.children[i]??null);
    }
    if (following) list.scrollTop=0;
    else if (anchor?.isConnected) list.scrollTop+=anchor.offsetTop-offset;
    previous=token;
    $("trade-size").textContent=token.sym;
    $("trade-empty").hidden=trades.length>0;
    $("trade-empty").textContent=navigator.onLine?"Waiting for confirmed "+token.sym+" swaps…":"No saved "+token.sym+" trades";
    panel.setAttribute("aria-label",token.sym+" / USDC · Recent Orca trades");
  }
  toggle.onclick=()=>{
    const show=panel.hidden;
    panel.hidden=!show;
    $("market").classList.toggle("show-trades",show);
    $("market-heading").textContent=show?"Trades":"Markets";
    $("market-labels").hidden=$("rows").hidden=show;
    const label=show?"Markets":"Trades";
    toggle.querySelector("span").textContent=label;
    toggle.setAttribute("aria-label",label);
    toggle.setAttribute("aria-expanded",String(show));
    toggle.dataset.tip=show?"Markets":"Recent trades";
    if (show) {list.scrollTop=0;draw();}
  };
  function update(current,events) {
    series=current;
    trades=events;
    if (!panel.hidden) draw();
  }
  function dock(host) {
    if(Boolean(host)===toggle.hidden) return;
    if(host && !panel.hidden) toggle.click();
    toggle.hidden=Boolean(host);
    panel.hidden=!host;
    if(host) {
      host.append(panel);
      if(series) draw();
    } else $("rows").after(panel);
  }
  return {update,dock};
}
