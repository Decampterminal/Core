import {test,expect} from "@playwright/test";
import bs58 from "bs58";

const desktop=new URL("../desktop/room.html",import.meta.url).href;
const preview=new URL("../frontend/room.html#markets",import.meta.url).href;
const storage="afterbell-pump-launches-v1";
const id="widget:pumpfun:launches";
const feed=".pump-launches",rows=feed+" .launch-row";
const mint="6ZsjyhgFVJQk9xannUYRDY9bz73MNUELmi5bMucqpump";
const pool="A8XH4bTrD2gKu3BD4hmHMKbDwBLtkyzLCCfr8UQ53bY9";
const history="https://api.geckoterminal.com/api/v2/networks/solana/pools/"+pool+"/ohlcv/minute";
const bars=[[1710000060,.000003,.000004,.000003,.000004,22],[1710000000,.000002,.000003,.000002,.000003,17]];
const candles=(list=bars,address=mint)=>({meta:{base:{address}},data:{attributes:{ohlcv_list:list}}});
const entry=n=>({txType:"create",pool:"pump",mint:bs58.encode(new Uint8Array(32).fill(n)),
  signature:bs58.encode(new Uint8Array(64).fill(n)),name:"New token "+n,symbol:"TEST"+n,
  marketCapSol:28.123,solAmount:.025,uri:"https://untrusted.example/metadata.json"});

async function fixture(page,initial=false) {
  const sockets=[],errors=[],metadata=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route(/^https?:/,route=>{
    if(route.request().url().includes("untrusted.example")) metadata.push(route.request().url());
    return route.abort();
  });
  await page.routeWebSocket(/^wss?:/,ws=>{
    if(!ws.url().includes("pumpportal")) return;
    const socket={url:ws.url(),sent:[],closed:false,send:obj=>ws.send(JSON.stringify(obj)),
      raw:text=>ws.send(text),disconnect:()=>ws.close()};
    ws.onMessage(message=>socket.sent.push(message));
    ws.onClose(()=>{socket.closed=true;});
    sockets.push(socket);
  });
  await page.addInitScript(({id,initial})=>{
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text;}}});
    if(initial && !localStorage.getItem("afterbell-areas-v1"))
      localStorage.setItem("afterbell-areas-v1",JSON.stringify({desktop:{tree:id},portrait:{tree:id}}));
  },{id,initial});
  async function ready(i=0) {
    await expect.poll(()=>sockets[i]?.sent).toEqual(['{"method":"subscribeNewToken"}']);
    expect(sockets[i].url).toBe("wss://pumpportal.fun/api/data");
    sockets[i].send({message:"Successfully subscribed to token creation events."});
    await expect(page.locator(feed+" .launch-state").first()).toHaveText("Live");
    return sockets[i];
  }
  return {sockets,ready,errors,metadata};
}

