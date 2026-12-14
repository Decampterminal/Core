import {expect,test} from "@playwright/test";

const room=new URL("../desktop/room.html",import.meta.url).href;
const watch="widget:example.solana-watchlist",pulse="widget:example.market-pulse";
const area=(page,id)=>page.locator('[data-area="'+id+'"]');
const ticker=(page,id,i=0)=>area(page,id).locator("button.widget-ticker").nth(i);

async function desk(page,tree) {
  const sockets=[],requests=[],errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(tree=>{
    if(!localStorage.getItem("afterbell-areas-v1"))
      localStorage.setItem("afterbell-areas-v1",JSON.stringify({desktop:{tree},portrait:{tree}}));
  },tree);
  await page.route(/^https:/,route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=="data-api.binance.vision") return route.abort();
    const sym=u.searchParams.get("symbol");
    requests.push(sym);
    const now=Math.floor(Date.now()/3600000)*3600000;
    const json=Array.from({length:30},(_,i)=>{
      const time=now-(29-i)*3600000;
      return [time,100,i<6?500:110,90,105,2,time+3599999];
    });
    return route.fulfill({json,headers:{"Access-Control-Allow-Origin":"*"}});
  });
  await page.routeWebSocket(/^wss:/,ws=>{
    if(!ws.url().startsWith("wss://data-stream.binance.vision/")) return;
    const socket={closed:false};
    ws.onClose(()=>{socket.closed=true;});
    sockets.push(socket);
  });
  await page.goto(room+"#markets");
  return {requests,sockets,errors};
}
async function choose(page,trigger,query,id) {
  await trigger.click();
  await page.getByRole("searchbox",{name:"Search tickers"}).fill(query);
  await page.locator('[data-chart="'+id+'"]').click();
  await expect(trigger).toBeFocused();
}

