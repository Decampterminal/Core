import {test,expect} from "@playwright/test";
import bs58 from "bs58";

const desk=new URL("../desktop/room.html",import.meta.url).href;
const preview=new URL("../frontend/room.html#markets",import.meta.url).href;
const dex="widget:dexscreener:trending",gecko="widget:geckoterminal:trending";
const addr=n=>bs58.encode(new Uint8Array(32).fill(n));
const mint=addr(1),pool=addr(2);
const dexApi="https://api.dexscreener.com/",geckoApi="https://api.geckoterminal.com/api/v2/networks/solana/";
const geckoSite="https://www.geckoterminal.com/solana/pools/"+pool;
const theme={name:"Animals",slug:"internet-animals",icon:{type:"emoji",value:"🐈"},tokenCount:21,marketCap:500000,marketCapChange:{h1:4},liquidity:45000};
const pair={chainId:"solana",pairAddress:pool,baseToken:{symbol:"SAMPLE",address:mint,name:"Sample token"},
  priceUsd:"0.004",priceChange:{h1:-5.25},volume:{h1:310},liquidity:{usd:25000},url:"https://untrusted.example/"};
const info={type:"token",id:"solana_"+mint,attributes:{address:mint,symbol:"COIN",name:"Coin",image_url:pair.url}};
const data={type:"pool",id:"solana_"+pool,attributes:{address:pool,name:"COIN / SOL",base_token_price_usd:"1.25",
  price_change_percentage:{m5:"0.5",h1:"-4",h6:"8.5",h24:"12"},volume_usd:{m5:"100",h1:"600",h6:"900",h24:"3000"},
  reserve_in_usd:"125000"},relationships:{base_token:{data:{id:info.id}}}};
const history=geckoApi+"pools/"+pool+"/ohlcv/minute";
const bars={meta:{base:{address:mint}},data:{attributes:{ohlcv_list:[[1710000000,1,3,1,2,120]]}}};
const panel=(page,id)=>page.locator('[data-area="'+id+'"]');

async function fixture(page,tree) {
  const state={calls:[],errors:[],response:200};
  page.on("pageerror",e=>state.errors.push(e.message));
  await page.routeWebSocket(/^wss?:/,()=>{});
  await page.route(/^https?:/,route=>{
    const url=route.request().url();
    const send=json=>route.fulfill({json});
    if(url.startsWith(dexApi)||url.includes("trending_pools")||url.startsWith(history)||url.includes("untrusted"))
      state.calls.push(url);
    if(url===dexApi+"metas/trending/v1") return send([theme,{...theme,slug:"../bad"}]);
    if(url===dexApi+"metas/meta/v1/"+theme.slug)
      return send({slug:theme.slug,pairs:[{...pair,chainId:"base"},{...pair,pairAddress:pool+"?"},pair,
        {...pair,pairAddress:addr(8),liquidity:{usd:10}}]});
    if(url===dexApi+"token-boosts/top/v1") return send([
      {chainId:"solana",tokenAddress:mint,totalAmount:50},{chainId:"base",tokenAddress:addr(4),totalAmount:99},
      {chainId:"solana",tokenAddress:"bad?url=",totalAmount:20}]);
    if(url===dexApi+"tokens/v1/solana/"+mint) return send([pair,{...pair,baseToken:{address:addr(4)}}]);
    if(url.startsWith(geckoApi+"trending_pools?")) {
      if(state.response!==200) return route.fulfill({status:state.response,body:""});
      return send({data:[data,{...data,id:"solana_"+addr(7)},{...data,relationships:{}}],
        included:[info,{...info,attributes:{...info.attributes,address:addr(5)}}]});
    }
    if(url.startsWith(history)) return send(bars);
    return route.abort();
  });
  await page.addInitScript(tree=>{
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text;}}});
    if(tree && !localStorage.getItem("afterbell-areas-v1"))
      localStorage.setItem("afterbell-areas-v1",JSON.stringify({desktop:{tree},portrait:{tree}}));
  },tree);
  return state;
}