test("the Pump.fun widget subscribes only on placement and shows valid launches with safe market links",async({page})=>{
  const source=await fixture(page);
  await page.goto(desktop);
  await page.locator("#quote").click({position:{x:6,y:6}});
  await page.getByRole("button",{name:"Choose widget"}).click();
  await page.locator("#desk-filter").fill("pump");
  expect(source.sockets).toHaveLength(0);
  await page.locator('[data-add="'+id+'"]').click();
  const socket=await source.ready();
  await expect(page.locator(".launch-empty")).toHaveText("Waiting for the next launch…");
  socket.raw("invalid");
  socket.raw(" ".repeat(70000));
  const token=entry(1);
  for(const invalid of [null,[],{txType:"buy"},{pool:"bonk"},{signature:"123"},{mint:"1".repeat(44)},
    {mint:token.mint+"?x=1"},{signature:token.signature+"/bad"}]) socket.send(invalid && !Array.isArray(invalid)?{...token,...invalid}:invalid);
  socket.send(token);
  socket.send({...token,name:"Duplicate"});
  socket.send({...entry(2),name:"<img src=x onerror=alert(1)>",symbol:"AB\u202eCD",solAmount:-100,marketCapSol:"999"});
  const list=page.locator(rows);
  await expect(list.locator("b")).toHaveText(["AB CD","TEST1"]);
  await expect(list.first().locator(".launch-token small")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(list.locator("img")).toHaveCount(0);
  await expect(list.first().locator(".launch-cap")).toHaveText("—");
  await expect(list.first().locator(".launch-buy")).toHaveText("—");
  const first=list.last();
  await expect(first.locator(".launch-cap")).toHaveText("28.12");
  await expect(first.locator(".launch-buy")).toHaveText("0.025");
  await expect(first.locator(".launch-site")).toHaveAttribute("href","https://pump.fun/coin/"+token.mint);
  await expect(first.locator(".launch-tx")).toHaveAttribute("href","https://explorer.solana.com/tx/"+token.signature);
  await first.locator(".launch-copy").click();
  expect(await page.evaluate(()=>window.copied)).toBe(token.mint);
  await expect(page.locator("#pump-chart")).toBeHidden();
  expect(await page.evaluate(key=>localStorage.getItem(key),storage)).not.toContain("untrusted");
  expect(source.metadata).toEqual([]);
  expect(source.errors).toEqual([]);
});

test("launch logos use bounded IPFS downloads, reuse the thumbnail and ignore arbitrary hosts",async({page})=>{
  const source=await fixture(page,true);
  const metadata="b"+"a".repeat(58),image="Qm"+"A".repeat(44),bad="b"+"c".repeat(58),large="b"+"d".repeat(58);
  const calls=[];
  await page.route(/^https:\/\/(ipfs\.filebase\.io|gateway\.pinata\.cloud)\/ipfs\//,route=>{
    const key=route.request().url().split("/").at(-1);
    calls.push(key);
    if(key===metadata && calls.length===1) return route.fulfill({status:429,body:""});
    if(key===metadata) return route.fulfill({json:{image:"ipfs://"+image}});
    if(key===image) return route.fulfill({path:"frontend/tickers/jup.png",contentType:"image/png"});
    if(key===bad) return route.fulfill({json:{image:"https://untrusted.example/"+image}});
    return route.fulfill({json:{image:"ipfs://Qm"+"B".repeat(44),description:"x".repeat(34000)}});
  });
  await page.goto(desktop);
  const socket=await source.ready();
  socket.send({...entry(1),uri:"https://ipfs.io/ipfs/"+metadata});
  const logo=page.locator(".launch-token .token-avatar.loaded img");
  await expect(logo).toHaveAttribute("src",/^data:image\/webp/);
  expect(await logo.evaluate(img=>img.naturalWidth)).toBe(64);
  await page.locator(".launch-token").click();
  await expect(page.locator("#pump-chart .token-avatar.loaded img")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(calls).toEqual([metadata,metadata,image]);
  socket.send({...entry(2),uri:"ipfs://"+bad});
  socket.send({...entry(3),uri:"ipfs://"+large});
  await expect.poll(()=>calls.length).toBe(5);
  await expect(page.locator(".launch-token .token-avatar")).toHaveCount(3);
  await expect(logo).toHaveCount(1);
  expect(source.metadata).toEqual([]);
  expect(calls.slice(3).sort()).toEqual([bad,large]);
  expect(source.errors).toEqual([]);
});

test("token opens its launch pool chart, copies the mint and links to the same token on Pump.fun",async({page})=>{
  const source=await fixture(page,true);
  const requests=[];
  await page.route(history+"**",route=>{
    requests.push(route.request().url());
    return route.fulfill({json:candles()});
  });
  await page.goto(desktop);
  const socket=await source.ready();
  socket.send({...entry(1),mint,bondingCurveKey:entry(2).mint});
  const token=page.locator(".launch-token");
  await expect(token).toBeVisible();
  expect(requests).toHaveLength(0);
  await token.click();
  const modal=page.getByRole("dialog",{name:/TEST1/});
  await expect(modal.getByText("Mint address copied")).toBeVisible();
  expect(await page.evaluate(()=>window.copied)).toBe(mint);
  await expect(modal.locator(".launch-address div")).toHaveText(mint);
  await expect(modal.locator(".launch-pool")).toHaveAttribute("href","https://www.geckoterminal.com/solana/pools/"+pool);
  for(const site of [page.locator(".launch-site"),modal.getByRole("link",{name:/Pump.fun/})]) {
    await expect(site).toHaveAttribute("href","https://pump.fun/coin/"+mint);
    await expect(site).toHaveAttribute("target","_blank");
    await expect(site).toHaveAttribute("rel","noopener noreferrer");
  }
  const chart=modal.getByRole("img",{name:"TEST1 / USD · 1m candles"});
  await expect(chart.locator(".tv-lightweight-charts")).toBeVisible();
  expect(requests).toEqual([history+"?aggregate=1&limit=120&currency=usd&token=base"]);
  await chart.press("End");
  await expect(modal.locator(".series-read")).toContainText("Vol 22 USD");
  await page.evaluate(()=>{window.copied="";});
  await modal.getByRole("button",{name:"Copy address"}).click();
  expect(await page.evaluate(()=>window.copied)).toBe(mint);
  await page.keyboard.press("Escape");
  await expect(token).toBeFocused();
  await expect(page.locator("#pump-chart canvas")).toHaveCount(0);
  await page.reload();
  await token.click();
  await expect(chart).toBeVisible();
  await modal.getByRole("button",{name:"GMGN"}).click();
  await expect(modal).toBeHidden();
  await expect(page.locator(".dex-chart input")).toHaveValue(mint);
  await expect(page.locator(".dex-chart iframe")).toHaveAttribute("src","https://www.gmgn.cc/kline/sol/"+mint+"?theme=dark&interval=15");
  expect(source.errors).toEqual([]);
});

test("a new token keeps its copy and site controls while waiting, rejects mismatched prices and can retry",async({page})=>{
  const source=await fixture(page,true);
  await page.route(history+"**",route=>route.fulfill({json:candles([])}));
  await page.setViewportSize({width:320,height:620});
  await page.goto(preview);
  const socket=await source.ready();
  socket.send({...entry(1),mint,name:"VeryLongName".repeat(9),symbol:"LONG".repeat(6)});
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error("Denied");};});
  await page.locator(".launch-token").click();
  const panel=page.locator("#pump-chart"),refresh=panel.getByRole("button",{name:"Refresh chart"});
  await expect(panel.getByText(/Waiting for the first candle/)).toBeVisible();
  await expect(panel.getByText(/Copy failed/)).toBeVisible();
  await expect(panel.locator(".launch-address div")).toHaveText(mint);
  await expect(panel.locator(".launch-actions a")).toHaveAttribute("href","https://pump.fun/coin/"+mint);
  await page.route(history+"**",route=>route.fulfill({json:candles(bars,entry(2).mint)}));
  await refresh.click();
  await expect(panel.getByText(/Chart unavailable/)).toBeVisible();
  await expect(panel.locator("canvas")).toHaveCount(0);
  await page.route(history+"**",route=>route.fulfill({json:candles(bars.slice(0,1))}));
  await refresh.click();
  await expect(panel.locator(".tv-lightweight-charts")).toBeVisible();
  for(const width of [320,390,1440]) {
    await page.setViewportSize({width,height:680});
    const result=await panel.evaluate(el=>{
      const controls=[...el.querySelectorAll(".launch-actions>*")].map(e=>e.getBoundingClientRect());
      return {overflow:el.scrollWidth-el.clientWidth,page:document.documentElement.scrollWidth-innerWidth,
        aligned:Math.abs(controls[0].y-controls[1].y)<=1,touch:controls.every(r=>r.height>=44)};
    });
    expect(result).toEqual({overflow:0,page:0,aligned:true,touch:true});
  }
  expect(source.errors).toEqual([]);
});

