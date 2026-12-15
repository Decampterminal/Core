import {areaSource} from "./area-tree.js";
import {icon} from "./series-library.js";
import {rankingFeeds} from "./trending-data.js";
import {tokenAvatar} from "./token-avatar.js";
import {widgetLogo} from "./widget-logo.js";

const dex="widget:dexscreener:trending",gecko="widget:geckoterminal:trending";
export const trendingAreas=new Map([[dex,"DEX Screener trending"],[gecko,"GeckoTerminal trending"]]);
const time=new Intl.DateTimeFormat("en-GB",{timeStyle:"medium",hourCycle:"h23"});
const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:1});
const decimal=new Intl.NumberFormat("en-US",{maximumSignificantDigits:4});
const money=n=>n===null?"—":"$"+compact.format(n);
const price=n=>n===null?"—":"$"+(n<.000001 && n>0?n.toExponential(2):decimal.format(n));
const percent=n=>n===null?"—":(n>0?"+":"")+(Math.abs(n)>999?compact.format(n):n.toFixed(2))+"%";

function rankingRow(theme) {
  const row=document.createElement("div");
  row.className="ranking-grid ranking-row";
  row.setAttribute("role","listitem");
  row.innerHTML='<span class="rank"></span><button type="button" class="rank-open"><b></b><small></small></button>'+
    '<span class="rank-price"></span><span class="rank-change"></span><span class="rank-volume"></span>'+
    '<span class="rank-liquidity"></span><button type="button" class="rank-copy"><svg class="series-icon" aria-hidden="true" viewBox="0 0 24 24">'+
    '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H3v13h2"/></svg></button>'+
    '<a class="rank-site" target="_blank" rel="noopener noreferrer">'+icon("arrow")+'</a>';
  if(theme) row.querySelector(".rank-copy").hidden=true;
  else row.querySelector(".rank-open").setAttribute("aria-haspopup","dialog");
  return row;
}

