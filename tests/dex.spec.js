import {test,expect} from "@playwright/test";
import {choose,login,send} from "./room-helpers.js";
import {openLocal} from "./global-helpers.js";
import {sol,usdc,coins,gmgn,jupiter,raydium} from "../previews/dex-data.js";

const chart=".dex-chart",jup='[data-area="'+jupiter+'"]',ray='[data-area="'+raydium+'"]';
const address=coins[2].mint;
const getQuote=panel=>panel.getByRole("button",{name:"Get quote"});
const token="ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82";

async function setup(page) {
  await page.setViewportSize({width:1440,height:880});
  await openLocal(page);
  const urls=[];
  await page.route("https://www.gmgn.cc/kline/**",route=>{
    urls.push(route.request().url());
    return route.fulfill({contentType:"text/html",body:"<title>Chart</title>"});
  });
  return urls;
}
async function desk(page) {
  await page.locator("#desk-layouts").click();
  await page.locator('[data-layout="swap"]').click();
  await expect(page.locator(".dex-panel")).toHaveCount(3);
}

test("GMGN, Jupiter and Raydium are opt-in, branded and fit narrow and wide panes",async({page})=>{
  const urls=await setup(page);
  await page.locator('[data-desk="widget"]').click();
  for(const id of [gmgn,jupiter,raydium]) {
    const logo=page.locator('[data-add="'+id+'"] .widget-logo');
    await expect(logo).toHaveAttribute("src",/^data:image\/png;base64,/);
    expect(await logo.evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
  }
  await page.keyboard.press("Escape");
  expect(urls).toEqual([]);
  await desk(page);
  await expect(page.locator(".dex-panel h3 .widget-logo")).toHaveCount(3);
  const frame=page.locator(chart+" iframe");
  await expect(frame).toHaveAttribute("src","https://www.gmgn.cc/kline/sol/"+address+"?theme=dark&interval=15");
  await expect(frame).toHaveAttribute("sandbox","allow-scripts allow-same-origin");
  await expect(frame).toHaveAttribute("referrerpolicy","no-referrer");
  const field=page.locator(chart+" input");
  await field.fill(address+"/../other");
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid","true");
  await expect(frame).toHaveAttribute("src",/interval=15$/);
  await choose(page,chart+' [aria-label="Network"]',"BSC");
  const evm="0x"+"1a".repeat(20);
  await field.fill(evm);
  await field.press("Enter");
  await choose(page,chart+' [aria-label="Chart interval"]',"4h");
  await expect(frame).toHaveAttribute("src","https://www.gmgn.cc/kline/bsc/"+evm+"?theme=dark&interval=240");
  await expect(page.locator(chart+" .dex-links")).toBeHidden();
  await page.reload();
  await expect(frame).toHaveAttribute("src","https://www.gmgn.cc/kline/bsc/"+evm+"?theme=dark&interval=240");
  await page.evaluate(tree=>localStorage.setItem("afterbell-areas-v1",JSON.stringify({portrait:{tree},desktop:{tree}})),
    {axis:"y",a:gmgn,b:{axis:"y",a:jupiter,b:raydium}});
  for(const width of [320,390,1440]) {
    await page.setViewportSize({width,height:800});
    await page.goto(page.url().split("#")[0]+"#markets");
    await page.reload();
    await expect(page.locator(".dex-panel")).toHaveCount(3);
    expect(await page.locator(".dex-panel").evaluateAll(panels=>panels.every(el=>
      el.scrollWidth===el.clientWidth && [...el.querySelectorAll(".action-row")].every(row=>{
        const rects=[...row.children].map(item=>item.getBoundingClientRect()).filter(r=>r.height);
        return rects.every(r=>r.height>=44 && Math.abs(r.top-rects[0].top)<=1);
      })) && document.documentElement.scrollWidth===innerWidth)).toBe(true);
  }
});

test("both quote widgets request exact amounts without wallet data and reject stale or mismatched outputs",async({page})=>{
  await setup(page);
  const calls=[];
  let wrong=false;
  const held=Promise.withResolvers();
  await page.route(/^https:\/\/(api\.jup\.ag\/swap|transaction-v1\.raydium\.io\/compute)/,async route=>{
    const req=route.request(),url=new URL(req.url()),args=Object.fromEntries(url.searchParams);
    calls.push({url:url.pathname,args,method:req.method()});
    const {inputMint,outputMint,amount}=args;
    if(amount==="2") await held.promise;
    const pair={inputMint,outputMint:wrong?inputMint:outputMint};
    await route.fulfill({json:url.hostname==="api.jup.ag"?
      {...pair,swapMode:"ExactIn",inAmount:amount,outAmount:"23456000"}:
      {success:true,data:{...pair,swapType:"BaseIn",inputAmount:amount,outputAmount:"1234000000"}}});
  });
  await desk(page);
  const a=page.locator(jup),b=page.locator(ray);
  const amount=a.getByLabel("Amount",{exact:true});
  await amount.fill("1e5");
  await getQuote(a).click();
  await expect(a.locator(".dex-status")).toContainText("positive");
  expect(calls).toEqual([]);
  await amount.fill("1.000000001");
  await getQuote(a).click();
  await expect(a.locator("output")).toHaveText("23.456");
  expect(calls[0]).toEqual({method:"GET",url:"/swap/v2/order",args:{inputMint:sol,outputMint:usdc,amount:"1000000001"}});
  await b.getByLabel("Reverse pair").click();
  await getQuote(b).click();
  await expect(b.locator("output")).toHaveText("1.234");
  expect(calls[1]).toEqual({method:"GET",url:"/compute/swap-base-in",
    args:{inputMint:usdc,outputMint:sol,amount:"1000000",slippageBps:"50",txVersion:"V0"}});
  await expect(b.locator("a")).toHaveAttribute("href","https://raydium.io/swap/?inputMint="+usdc+"&outputMint=sol");
  await amount.fill("0.000000002");
  await getQuote(a).click();
  await expect.poll(()=>calls.length).toBe(3);
  await amount.fill("3");
  held.resolve();
  wrong=true;
  await getQuote(a).click();
  await expect(a.locator(".dex-status")).toContainText("No quote");
  await expect(a.locator("output")).toHaveText("—");
  await expect(b.locator("output")).toHaveText("1.234");
});

test("GMGN from chat does not contact a third party until clicked and passes the exact mint to swaps",async({page})=>{
  const urls=await setup(page);
  await login(page);
  await send(page,"CA "+token);
  const link=page.locator("#feed .chart-tag");
  await expect(link).toContainText("GMGN");
  expect(urls).toHaveLength(0);
  await link.click();
  await expect(page.locator(chart+" iframe")).toHaveAttribute("src","https://www.gmgn.cc/kline/sol/"+token+"?theme=dark&interval=15");
  await page.locator(chart).getByRole("button",{name:"Jupiter",exact:true}).click();
  const a=page.locator(jup);
  await expect(a.locator(".swap-address input")).toHaveValue(token);
  await expect(a.locator("a")).toHaveAttribute("href","https://jup.ag/swap/"+sol+"-"+token);
  await page.route("https://api.jup.ag/tokens/v2/search**",route=>route.fulfill({json:[{id:usdc,decimals:6}]}));
  await getQuote(a).click();
  await expect(a.locator(".dex-status")).toContainText("Unknown mint");
  await expect(page.locator("#feed article p")).toHaveText("CA "+token);
});

test("an unavailable embedded chart falls back to labeled candles only for the requested token",async({page})=>{
  await setup(page);
  await page.evaluate(()=>{window.afterbellChartFailure=cb=>{window.chartFailed=cb;return ()=>{};};});
  let mismatched=false;
  await page.route("https://api.geckoterminal.com/**",route=>route.fulfill({json:{
    meta:{base:{address:mismatched?usdc:address}},
    data:{attributes:{ohlcv_list:[[1710000000,1,3,1,2,100]]}}
  }}));
  await desk(page);
  await page.evaluate(()=>window.chartFailed(document.querySelector(".dex-chart iframe").src));
  await expect(page.locator(chart+" .tv-lightweight-charts")).toBeVisible();
  await expect(page.locator(chart+" .dex-status")).toContainText("GMGN unavailable · GeckoTerminal");
  mismatched=true;
  await page.getByLabel("Reload token chart").click();
  await expect(page.locator(chart+" .dex-status")).toContainText("Pool data unavailable");
  await expect(page.locator(chart+" canvas")).toHaveCount(0);
});
