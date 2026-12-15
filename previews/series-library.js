import {createModal,createSelect} from "../frontend/ui.js";
import {groups,findCharts,chartURL,libraryChart,widgetMarket} from "./chart-catalog.js";
import {areaSource,isEmptyArea} from "./area-tree.js";

const symbols={
  search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  minus:'<path d="M5 12h14"/>',
  arrow:'<path d="M6 18 18 6M6 6h12v12"/>',
  more:'<path d="m6 9 6 6 6-6"/>',
  tune:'<path d="M3 7h6m4 0h8M3 17h10m4 0h4"/><circle cx="11" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  stars:'<path d="m12 3 2.75 5.7L21 9.6l-4.5 4.35 1.1 6.2L12 17.2l-5.6 2.95 1.1-6.2L3 9.6l6.25-.9Z"/>',
  reload:'<path d="M5 8a8 8 0 1 1-1 7M5 3v5h5"/>',
  share:'<path d="M15 10h4v10H5V10h4m-1-3 4-4 4 4m-4-4v12"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  position:'<path d="M4 19v-4m5 4v-7m6 7V9m5 10V5M3 10l6-5 3 2 6-5"/>',
  bitcoin:'<path d="M4 6h10a3 3 0 0 1 0 6H8h7a3 3 0 0 1 0 6H4M8 6v12M9 3v3m4-3v3M9 18v3m4-3v3" transform="rotate(12 12 12)"/>',
  ethereum:'<path d="m12 2 6 9-6 3-6-3 6-9Zm-6 12 6 8 6-8-6 3-6-3Z"/>',
  meter:'<path d="M3 18a10 10 0 0 1 18 0M12 16l5-6"/><circle cx="12" cy="16" r="1.5"/>',
  candles:'<path d="M6 3v4m0 8v6m6-18v7m0 7v4m6-18v2m0 8v8"/><rect x="4" y="7" width="4" height="8" rx=".8"/><rect x="10" y="10" width="4" height="7" rx=".8"/><rect x="16" y="5" width="4" height="8" rx=".8"/>',
  trend:'<path d="m3 17 6-7 4 4 8-10m-6 0h6v6"/>'
};
export const icon=name=>'<svg class="series-icon" aria-hidden="true" viewBox="0 0 24 24">'+symbols[name]+'</svg>';
export const badge=c=>'<span class="asset-mark" aria-hidden="true" data-asset="'+
  (c.sym==="BTC"?"BTC":c.sym==="ETH"?"ETH":c.sym==="FNG"?"FNG":"other")+'">'+
  icon(c.sym==="BTC"?"bitcoin":c.sym==="ETH"?"ethereum":c.sym==="FNG"?"meter":"trend")+'</span>';