test("only provider logos appear in the rankings and selected token's chart",async({page})=>{
  const state=await fixture(page,{axis:"y",a:dex,b:gecko});
  const cdn="https://cdn.dexscreener.com/cms/images/",id="a1BCd3FgHiJkLmNo";
  const token="https://coin-images.coingecko.com/coins/images/34188/large/jup.png?123";
  const received=[];
  await page.route(/^https:\/\/(coin-images\.coingecko\.com|cdn\.dexscreener\.com)\//,route=>{
    received.push(route.request().url());
    return route.fulfill({path:"frontend/tickers/jup.png",contentType:"image/png"});
  });
  await page.route(geckoApi+"trending_pools**",route=>route.fulfill({json:{data:[data],
    included:[{...info,attributes:{...info.attributes,image_url:token}}]}}));
  await page.route(dexApi+"metas/meta/v1/"+theme.slug,route=>route.fulfill({json:{slug:theme.slug,
    pairs:[{...pair,info:{imageUrl:cdn+id+"?width=800&height=800"}}]}}));
  await page.goto(desk);
  await panel(page,dex).locator(".rank-open").click();
  await expect(page.locator(".ranking-row .token-avatar.loaded img")).toHaveCount(2);
  expect(received).toContain(token);
  expect(received).toContain(cdn+id+"?width=64&height=64&quality=85&format=auto");
  await panel(page,gecko).locator(".rank-open").click();
  await expect(page.locator("#pump-chart .token-avatar.loaded img")).toHaveAttribute("src",token);
  await page.keyboard.press("Escape");
  await panel(page,dex).getByRole("button",{name:"Top boosts"}).click();
  await expect(panel(page,dex).locator(".rank-open small")).toHaveText("50 boosts");
  await expect(panel(page,dex).locator(".token-avatar")).toHaveAttribute("data-initial","S");
  await expect(panel(page,dex).locator(".token-avatar img")).toHaveCount(0);
  expect(state.calls.every(url=>!url.includes("untrusted"))).toBe(true);
  expect(state.errors).toEqual([]);
});