test("the chart refreshes only while open, keeping the last valid candles on rate limits",async({page})=>{
  const source=await fixture(page,true);
  let calls=0;
  await page.clock.install();
  await page.route(history+"**",route=>{
    calls++;
    if(calls>2) return route.fulfill({status:429});
    return route.fulfill({json:candles(bars.slice(-calls))});
  });
  await page.goto(desktop);
  const socket=await source.ready();
  socket.send({...entry(1),mint});
  await page.locator(".launch-token").click();
  const panel=page.locator("#pump-chart");
  await expect(panel.locator(".series-legend")).toContainText("1 candle");
  await page.clock.fastForward(61000);
  await expect(panel.locator(".series-legend")).toBeEmpty();
  await expect(panel.locator(".launch-last")).toContainText("16:01 UTC");
  await panel.getByRole("button",{name:"Refresh chart"}).click();
  await expect(panel.locator(".launch-message")).toContainText("Rate limited");
  await expect(panel.locator(".tv-lightweight-charts")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.clock.fastForward(61000);
  expect(calls).toBe(3);
  expect(source.errors).toEqual([]);
});

test("copies share one connection, can pause independently and release the feed after the last close",async({page})=>{
  const source=await fixture(page,true);
  await page.goto(desktop);
  const socket=await source.ready();
  socket.send(entry(1));
  await expect(page.locator(rows)).toHaveCount(1);
  await page.getByRole("button",{name:"Pause launch list"}).click();
  await page.locator(feed+" h3").click({button:"right"});
  await page.getByRole("menuitem",{name:"Duplicate area"}).click();
  const copies=page.locator(feed);
  await expect(copies).toHaveCount(2);
  socket.send(entry(2));
  await expect(copies.last().locator(".launch-row")).toHaveCount(2);
  await expect(copies.first().locator(".launch-row")).toHaveCount(1);
  await copies.first().getByRole("button",{name:"Resume launch list"}).click();
  await expect(copies.first().locator(".launch-row")).toHaveCount(2);
  expect(source.sockets).toHaveLength(1);
  await page.keyboard.press("Control+z");
  await expect(copies).toHaveCount(1);
  expect(socket.closed).toBe(false);
  await page.locator('[data-desk="right"]').click();
  await page.getByRole("menuitem",{name:"Empty area",exact:true}).click();
  await copies.getByRole("button",{name:"Pause launch list"}).click();
  await page.locator(".empty-area button").press("Control+Space");
  await expect.poll(()=>socket.closed).toBe(true);
  await page.keyboard.press("Escape");
  await expect(copies.locator(".launch-state")).toHaveText("Paused");
  await copies.getByRole("button",{name:"Resume launch list"}).click();
  const reopened=await source.ready(1);
  await page.locator("#desk-layouts").click();
  await page.locator('[data-layout="single"]').click();
  await expect.poll(()=>reopened.closed).toBe(true);
  await page.locator('[data-desk="undo"]').click();
  await source.ready(2);
  await expect(page.locator(rows)).toHaveCount(2);
  expect(source.errors).toEqual([]);
});

test("the feed reconnects, preserves focused rows and keeps only the latest 60 observations offline",async({page})=>{
  const source=await fixture(page,true);
  await page.goto(desktop);
  const socket=await source.ready();
  for(let i=1;i<=60;i++) socket.send(entry(i));
  await expect(page.locator(rows)).toHaveCount(60);
  const target=page.locator(rows+" .launch-token").filter({hasText:"New token 30"});
  await target.focus();
  const y=(await target.boundingBox()).y;
  await socket.disconnect();
  await expect(page.locator(".launch-state")).toHaveText("Reconnecting");
  const again=await source.ready(1);
  again.send(entry(60));
  again.send(entry(61));
  await expect(page.locator(rows+" b").first()).toHaveText("TEST61");
  await expect(page.locator(rows+" b").last()).toHaveText("TEST2");
  await expect(target).toBeFocused();
  expect((await target.boundingBox()).y).toBeCloseTo(y,0);
  await page.context().setOffline(true);
  await expect(page.locator(".launch-state")).toHaveText("Offline");
  await expect.poll(()=>again.closed).toBe(true);
  await page.reload();
  await expect(page.locator(rows)).toHaveCount(60);
  await expect(page.locator(rows+" b").first()).toHaveText("TEST61");
  expect(source.sockets).toHaveLength(2);
  expect(source.errors).toEqual([]);
});

test("launch list fits phone and narrow desktop panes and ignores malformed saved rows",async({page})=>{
  const source=await fixture(page,true);
  await page.addInitScript(storage=>localStorage.setItem(storage,JSON.stringify([null,{}, {mint:"bad"}])),storage);
  await page.setViewportSize({width:320,height:620});
  await page.goto(preview);
  const socket=await source.ready();
  await expect(page.locator(rows)).toHaveCount(0);
  socket.send({...entry(4),name:"Long".repeat(50),symbol:"LONGNAME".repeat(6),marketCapSol:123456789});
  await expect(page.locator(rows)).toHaveCount(1);
  async function fits() {
    const details=await page.locator(feed).evaluate(root=>({
      overflow:[root,...root.querySelectorAll(".launch-scroll,.launch-row,.bar")].map(e=>e.scrollWidth-e.clientWidth),
      controls:[...root.querySelectorAll("button,a")].filter(el=>el.offsetWidth).every(el=>el.offsetHeight>=44),
      page:document.documentElement.scrollWidth-innerWidth
    }));
    expect(details.overflow.every(n=>n===0)).toBe(true);
    expect(details.controls).toBe(true);
    expect(details.page).toBe(0);
  }
  for(const width of [320,390,1440]) {
    await page.setViewportSize({width,height:800});
    await fits();
  }
  await page.locator('[data-desk="right"]').click();
  await page.getByRole("menuitem",{name:"Empty area",exact:true}).click();
  await page.locator("main>.ui-splitter:visible").press("Home");
  expect((await page.locator(feed).boundingBox()).width).toBeLessThan(160);
  await fits();
  expect(source.sockets).toHaveLength(1);
  expect(source.errors).toEqual([]);
});