export function tool(label,name,handler) {
  const b=document.createElement("button");
  b.type="button";b.className="series-action";
  b.innerHTML=icon(name);b.dataset.tip=label;b.setAttribute("aria-label",label);
  b.onclick=handler;
  return b;
}
const storageKey="afterbell-favorites-v1";
function saved() {
  try{return Array.from(new Set(JSON.parse(localStorage.getItem(storageKey)))).filter(id=>libraryChart(id)).slice(0,128);}
  catch{return [];}
}
export function chartLibrary() {
  let group="All",favorites=saved(),picker;
  const root=document.createElement("section");
  root.id="chart-library";root.setAttribute("aria-labelledby","library-title");
  root.innerHTML='<div class="bar"><h2 id="library-title">Charts</h2><button data-close aria-label="Close charts">×</button></div>'+
    '<div class="library-search">'+icon("search")+'<input id="symbol-search" type="search" autocomplete="off" spellcheck="false" maxlength="80" placeholder="Bitcoin, VIX, NASDAQ:AAPL…" aria-label="Search charts">'+
    '<button type="button" id="chart-group" aria-label="Market category"></button>'+
    '<button type="button" id="follow-chart" hidden>Follow chart</button></div>'+
    '<div class="library-placement action-row"><button type="button" data-put="here">Replace</button><button type="button" data-put="right">Add right</button><button type="button" data-put="bottom">Add below</button></div>'+
    '<p class="library-hint"></p><div id="chart-results" role="region" aria-label="Chart results"></div>'+
    '<p class="library-note" role="status"></p>';
  document.body.append(root);
  const modal=createModal(root,{onClose(){
    if(root.ownerDocument!==document) document.body.append(root.closest(".ui-layer"));
  }});
  const search=root.querySelector("input"),results=root.querySelector("#chart-results");
  const groupBtn=root.querySelector("#chart-group"),placement=root.querySelector(".library-placement");
  const hint=root.querySelector(".library-hint"),note=root.querySelector(".library-note");
  const filter=createSelect(groupBtn,groups.map(g=>[g,g]),group);
  const follow=root.querySelector("#follow-chart");
  follow.onclick=()=>{modal.close();picker.choose(null,place==="here"?null:place);};
  let place,active,target;
  function status(item) {
    if(picker.adding) return active.has(item.id)?"Added":"Add";
    if(picker.ticker) return item.id===target?"Selected":"Choose";
    if(picker.insert) return "Insert";
    if(item.external) return "Open ↗";
    if(picker.placeChart) {
      if(!active.has(item.id)) return "Add";
      if(place!=="here" || isEmptyArea(target)) return "Copy";
      return item.id===target?"On desk":"Swap";
    }
    if(item.id===target) return place!=="here" && item.kind!=="pool"?"Copy":"On desk";
    if(active.has(item.id)) return place!=="here"?"Move":isEmptyArea(target)?"Copy":"Swap";
    return item.kind==="widget"?"Online":"Local";
  }
  function setWhere(value) {
    place=value;
    for(const button of placement.children) button.setAttribute("aria-pressed",String(button.dataset.put===place));
    hint.textContent=picker.label || (place==="here"?"Replace "+picker.name:"Add a chart "+(place==="bottom"?"below ":"to the right of ")+picker.name);
    for(const b of results.querySelectorAll(".choose-market")) {
      if(active.has(b.dataset.chart))
        b.querySelector(".library-source small").textContent=status(libraryChart(b.dataset.chart));
    }
  }
  for(const b of placement.children) b.onclick=()=>setWhere(b.dataset.put);
  function draw() {
    const found=findCharts(search.value,group,favorites);
    const matches=picker.ticker?found.filter(widgetMarket):picker.placeChart?found.filter(c=>!c.external):found;
    results.replaceChildren();
    note.textContent=picker.ticker?(matches.length?"Follow chart uses the selected Solana pair and range.":"No matching spot pairs. Try BTC, SOL or BONK."):
      matches.length?(picker.insert?"Review the draft before sending.":
      picker.placeChart?"Online charts use TradingView. Some markets are delayed.":
        "Online charts use TradingView. Some markets are delayed or open on TradingView only."):
      group==="Favorites"?"Use the star beside a chart to save it here.":"Try a ticker, a pair like BTCUSDT, or EXCHANGE:SYMBOL under All.";
    if(!matches.length) return;
    const fragment=document.createDocumentFragment();
    for(const item of matches) {
      const row=document.createElement("div");
      row.className="chart-entry";
      const open=picker.insert?false:item.external;
      const b=document.createElement(open?"a":"button");
      b.className="choose-market";
      b.dataset.chart=item.id;
      b.innerHTML=badge(item)+'<span class="library-id"><b></b><small></small></span><span class="library-source"><span></span><small></small></span>';
      b.querySelector("b").textContent=item.symbol;
      b.querySelector("small").textContent=item.name;
      const provider=b.querySelector(".library-source");
      provider.firstChild.textContent=item.kind==="widget"?item.tv.split(":")[0]:item.provider;
      const tag=provider.lastChild;
      tag.textContent=status(item);
      if(open) {
        b.href=chartURL(item.tv);b.target="_blank";b.rel="noopener noreferrer";
        b.setAttribute("aria-label","Open "+item.symbol+" on TradingView");
      } else {
        b.type="button";
        b.disabled=!!picker.adding && active.has(item.id) ||
          !!picker.placeChart && place==="here" && item.id===target;
        b.onclick=()=>{modal.close();picker.choose(item,place==="here"?null:place);};
      }
      const star=tool("Favorite "+item.symbol,"stars",()=>{
        const inList=favorites.includes(item.id);
        favorites=inList?favorites.filter(id=>id!==item.id):[item.id,...favorites].slice(0,128);
        let ok=true;
        try {localStorage.setItem(storageKey,JSON.stringify(favorites));} catch {ok=false;}
        star.setAttribute("aria-pressed",String(!inList));
        if(group==="Favorites") {draw();search.focus();}
        if(!ok) note.textContent="Favorites apply to this window only.";
      });
      star.setAttribute("aria-pressed",String(favorites.includes(item.id)));
      row.append(b,star);
      fragment.append(row);
    }
    results.append(fragment);
    results.scrollTop=0;
  }
  groupBtn.onchange=()=>{group=groupBtn.value;draw();};
  search.oninput=draw;
  root.addEventListener("keydown",event=>{
    if(event.defaultPrevented || event.isComposing || groupBtn.getAttribute("aria-expanded")==="true") return;
    if(event.key==="Enter" && event.target===search) {
      event.preventDefault();
      results.querySelector(".choose-market")?.click();
      return;
    }
    const options=[...results.querySelectorAll(".choose-market:not(:disabled)")];
    const i=options.indexOf(event.target);
    if(!["ArrowDown","ArrowUp"].includes(event.key) || (event.target!==search && i<0)) return;
    event.preventDefault();
    const next=i+(event.key==="ArrowUp"?-1:1);
    (next<0?search:options[Math.min(next,options.length-1)])?.focus();
  });
  return options=>{
    if(modal.open) {
      search.ownerDocument.defaultView.focus();
      search.focus();
      return;
    }
    if(options.owner && options.owner!==document) options.owner.body.append(root.closest(".ui-layer"));
    picker=options;group="All";filter.setValue(group);
    active=new Set(Array.from(options.active??[],areaSource));
    target=options.target && areaSource(options.target);
    search.value="";
    groupBtn.hidden=!!options.ticker;
    follow.hidden=!options.ticker && !options.placeChart;
    follow.textContent=options.placeChart?"Follow Markets":"Follow chart";
    follow.disabled=options.placeChart?target==="quote":!!options.adding && active.has("active");
    follow.setAttribute("aria-pressed",String(target===(options.placeChart?"quote":"active")));
    search.placeholder=options.ticker?"BTC, ETH, SOL…":"Bitcoin, VIX, NASDAQ:AAPL…";
    search.setAttribute("aria-label",options.ticker?"Search tickers":"Search charts");
    placement.hidden=!!(options.label||options.insert);
    placement.children[1].hidden=!!options.mobile;
    setWhere(options.edge||"here");
    root.querySelector("h2").textContent=options.adding?"Add ticker":options.ticker?"Change ticker":
      options.insert?"Insert ticker":options.placeChart?"Choose a market":"Charts";
    root.querySelector("[data-close]").setAttribute("aria-label",options.ticker?"Close ticker picker":"Close charts");
    draw();
    modal.present();
    search.focus({preventScroll:true});
  };
}