test("both rankings are standalone widgets and load only when placed",async({page})=>{
  const state=await fixture(page);
  await page.goto(desk);
  await page.locator("#quote").click({position:{x:6,y:6}});
  await page.getByRole("button",{name:"Choose widget"}).click();
  await page.locator("#desk-filter").fill("trending");
  for(const id of [dex,gecko]) await expect(page.locator('[data-add="'+id+'"]')).toBeVisible();
  expect(state.calls).toEqual([]);
  await page.locator('[data-add="'+dex+'"]').click();
  await expect(panel(page,dex).locator(".ranking-row")).toHaveCount(1);
  expect(state.calls).toEqual([dexApi+"metas/trending/v1"]);
  await page.locator('[data-desk="widget"]').click();
  await page.locator('[data-add="'+gecko+'"]').click();
  await expect(panel(page,gecko).locator(".ranking-row")).toHaveCount(1);
  await expect(panel(page,dex)).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(panel(page,gecko)).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("DEX themes drill into Solana pairs, boosts preserve their own ranking, and links use trusted IDs",async({page})=>{
  const state=await fixture(page,dex);
  await page.goto(desk);
  const widget=panel(page,dex),row=widget.locator(".ranking-row");
  await expect(row).toHaveCount(1);
  await expect(row.locator(".rank-site")).toHaveAttribute("href","https://dexscreener.com/metas/"+theme.slug);
  await expect(row.locator(".rank-change")).toHaveText("+4.00%");
  await expect(row.locator(".token-avatar")).toHaveAttribute("data-initial","🐈");
  await row.locator(".rank-open").click();
  await expect(row.locator("b")).toHaveText("SAMPLE");
  await expect(row.locator(".rank-site")).toHaveAttribute("href","https://dexscreener.com/solana/"+pool);
  await expect(row.locator(".rank-change")).toHaveText("-5.25%");
  await row.locator(".rank-open").click();
  await expect(page.locator("#pump-chart .tv-lightweight-charts")).toBeVisible();
  expect(await page.evaluate(()=>window.copied)).toBe(mint);
  await expect(page.locator(".launch-actions a")).toHaveText("DEX Screener ↗");
  await expect(page.locator(".launch-pool")).toHaveAttribute("href",geckoSite);
  await page.keyboard.press("Escape");
  await widget.getByRole("button",{name:"← Themes"}).click();
  await expect(row.locator("b")).toHaveText("Animals");
  await widget.getByRole("button",{name:"Top boosts"}).click();
  await expect(row.locator("small")).toHaveText("50 boosts");
  expect(state.calls.filter(url=>url.includes("tokens/v1/"))).toEqual([dexApi+"tokens/v1/solana/"+mint]);
  expect(state.calls.every(url=>!url.includes("untrusted"))).toBe(true);
  expect(state.errors).toEqual([]);
});

test("GeckoTerminal copies the base mint, charts the selected pool and restores the selected duration",async({page})=>{
  const state=await fixture(page,gecko);
  await page.goto(desk);
  const widget=panel(page,gecko),row=widget.locator(".ranking-row");
  await expect(row).toHaveCount(1);
  await expect(row.locator(".rank-site")).toHaveAttribute("href",geckoSite);
  await expect(row.locator(".rank-site")).toHaveAttribute("rel","noopener noreferrer");
  await row.locator(".rank-copy").click();
  expect(await page.evaluate(()=>window.copied)).toBe(mint);
  await expect(page.locator("#pump-chart")).toBeHidden();
  for(const [duration,change] of [["1h","-4.00%"],["5m","+0.50%"],["6h","+8.50%"],["24h","+12.00%"]]) {
    await widget.getByRole("button",{name:duration,exact:true}).click();
    await expect(row.locator(".rank-change")).toHaveText(change);
    expect(new URL(state.calls.at(-1)).searchParams.get("duration")).toBe(duration);
  }
  await expect(row.locator(".rank-volume")).toHaveText("$3K");
  await row.locator(".rank-open").click();
  await expect(page.locator("#pump-chart .tv-lightweight-charts")).toBeVisible();
  await expect(page.locator(".launch-actions a")).toHaveAttribute("href",geckoSite);
  await expect(page.locator(".launch-pool")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(widget.getByRole("button",{name:"24h"})).toHaveAttribute("aria-pressed","true");
  await expect(row.locator("b")).toHaveText("COIN");
  expect(state.errors).toEqual([]);
});

test("chart failures leave the correct mint and DEX link available for boosted tokens",async({page})=>{
  const state=await fixture(page,dex);
  await page.route(history+"**",route=>route.abort(),{times:1});
  await page.goto(desk);
  await panel(page,dex).getByRole("button",{name:"Top boosts"}).click();
  await panel(page,dex).locator(".rank-open").click();
  const modal=page.locator("#pump-chart");
  await expect(modal.locator(".launch-message")).toContainText("Chart unavailable");
  await expect(modal.locator(".launch-actions a")).toHaveAttribute("href","https://dexscreener.com/solana/"+pool);
  await page.evaluate(()=>{window.copied="";});
  await modal.getByRole("button",{name:"Copy address"}).click();
  expect(await page.evaluate(()=>window.copied)).toBe(mint);
  await modal.getByRole("button",{name:"Refresh chart"}).click();
  await expect(modal.locator(".tv-lightweight-charts")).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("copies share updates, retain old data on failure, and stop polling after close",async({page})=>{
  const state=await fixture(page,{axis:"x",a:gecko,b:gecko+"~2"});
  await page.clock.install();
  await page.goto(desk);
  await expect(page.locator(".ranking-row")).toHaveCount(2);
  expect(state.calls).toHaveLength(1);
  state.response=429;
  await page.clock.fastForward(61000);
  await expect(page.locator(".ranking-title small").first()).toContainText("Rate limited");
  await expect(page.getByRole("button",{name:"Refresh GeckoTerminal"}).first()).toBeDisabled();
  await expect(page.locator(".ranking-row")).toHaveCount(2);
  expect(state.calls).toHaveLength(2);
  await page.context().setOffline(true);
  await expect(page.locator(".ranking-title small").first()).toContainText("Offline");
  await page.clock.fastForward(61000);
  expect(state.calls).toHaveLength(2);
  state.response=200;
  await page.context().setOffline(false);
  await expect.poll(()=>state.calls.length).toBe(3);
  await page.locator("#desk-layouts").click();
  await page.locator('[data-layout="single"]').click();
  await expect(page.locator(".ranking")).toHaveCount(0);
  await page.clock.fastForward(65000);
  expect(state.calls).toHaveLength(3);
  expect(state.errors).toEqual([]);
});

test("rankings fit small phones, desktop and very narrow split views",async({page})=>{
  const state=await fixture(page,{axis:"y",a:dex,b:gecko});
  await page.setViewportSize({width:320,height:820});
  await page.goto(preview);
  async function fits() {
    await expect(page.locator(".ranking-row")).toHaveCount(2);
    const result=await page.evaluate(()=>{
      const overflow=[document.documentElement,...document.querySelectorAll(".ranking,.ranking .bar,.ranking-tabs,.ranking-scroll,.ranking-grid")]
        .filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.className);
      const controls=[...document.querySelectorAll(".ranking button,.ranking a")].filter(el=>el.offsetWidth);
      const aligned=[...document.querySelectorAll(".ranking-tabs")].every(el=>
        new Set([...el.children].map(b=>b.offsetTop)).size===1 || el.clientWidth<191);
      return {overflow,touch:controls.every(el=>el.offsetHeight>=44),aligned};
    });
    expect(result).toEqual({overflow:[],touch:true,aligned:true});
  }
  for(const width of [320,390,1440]) {
    await page.setViewportSize({width,height:820});
    await fits();
  }
  await page.locator('[data-desk="right"]').click();
  await page.getByRole("menuitem",{name:"Empty area",exact:true}).click();
  await page.locator('main>.ui-splitter[aria-orientation="vertical"]:visible').press("Home");
  expect((await panel(page,dex).boundingBox()).width).toBeLessThan(160);
  await fits();
  expect(state.errors).toEqual([]);
});
