import bs58 from "bs58";
import {dexLogo,geckoLogo} from "./token-avatar.js";

const dex="https://api.dexscreener.com/";
const gecko="https://api.geckoterminal.com/api/v2/networks/solana/trending_pools";
const windows={"5m":"m5","1h":"h1","6h":"h6","24h":"h24"};
const address=s=>typeof s==="string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && bs58.decodeUnsafe(s)?.length===32;
const slug=s=>typeof s==="string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(s);
const clean=s=>typeof s==="string"?s.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu," ").replace(/\s+/gu," ").trim().slice(0,80):"";
const value=n=>(typeof n==="number" || typeof n==="string" && /^-?\d+(\.\d+)?$/.test(n)) && Number.isFinite(+n)?+n:null;
const positive=n=>{const number=value(n);return number<0?null:number;};

async function request(url,signal) {
  const response=await fetch(url,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal});
  if(!response.ok) throw Error(response.status===429?"Rate limited":"Unavailable");
  return response.json();
}

// Construct site links locally. Token images use only the provider's CDN.
function themes(list) {
  const result=new Map();
  for(const item of list) {
    if(!slug(item?.slug) || !clean(item.name)) continue;
    const glyph=item.icon?.type==="emoji"?clean(item.icon.value):"";
    const emoji=/^\p{Extended_Pictographic}[\p{Extended_Pictographic}\uFE0F\p{Emoji_Modifier}]{0,6}$/u.test(glyph)?glyph:"";
    result.set(item.slug,{slug:item.slug,name:clean(item.name),emoji,count:positive(item.tokenCount),
      cap:positive(item.marketCap),change:value(item.marketCapChange?.h1),liquidity:positive(item.liquidity),
      href:"https://dexscreener.com/metas/"+item.slug});
  }
  return [...result.values()];
}

function dexPairs(pairs) {
  const result=new Map();
  for(const pair of pairs) {
    const token=pair?.baseToken;
    if(pair?.chainId!=="solana" || !address(pair.pairAddress) || !address(token?.address)) continue;
    const mint=token.address,pool=pair.pairAddress;
    const liquidity=positive(pair.liquidity?.usd);
    // A token can trade in several pools. Keep the deepest matching Solana pair.
    if(result.has(mint) && result.get(mint).liquidity>=liquidity) continue;
    result.set(mint,{pool,mint,symbol:clean(token.symbol).slice(0,24)||mint.slice(0,8),name:clean(token.name),
      price:positive(pair.priceUsd),change:value(pair.priceChange?.h1),volume:positive(pair.volume?.h1),liquidity,
      logo:dexLogo(pair.info?.imageUrl),href:"https://dexscreener.com/solana/"+pool});
  }
  return result;
}

async function boosted(signal) {
  const list=await request(dex+"token-boosts/top/v1",signal);
  const boosts=new Map();
  for(const item of list) {
    if(item?.chainId==="solana" && address(item.tokenAddress) && positive(item.totalAmount)>0)
      boosts.set(item.tokenAddress,{amount:+item.totalAmount,logo:dexLogo(item.icon)});
    if(boosts.size===30) break;
  }
  if(!boosts.size) return [];
  const pairs=dexPairs(await request(dex+"tokens/v1/solana/"+[...boosts.keys()].join(","),signal));
  return [...boosts].filter(([mint])=>pairs.has(mint)).map(([mint,boost])=>{
    const pair=pairs.get(mint);
    return {...pair,boosts:boost.amount,logo:pair.logo??boost.logo};
  });
}

function pools(json,period) {
  const tokens=new Map();
  for(const t of json.included??[]) {
    if(t?.type==="token" && address(t.attributes?.address) && t.id==="solana_"+t.attributes.address)
      tokens.set(t.id,t.attributes);
  }
  const result=new Map();
  for(const row of json.data) {
    const a=row?.attributes,pool=a?.address;
    const token=tokens.get(row?.relationships?.base_token?.data?.id);
    if(row?.type!=="pool" || !token || !address(pool) || row.id!=="solana_"+pool) continue;
    result.set(pool,{pool,mint:token.address,symbol:clean(token.symbol).slice(0,24)||token.address.slice(0,8),
      name:clean(token.name),logo:geckoLogo(token.image_url),pair:clean(a.name),price:positive(a.base_token_price_usd),
      change:value(a.price_change_percentage?.[period]),volume:positive(a.volume_usd?.[period]),
      liquidity:positive(a.reserve_in_usd),href:"https://www.geckoterminal.com/solana/pools/"+pool});
  }
  return [...result.values()];
}

export async function rankings(key,signal) {
  if(key==="themes") return themes(await request(dex+"metas/trending/v1",signal));
  if(key==="boosts") return boosted(signal);
  if(key.startsWith("theme:") && slug(key.slice(6))) {
    const data=await request(dex+"metas/meta/v1/"+key.slice(6),signal);
    if(data.slug!==key.slice(6)) throw Error("Unexpected theme");
    return [...dexPairs(data.pairs).values()];
  }
  if(!Object.hasOwn(windows,key)) throw Error("Unknown ranking");
  const json=await request(gecko+"?include=base_token&duration="+key,signal);
  return pools(json,windows[key]);
}

// One in-flight request and one refresh timer per visible ranking, even in duplicate panes.
export function rankingFeeds() {
  const cache=new Map();
  const interval=60000;
  function channel(key) {
    const readers=new Set();
    let rows,updated,error,timer,controller,next=0;
    const active=()=>readers.size && !document.hidden && navigator.onLine;
    const draw=()=>readers.forEach(fn=>fn({rows,updated,error,busy:!!controller}));
    async function refresh() {
      if(!active() || controller) return;
      clearTimeout(timer);
      const job=controller=new AbortController();
      draw();
      try {
        const data=await rankings(key,AbortSignal.any([job.signal,AbortSignal.timeout(12000)]));
        if(job.signal.aborted) return;
        rows=data;
        updated=Date.now();
        error=null;
      } catch(e) {
        if(!job.signal.aborted) error=e.message==="Rate limited"?e.message:"Update failed";
      } finally {
        if(controller===job) {
          controller=null;
          next=Date.now()+interval;
          timer=setTimeout(refresh,interval);
          draw();
        }
      }
    }
    function sync() {
      clearTimeout(timer);
      if(!active()) {
        controller?.abort();
        controller=null;
        if(!readers.size) timer=setTimeout(()=>cache.delete(key),interval);
      } else if(!controller) {
        if(Date.now()>=next) return refresh();
        timer=setTimeout(refresh,next-Date.now());
      }
      draw();
    }
    return {sync,refresh,subscribe(fn){
      readers.add(fn);
      sync();
      return ()=>{readers.delete(fn);sync();};
    }};
  }
  const sync=()=>cache.forEach(feed=>feed.sync());
  document.addEventListener("visibilitychange",sync);
  window.addEventListener("online",sync);
  window.addEventListener("offline",sync);
  return key=>{
    if(!cache.has(key)) cache.set(key,channel(key));
    return cache.get(key);
  };
}