function rankingView(root,id,feeds,notify,openChart) {
  const isDex=areaSource(id)===dex,source=isDex?"DEX Screener":"GeckoTerminal";
  const modes=isDex?[["themes","Trending themes"],["boosts","Top boosts"]]:["5m","1h","6h","24h"].map(k=>[k,k]);
  const storage="afterbell-ranking-v1-"+id;
  let key=isDex?"themes":"1h",theme,unsubscribe,rendered;
  try {
    const saved=localStorage.getItem(storage);
    if(modes.some(([k])=>k===saved)) key=saved;
  } catch { /* Storage is optional. */ }
  root.classList.add("ranking");
  root.innerHTML='<div class="bar"><div class="ranking-title"><h3></h3><small role="status"></small></div>'+
    '<div class="widget-controls action-row"><button type="button" class="series-action">'+icon("reload")+'</button></div></div>'+
    '<div class="action-row ranking-tabs" role="group"></div>'+
    '<div class="ranking-scroll"><div class="ranking-grid ranking-columns">'+
    '<span class="rank">#</span><span></span><span class="rank-price"></span><span class="rank-change"></span>'+
    '<span class="rank-volume"></span><span class="rank-liquidity">Liquidity</span><span class="rank-copy">Mint</span><span>Site</span></div>'+
    '<div role="list"></div><p class="ranking-empty"></p></div>';
  const find=s=>root.querySelector(s);
  const status=find("small"),refresh=find(".series-action"),tabs=find(".ranking-tabs");
  const scroll=find(".ranking-scroll"),columns=find(".ranking-columns"),list=find('[role="list"]'),empty=find("p");
  find("h3").append(widgetLogo(id)," ",source);
  refresh.title="Refresh "+source;
  refresh.setAttribute("aria-label",refresh.title);
  refresh.onclick=()=>feeds(key).refresh();
  tabs.setAttribute("aria-label",isDex?"DEX Screener ranking":"Trending period");
  for(const [mode,label] of modes) {
    const button=document.createElement("button");
    button.type="button";
    button.textContent=label;
    button.onclick=()=>select(mode);
    tabs.append(button);
  }

  function select(mode,item) {
    if(mode===key && unsubscribe) return;
    stop();
    key=mode;
    theme=item;
    if(!theme) try {localStorage.setItem(storage,key);} catch { /* This window only. */ }
    const themes=key==="themes",period=isDex?"1h":key;
    modes.forEach(([value,label],i)=>{
      const tab=tabs.children[i];
      tab.textContent=i===0 && theme?"← Themes":label;
      tab.setAttribute("aria-pressed",String(key===value));
    });
    const headers=columns.children;
    headers[1].textContent=themes?"Theme":"Chart";
    headers[2].textContent=themes?"Market cap":"Price";
    headers[3].textContent=themes?"Cap 1h":period;
    headers[4].textContent=themes?"Tokens":"Vol "+period;
    headers[6].hidden=themes;
    root.classList.toggle("ranking-themes",themes);
    list.setAttribute("aria-label",themes?"Trending themes":theme?theme.name+" · Solana pairs":
      isDex?"Top boosted tokens on Solana":"Trending pools on Solana · "+period);
    rendered=undefined;
    list.replaceChildren();
    scroll.scrollTop=0;
    if(theme) tabs.firstChild.focus({preventScroll:true});
    sync();
  }

  function updateRow(row,item,index) {
    const [rank,button,quote,change,volume,liquidity,copy,site]=row.children;
    const title=item.slug?item.name:item.symbol;
    rank.textContent=index+1;
    button.firstChild.textContent=title;
    button.querySelector("small").textContent=item.slug?item.count===null?"":compact.format(item.count)+" tokens":
      item.boosts?compact.format(item.boosts)+" boosts":item.pair||item.name;
    button.title=item.slug?"Show Solana pairs · "+title:"Open chart and copy mint · "+title+" · "+item.mint;
    button.setAttribute("aria-label",button.title);
    button.onclick=()=>item.slug?select("theme:"+item.slug,item):openChart(item,item.href,source);
    quote.textContent=item.slug?money(item.cap):price(item.price);
    change.textContent=percent(item.change);
    change.className="rank-change"+(item.change>0?" gain":item.change<0?" loss":"");
    volume.textContent=item.slug?item.count===null?"—":compact.format(item.count):money(item.volume);
    liquidity.textContent=money(item.liquidity);
    tokenAvatar(button,item);
    if(!item.slug) {
      copy.title="Copy mint · "+item.mint;
      copy.setAttribute("aria-label",copy.title);
      copy.onclick=async()=>{
        try {await navigator.clipboard.writeText(item.mint);notify("Mint address copied");}
        catch {notify("Could not copy. Mint address · "+item.mint);}
      };
    }
    site.href=item.href;
    site.title="Open "+title+" on "+source;
    site.setAttribute("aria-label",site.title);
  }

  function draw({rows,updated,error,busy}) {
    const issue=navigator.onLine?error:"Offline";
    const scope=key==="themes"?"All chains":theme?theme.name+" · Solana":
      isDex?"Solana · Paid boosts":"Solana trending";
    status.textContent=[busy?"Updating…":issue,scope,updated?time.format(updated):""].filter(Boolean).join(" · ");
    status.title=status.textContent;
    refresh.disabled=busy || !navigator.onLine || issue==="Rate limited";
    empty.hidden=!!rows?.length;
    if(!empty.hidden) empty.textContent=busy?"Loading ranking…":issue==="Offline"?"Offline · Connect to load rankings":
      issue?issue+" · Retrying in a minute":
      key==="themes"?"No trending themes":theme?"No Solana pairs for this theme":
      isDex?"No boosted Solana tokens":"No trending pools";
    if(!rows || rows===rendered) return;
    // Keep focused controls and the scroll position through price refreshes.
    const old=new Map([...list.children].map(el=>[el.dataset.key,el]));
    rows.forEach((item,i)=>{
      const id=item.slug||item.pool;
      const row=old.get(id)??rankingRow(!!item.slug);
      row.dataset.key=id;
      updateRow(row,item,i);
      if(list.children[i]!==row) list.insertBefore(row,list.children[i]??null);
      old.delete(id);
    });
    old.forEach(el=>el.remove());
    rendered=rows;
  }
  function stop(){unsubscribe?.();unsubscribe=null;}
  function sync(){
    if(root.hidden) stop();
    else unsubscribe??=feeds(key).subscribe(draw);
  }
  select(key);
  return {stop,sync};
}

export function trendingWidgets(notify,openChart) {
  const views=new Map(),feeds=rankingFeeds();
  return hosts=>{
    for(const [root,view] of views) if(!hosts.has(root)) {
      view.stop();
      views.delete(root);
    }
    for(const [root,id] of hosts) {
      if(!views.has(root)) views.set(root,rankingView(root,id,feeds,notify,openChart));
      else views.get(root).sync();
    }
  };
}