test("watchlist changes only the selected row and instance, including after reload",async({page})=>{
  const copy=watch+"~2";
  const f=await desk(page,{axis:"x",a:watch,b:copy});
  const row=ticker(page,watch,1);
  await choose(page,row,"ETH","series:ETH");
  await expect(area(page,watch).locator(".widget-ticker b")).toHaveText(["JUP / USDC","ETH / USDT","PYTH / USDC"]);
  await expect(ticker(page,copy,1)).toHaveText("BONK / USDC");
  await expect(area(page,watch).locator(".widget-figure").nth(1)).toContainText("105.00+5.00%");
  await row.click();
  await page.locator("#symbol-search").fill("AAPL");
  await expect(page.locator("#chart-results .choose-market")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await page.reload();
  await expect(row).toHaveText("ETH / USDT");
  await expect(ticker(page,copy,1)).toHaveText("BONK / USDC");
  expect(f.errors).toEqual([]);
});

test("watchlist appends, edits and removes pairs independently of another copy",async({page})=>{
  const copy=watch+"~2";
  const f=await desk(page,{axis:"x",a:watch,b:copy});
  const list=area(page,watch),rows=list.locator(".widget-ticker b");
  const add=list.getByRole("button",{name:"Add ticker",exact:true});
  await add.click();
  await expect(page.getByRole("heading",{name:"Add ticker"})).toBeVisible();
  await expect(page.locator('[data-chart="chart:JUP"]')).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  await add.click();
  await page.locator("#symbol-search").fill("BTCUSDT");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveText(["JUP / USDC","BONK / USDC","PYTH / USDC","BTC / USDT"]);
  await expect(ticker(page,watch,3)).toBeFocused();
  await expect(list.locator(".widget-figure").last()).toContainText("105.00+5.00%");
  await add.click();
  await expect(page.locator('[data-chart="series:BTC"]')).toBeDisabled();
  await expect(page.locator('[data-chart="series:USD-BTC"]')).toBeEnabled();
  await page.keyboard.press("Escape");
  await choose(page,ticker(page,watch,3),"ETH","series:ETH");
  await list.getByRole("button",{name:"Remove BONK / USDC from watchlist"}).click();
  await expect(rows).toHaveText(["JUP / USDC","PYTH / USDC","ETH / USDT"]);
  await page.reload();
  await expect(rows).toHaveText(["JUP / USDC","PYTH / USDC","ETH / USDT"]);
  await expect(area(page,copy).locator(".widget-ticker b")).toHaveText(["JUP / USDC","BONK / USDC","PYTH / USDC"]);
  expect(f.errors).toEqual([]);
});

test("legacy watchlists hide the USDC footer and keep custom notes after reload",async({page})=>{
  await desk(page,"market");
  const note="My trading notes";
  const manifest={format:"afterbell.widget/v1",id:"example.solana-watchlist",name:"Watchlist",version:"1.0.0",
    blocks:[{type:"quote",symbol:"JUP"},{type:"text",text:"Prices and volume are denominated in USDC."},
      {type:"text",text:note}]};
  await page.locator("#widget-switch").click();
  await page.locator("#widget-file").setInputFiles({
    name:"widget.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(manifest))
  });
  await expect(page.locator("#widget-sample p")).toHaveText([note]);
  await page.locator("#widget-save").click();
  await page.reload();
  await expect(page.locator("#widget-grid .widget-card p")).toHaveText([note]);
  await expect(page.locator("#widget-grid .widget-ticker")).toHaveText("JUP / USDC");
});

test("an installed watchlist can be emptied and refilled without changing its file",async({page})=>{
  const f=await desk(page,"market");
  await page.locator("#widget-switch").click();
  await page.locator('[data-starter="watchlist"]').click();
  await page.locator("#widget-save").click();
  const card=page.locator("#widget-grid .widget-card");
  const stored=()=>page.evaluate(()=>localStorage.getItem("afterbell-widgets-v1"));
  const original=await stored();
  for(let i=0;i<3;i++) await card.getByRole("button",{name:/^Remove .* from watchlist$/}).first().click();
  await expect(card.locator(".widget-ticker")).toHaveCount(0);
  await expect(card.getByRole("button",{name:"Add ticker"})).toBeFocused();
  await page.reload();
  await expect(card.locator(".widget-ticker")).toHaveCount(0);
  await card.getByRole("button",{name:"Add ticker"}).click();
  await page.locator('[data-chart="chart:BONK"]').click();
  await expect(card.locator(".widget-ticker")).toHaveText("BONK / USDC");
  expect(await stored()).toBe(original);
  expect(f.errors).toEqual([]);
});

test("market pulse switches quote, sparkline and stats together and can follow the chart again",async({page})=>{
  const f=await desk(page,{axis:"x",a:{axis:"y",a:"quote",b:"market"},b:pulse});
  const button=ticker(page,pulse);
  await expect(area(page,pulse).locator("button.widget-ticker")).toHaveCount(1);
  await button.press("Enter");
  await page.locator("#symbol-search").fill("BTCUSDT");
  await page.keyboard.press("Enter");
  await expect(button).toHaveText("BTC / USDT");
  await expect(area(page,pulse).locator(".widget-stats strong")).toHaveText(["110.00","90.00","48"]);
  await expect(area(page,pulse).locator(".widget-stats small").last()).toHaveText("Volume (BTC)");
  await expect(area(page,pulse).locator(".widget-trend polyline")).toHaveCount(1);
  await expect.poll(()=>f.sockets.length).toBe(1);
  await page.locator('#rows [data-token="1"]').click();
  await expect(page.locator("#pair")).toHaveText("BONK / USDC");
  await expect(button).toHaveText("BTC / USDT");
  await button.click();
  await page.getByRole("button",{name:"Follow chart"}).click();
  await expect(button).toHaveText("BONK / USDC");
  await expect(area(page,pulse).locator(".widget-stats strong")).toHaveText(["—","—","—"]);
  await expect.poll(()=>f.sockets[0].closed).toBe(true);
  await page.locator('#rows [data-token="2"]').click();
  await expect(button).toHaveText("PYTH / USDC");
  await page.locator("#browse-charts").click();
  await expect(page.getByRole("heading",{name:"Charts"})).toBeVisible();
  await expect(page.locator("#chart-group")).toBeVisible();
  await expect(page.locator("#follow-chart")).toBeHidden();
  expect(f.errors).toEqual([]);
});

test("matching chart and widget pairs share a feed and on-device choices never edit the manifest",async({page})=>{
  const f=await desk(page,{axis:"x",a:"series:BTC",b:"market"});
  await page.locator("#widget-switch").click();
  await page.locator('[data-starter="pulse"]').click();
  await page.locator("#widget-save").click();
  const stored=()=>page.evaluate(()=>localStorage.getItem("afterbell-widgets-v1"));
  const before=await stored();
  const trigger=page.locator("#widget-grid .widget-ticker");
  await choose(page,trigger,"BTC","series:BTC");
  await expect(page.locator("#widget-grid .widget-figure")).toContainText("105.00");
  await expect.poll(()=>f.sockets.length).toBe(1);
  expect(f.requests).toEqual(["BTCUSDT"]);
  expect(await stored()).toBe(before);
  await choose(page,trigger,"BONK","chart:BONK");
  await expect(trigger).toHaveText("BONK / USDC");
  expect(f.sockets[0].closed).toBe(false);
  await page.reload();
  await expect(trigger).toHaveText("BONK / USDC");
  expect(f.errors).toEqual([]);
});

test("standalone stats can change their ticker and removing the widget clears the selection",async({page})=>{
  const f=await desk(page,"market");
  const manifest={format:"afterbell.widget/v1",id:"example.stats",name:"Custom stats",version:"1.0.0",
    blocks:[{type:"stats",symbol:"PYTH",fields:["high","low"]}]};
  async function install() {
    await page.locator("#widget-switch").click();
    await page.locator("#widget-file").setInputFiles({
      name:"widget.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(manifest))
    });
    await page.locator("#widget-save").click();
  }
  await install();
  const trigger=page.locator("#widget-grid .widget-ticker");
  await choose(page,trigger,"LINK","series:LINK");
  await expect(page.locator("#widget-grid .widget-stats strong")).toHaveText(["110.000","90.000"]);
  await page.locator("#widget-grid .widget-more").click();
  await page.locator("#widget-remove").click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Remove"}).click();
  await install();
  await expect(trigger).toHaveText("PYTH / USDC");
  expect(f.errors).toEqual([]);
});

test("ticker chooser fits touch viewports and keeps the selected pane",async({browser})=>{
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:620}});
  try {
    const f=await desk(page,watch);
    for(const width of [320,390,1440]) {
      await page.setViewportSize({width,height:780});
      const add=area(page,watch).getByRole("button",{name:"Add ticker"});
      expect((await add.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await add.tap();
      await page.locator("#symbol-search").fill("ETH");
      await page.locator('[data-chart="series:ETH"]').tap();
      await expect(ticker(page,watch,3)).toHaveText("ETH / USDT");
      await area(page,watch).getByRole("button",{name:"Remove ETH / USDT from watchlist"}).tap();
      await expect(area(page,watch).locator(".widget-ticker")).toHaveCount(3);
      const trigger=ticker(page,watch);
      expect((await trigger.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await trigger.tap();
      await page.locator("#symbol-search").fill("SOL");
      await page.locator('[data-chart="series:SOL"]').waitFor();
      const overflow=await page.locator("html,main,.widget-card,#chart-library,.library-search,#chart-results").evaluateAll(els=>
        els.filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.id||el.tagName));
      expect(overflow).toEqual([]);
      await page.locator('[data-chart="series:SOL"]').tap();
      await expect(trigger).toHaveText("SOL / USDT");
      await expect(page.locator("main>[data-area]:visible")).toHaveCount(1);
    }
    expect(f.errors).toEqual([]);
  } finally {await page.context().close();}
});
