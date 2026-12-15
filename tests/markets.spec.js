import {chromium,expect,test} from "@playwright/test";
import {createServer} from "node:http";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {candleFile,login,marketStore,putStored,send,sqliteFile,stored} from "./room-helpers.js";
import bs58 from "bs58";
import {tokens,periods,candlePeriods,allPeriods,day,historyGroups,aggregate,addTrade,recordTransaction,bucket,decodeSwaps,historyUrl,parseHistory,reconcile} from "../previews/candles.js";

const orca="whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const file=new URL("../frontend/room.html",import.meta.url).href;
const [jup,bonk,pyth]=tokens;

function swap(token,aToB,input,output) {
  const data=Buffer.alloc(121);
  data.writeBigUInt64BE(0xe1ca49af932ba096n);
  data.set(bs58.decode(token.pool),8);
  data[40]=Number(aToB);
  data.writeBigUInt64LE(BigInt(input),73);
  data.writeBigUInt64LE(BigInt(output),81);
  return "Program data: "+data.toString("base64");
}
const log=(...events)=>({err:null,signature:"example",
  logs:["Program "+orca+" invoke [1]",...events,"Program "+orca+" success"]});
const history=(token,period,close=.2,now=Date.now()/1000)=>{
  const time=bucket(now,period.seconds);
  const list=Array.from({length:period.count},(_,i)=>[time-i*period.seconds,close,close,close,close,1]);
  return {data:{attributes:{ohlcv_list:list}},meta:{base:{address:token.mint},quote:{address:usdc}}};
};

test("decodes Orca only, including inverse pools, token precision, CPI and failed swaps", {tag:"@acceptance"},()=>{
  const sell=swap(jup,true,10_000_000,2_000_000);
  const buy=swap(jup,false,3_000_000,10_000_000);
  const sold={side:"sell",amount:10,price:.2,volume:2},bought={side:"buy",amount:10,price:.3,volume:3};
  expect(decodeSwaps(jup,log(sell,buy))).toEqual([sold,bought]);
  expect(decodeSwaps(bonk,log(swap(bonk,true,100_000_000_000,2_000_000)))).toEqual([{side:"sell",amount:1_000_000,price:.000002,volume:2}]);
  expect(decodeSwaps(pyth,log(swap(pyth,true,1_000_000,25_000_000),swap(pyth,false,25_000_000,1_000_000))))
    .toEqual([{side:"buy",amount:25,price:.04,volume:1},{side:"sell",amount:25,price:.04,volume:1}]);
  expect(decodeSwaps(jup,log("Program other invoke [2]",sell,"Program other success",buy))).toEqual([bought]);
  expect(decodeSwaps(jup,log(sell,"Program router invoke [2]","Program "+orca+" invoke [3]",
    buy,"Program "+orca+" success","Program router failed: program error"))).toEqual([sold]);
  expect(decodeSwaps(jup,log(sell,"Program other success",buy))).toEqual([]);
  expect(decodeSwaps(jup,{err:null,logs:["Program "+orca+" invoke [1]",sell,"Log truncated"]})).toEqual([]);
  expect(decodeSwaps(pyth,log(sell))).toEqual([]);
  expect(decodeSwaps(jup,{...log(sell),err:{InstructionError:[1,1]}})).toEqual([]);
  expect(decodeSwaps(jup,log(sell.slice(0,30),swap(jup,false,0,10)))).toEqual([]);
  // A real Orca Traded event from JUP / USDC.
  const recorded="4cpJr5MroJYzrEPvZHvRUDdwHycqXQUHAMBlGtKCVzUjmQIcOrVUiACSNfZDsYrXcQAAAAAAAAAAcVcMPEgC2XEAAAAAAAAAAHLljgAAAAAAgUXSAgAAAAAAAAAAAAAAAAAAAAAAAAAAvAwAAAAAAADmAQAAAAAAAA==";
  expect(decodeSwaps(jup,log("Program data: "+recorded))[0].price).toBeCloseTo(.197842876,8);
});

test("all periods roll at UTC boundaries, reconcile history and retain new trades once", {tag:"@acceptance"},()=>{
  for(const p of allPeriods) {
    const time=bucket(Date.now()/1000,p.seconds);
    const bars=[];
    for (const price of [3,5,2,4]) addTrade(bars,p,time-1,{price,volume:10});
    addTrade(bars,p,time,{price:6,volume:8});
    expect(bars).toEqual([
      {time:time-p.seconds,open:3,high:5,low:2,close:4,volume:40},
      {time,open:6,high:6,low:6,close:6,volume:8}
    ]);
    const rest=parseHistory(history(jup,p),jup,p,time);
    expect(reconcile([],rest,p,0,time+p.seconds+2)).toHaveLength(p.count);
    const full=reconcile(bars,rest,p,time,time);
    expect(full).toHaveLength(p.count);
    expect(full.at(-1)).toMatchObject({open:.2,high:6,low:.2,close:6,volume:8});
    addTrade(full,p,time+p.seconds,{price:7,volume:2});
    expect(full).toHaveLength(p.count);
    expect(full.at(-1).time).toBe(time+p.seconds);
    expect(()=>parseHistory(history(jup,p),pyth,p,time)).toThrow();
    const invalid=history(jup,p);
    invalid.data.attributes.ohlcv_list[0][2]=-.1;
    expect(()=>parseHistory(invalid,jup,p,time)).toThrow();
  }
  expect(historyUrl(pyth,historyGroups[1])).toContain("token=quote");
  const merged=aggregate([
    {time:300,open:1,high:4,low:1,close:3,volume:12},
    {time:360,open:3,high:5,low:2,close:2,volume:10},
    {time:600,open:2,high:4,low:1,close:4,volume:7}
  ],periods[1]);
  expect(merged).toEqual([
    {time:300,open:1,high:5,low:1,close:2,volume:22},
    {time:600,open:2,high:4,low:1,close:4,volume:7}
  ]);
});

async function fixture(page,historyAge=0,editHistory) {
  const requests=[],sockets=[],rpc=[];
  let failed=false;
  await page.route("https://api.geckoterminal.com/**",async route=>{
    const url=route.request().url();
    for (const token of tokens) for (const period of historyGroups) {
      if (url===historyUrl(token,period)) {
        requests.push(token.sym+" "+period.seconds);
        if(failed) return route.fulfill({status:429,body:""});
        const at=await page.evaluate(()=>Date.now()/1000);
        const json=history(token,period,token===bonk ? .000002 : token===pyth ? .04 : .2,at-historyAge);
        editHistory?.(json.data.attributes.ohlcv_list,period,token);
        return route.fulfill({json});
      }
    }
    return route.abort();
  });
  const chain={rows:[],transactions:new Map(),times:new Map()};
  await page.route("https://solana-rpc.publicnode.com/**",async route=>{
    const {method,params,id}=route.request().postDataJSON();
    rpc.push([method,params]);
    const result=method==="getBlockTime"
      ? (chain.times.has(params[0]) ? chain.times.get(params[0]) : await page.evaluate(()=>Math.floor(Date.now()/1000)))
      :method==="getSignaturesForAddress"?chain.rows:chain.transactions.get(params[0])??null;
    await route.fulfill({json:{jsonrpc:"2.0",id,result:await result}});
  });
  await page.routeWebSocket(/^wss:\/\/(api\.mainnet-beta\.solana\.com|solana-rpc\.publicnode\.com)\//,ws=>{
    const client={ws,pools:[]};
    sockets.push(client);
    ws.onMessage(message=>{
      const {method,params,id}=JSON.parse(message);
      expect(method).toBe("logsSubscribe");
      expect(params).toEqual([{mentions:[tokens[id-1].pool]},{commitment:"confirmed"}]);
      client.pools.push(params[0].mentions[0]);
      ws.send(JSON.stringify({jsonrpc:"2.0",id,result:100+id}));
    });
  });
  return {requests,sockets,rpc,chain,fail:()=>{failed=true;},
    send(value,slot=1,subscription=101) {
      sockets.at(-1).ws.send(JSON.stringify({jsonrpc:"2.0",method:"logsNotification",
        params:{subscription,result:{context:{slot},value}}}));
    }};
}
test("real chart renders, deduplicates replays, reconnects and reopens SQLite offline", {tag:"@acceptance"}, async({page,context})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date(bucket(Date.now()/1000,900)*1000+180000));
  await page.goto(file);
  await expect.poll(()=>f.sockets[0]?.pools).toEqual(tokens.map(t=>t.pool));
  await expect(page.locator("#chart canvas").first()).toBeVisible();
  await expect(page.locator("#price")).toHaveText("0.20000");
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  const trade=log(swap(jup,true,10_000_000,3_000_000));
  f.send(trade);f.send(trade);
  await expect(page.locator("#market-status")).toContainText("Live");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#stats strong").last()).toHaveText("99");
  await f.sockets[0].ws.close();
  await expect(page.locator("#market-status")).not.toContainText("Live");
  await expect.poll(()=>f.sockets[1]?.pools).toEqual(tokens.map(t=>t.pool));
  f.send(trade);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"second"});
  await expect(page.locator("#stats strong").last()).toHaveText("103");
  await expect(page.locator("#price")).toHaveText("0.40000");
  await expect.poll(()=>page.evaluate(async()=>new Promise(resolve=>{
    const r=indexedDB.open("afterbell-markets");
    r.onsuccess=()=>{
      const q=r.result.transaction("files").objectStore("files").get("candles.sqlite");
      q.onsuccess=()=>resolve(new TextDecoder().decode(q.result?.slice(0,15)));
    };
  }))).toBe("SQLite format 3");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#market-status")).toContainText("Cached");
  await expect(page.locator("#price")).toHaveText("0.40000");
  await expect(page.locator("#stats strong").last()).toHaveText("103");
  await page.locator("#range").click();
  await page.getByRole("option",{name:"1 week",exact:true}).click();
  await expect(page.locator("#market-status")).toHaveText("Cached · 1h");
  await expect(page.locator("#price")).toHaveText("0.40000");
});
test("period and ticker changes select the correct pool, controls fit in the narrowest room", {tag:"@acceptance"}, async({page})=>{
  const f=await fixture(page);
  await page.setViewportSize({width:320,height:568});
  await page.goto("/room.html#markets");
  await page.locator('#rows [data-token="1"]').click();
  for(const p of [periods[3],periods[0],periods[1],day]) {
    await page.locator("#range").click();
    await page.getByRole("option",{name:p.label,exact:true}).click();

    await expect(page.locator("#price")).toHaveText("0.000002000");
    await expect(page.locator("#chart-empty")).toBeHidden();
    await expect(page.locator("#market-status")).toContainText("Snapshot");
  }
  expect(f.requests.filter(req=>req.startsWith("BONK")).sort()).toEqual(["BONK 60","BONK 900"]);
  for(const [width,height] of [[320,568],[568,320],[851,720],[1440,900]]) {
    await page.setViewportSize({width,height});
    await page.locator("#list-split").press("Home");
    await expect(page.locator("#market-status")).toBeInViewport({ratio:1});
    const overflow=await page.locator("main, .quote, .stats, .chart-tools, .bar, .market-row, #price")
      .evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth).map(e=>e.className||e.id));
    expect(overflow).toEqual([]);
  }
  await page.locator('#rows [data-token="2"]').click();
  await expect(page.locator("#price")).toHaveText("0.04000");
  await page.locator("#market-status").click();
  await expect(page.locator("#pool-link")).toHaveAttribute("href",new RegExp(pyth.pool));
  await page.locator("#retry-feed").click();
  await expect(page.locator("#data-dialog")).toBeHidden();
});
test("rate limits leave an empty chart and signed chat usable without invented prices",async({page})=>{
  const f=await fixture(page);
  f.fail();
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Unavailable");
  await expect(page.locator("#price")).toHaveText("—");
  await expect(page.locator("#chart-empty")).toHaveText("No price data");
  await page.locator("#composer input").fill("Still here");
  await page.locator("#insert-ticker").click();
  await page.locator("#ticker-panel button").first().click();
  await expect(page.locator("#composer input")).toHaveValue("Still here $JUP");
});

test("room chart and trends share the local library, resize and support keyboard inspection",async({page})=>{
  const f=await fixture(page);
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.setViewportSize({width:1440,height:900});
  await page.goto(file);
  const plot=page.locator("#chart");
  await expect(plot.locator(".tv-lightweight-charts")).toHaveCount(1);
  await expect(page.locator(".mini .tv-lightweight-charts")).toHaveCount(3);
  await expect(page.locator(".mini canvas").first()).toBeVisible();
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await expect(page.getByRole("link",{name:"Lightweight Charts by TradingView",exact:true})).toHaveAttribute("href","https://www.tradingview.com/");
  await expect(page.locator("#area-series-BTC .series-tools a")).toHaveAttribute("href","https://www.tradingview.com/chart/?symbol=BINANCE%3ABTCUSDT");
  await expect(page.locator("#area-series-FNG .series-id a")).toHaveAttribute("href","https://alternative.me/crypto/fear-and-greed-index/");
  await expect.poll(()=>f.sockets[0]?.pools.length).toBe(3);
  f.send(log(swap(jup,true,10_000_000,3_000_000)));
  await expect(page.locator("#price")).toHaveText("0.30000");
  const readout=page.locator("#chart-reading");
  await plot.press("Home");
  await expect(readout).toContainText("close 0.20000");
  await plot.press("End");
  await expect(readout).toContainText("close 0.30000");
  await expect(page.locator("#open-label")).toHaveText("Close");
  await plot.press("ArrowLeft");
  await expect(readout).toContainText("close 0.20000");
  await plot.press("0");
  await expect(readout).toBeEmpty();
  await expect(page.locator("#open-label")).toHaveText("Open");
  await page.locator("#chat-split").press("End");
  await expect.poll(()=>plot.evaluate(el=>Math.abs(el.clientWidth-el.firstElementChild.clientWidth))).toBeLessThanOrEqual(1);
  await page.locator('#rows [data-token="2"]').click();
  await expect(plot).toHaveAttribute("aria-label",/PYTH/);
  await expect(plot.locator(".tv-lightweight-charts")).toHaveCount(1);
  await expect(readout).toBeEmpty();
  expect(errors).toEqual([]);
});

test("out-of-order swaps correct the original OHLCV bucket without moving the current quote backwards", {tag:"@acceptance"},()=>{
  for (const period of allPeriods) {
    const start=bucket(Date.now()/1000,period.seconds);
    const s={bars:[],period};
    const record=(slot,time,prices,index=0)=>recordTransaction(s,{slot,time,index,
      swaps:prices.map(price=>({price,volume:price*2}))},start+200);
    record(20,start,[3,4]);
    record(40,start+period.seconds,[8]);
    const original=s.bars;
    record(30,start+1,[7,2,5]);
    record(10,start,[1]);
    expect(s.bars).not.toBe(original);
    expect(s.bars[0]).toMatchObject({open:1,high:7,low:1,close:5,volume:44});
    expect(s.bars[1]).toMatchObject({open:8,high:8,low:8,close:8,volume:16});
    expect(s.latest.slot).toBe(40);
    record(40,start+period.seconds,[6,9],2);
    record(40,start+period.seconds,[5],1);
    expect(s.bars[1]).toMatchObject({open:8,high:9,low:5,close:9,volume:56});
    expect(s.latest.index).toBe(2);
    record(1,start-period.seconds*period.count,[100]);
    expect(s.bars).toHaveLength(2);
    for(const value of [NaN,Infinity,-1,0]) {
      expect(addTrade(s.bars,period,start,{price:value,volume:1})).toBe(false);
      expect(addTrade(s.bars,period,start,{price:1,volume:value})).toBe(false);
    }
  }
});

test("uses Solana block time across midnight and shares a lookup for same-slot fills",async({page})=>{
  const f=await fixture(page);
  const midnight=Date.UTC(2026,11,12)/1000;
  await page.clock.setFixedTime(new Date((midnight-10)*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await page.clock.setFixedTime(new Date((midnight+5)*1000));
  f.chain.times.set(1234,midnight+1);
  f.chain.times.set(1233,midnight-1);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"after"},1234);
  await expect(page.locator("#price")).toHaveText("0.40000");
  f.send({...log(swap(jup,true,10_000_000,5_000_000)),signature:"after2"},1234);
  await expect(page.locator("#price")).toHaveText("0.50000");
  f.send({...log(swap(jup,true,10_000_000,3_000_000)),signature:"before"},1233);
  await expect(page.locator("#stats strong").last()).toHaveText("107");
  await expect(page.locator("#price")).toHaveText("0.50000");
  await page.locator("#chart").press("End");
  await expect(page.locator("#chart-reading")).toContainText("2026-12-12 00:00 UTC. Open 0.40000");
  await expect(page.locator("#chart-reading")).toContainText("volume 9 USDC");
  await page.locator("#chart").press("ArrowLeft");
  await expect(page.locator("#chart-reading")).toContainText("2026-12-11 23:45 UTC");
  await expect(page.locator("#chart-reading")).toContainText("close 0.30000, volume 4 USDC");
  expect(f.rpc.filter(([method])=>method==="getBlockTime")).toEqual([["getBlockTime",[1234]],["getBlockTime",[1233]]]);
});

function includeRpcTrade(f,signature,slot,blockTime,events,overrides={}) {
  f.chain.rows.unshift({signature,slot,blockTime,err:null,confirmationStatus:"confirmed"});
  f.chain.transactions.set(signature,{transaction:{signatures:[signature]},slot,blockTime,
    meta:{err:null,logMessages:log(...events).logs},...overrides});
}

test("Trades links individual swaps to the correct TradingView candle and persists their order offline", {tag:"@acceptance"},async({page,context})=>{
  const f=await fixture(page);
  const midnight=Date.UTC(2026,11,12)/1000;
  await page.clock.setFixedTime(new Date((midnight-30)*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await page.locator("#trades-toggle").click();
  await expect(page.locator("#trade-empty")).toContainText("Waiting for confirmed JUP");
  await page.clock.setFixedTime(new Date((midnight+2)*1000));
  f.chain.times.set(201,midnight+1);
  f.chain.times.set(200,midnight-1);
  const pair={...log(swap(jup,true,10_000_000,2_000_000),swap(jup,false,3_000_000,10_000_000)),signature:"pair"};
  f.send(pair,201);
  f.send(pair,201);
  f.send({...log(swap(jup,false,4_000_000,10_000_000)),signature:"older"},200);
  const trades=page.locator(".trade-row");
  await expect(trades).toHaveCount(3);
  await expect(trades.nth(0).locator("button")).toHaveAccessibleName(/Buy 10 JUP at 0.30000 USDC · Total 3 USDC/);
  await expect(trades.nth(1).locator("button")).toHaveAccessibleName(/Sell 10 JUP at 0.20000 USDC · Total 2 USDC/);
  await expect(trades.nth(2).locator("a")).toHaveAttribute("href","https://explorer.solana.com/tx/older");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#stats strong").last()).toHaveText("104");
  await trades.nth(2).locator("button").click();
  await expect(page.locator("#chart")).toBeFocused();
  await expect(page.locator("#chart-reading")).toContainText("2026-12-11 23:45 UTC");
  await expect(page.locator("#chart-reading")).toContainText("close 0.40000, volume 5 USDC");
  await trades.first().locator("button").press("Enter");
  await expect(page.locator("#chart-reading")).toContainText("2026-12-12 00:00 UTC. Open 0.20000");
  await expect(page.locator("#chart-reading")).toContainText("close 0.30000, volume 5 USDC");
  await expect.poll(async()=>{
    const db=await sqliteFile(page,candleFile);
    try {return db.exec("SELECT COUNT(*) FROM swap_events")[0].values[0][0];} finally {db.close();}
  }).toBe(3);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#market-status")).toContainText("Cached");
  await page.locator("#trades-toggle").click();
  await expect(trades).toHaveCount(3);
  await expect(trades.nth(0)).toContainText("Buy");
  await expect(trades.nth(1)).toContainText("Sell");
  await expect(trades.nth(2)).toContainText("Buy");
  await expect(page.locator("#stats strong").last()).toHaveText("104");
  // Simulate the earlier schema. Existing receipts still open, but there
  // was no side column or record of the first swap of a multi-swap tx.
  const legacy=await sqliteFile(page,candleFile);
  legacy.run("DROP TABLE swap_events");
  await putStored(page,candleFile,Buffer.from(legacy.export()));
  legacy.close();
  await page.reload();
  await expect(page.locator("#market-status")).toContainText("Cached");
  await page.locator("#trades-toggle").click();
  await expect(trades).toHaveCount(2);
  await expect(trades.first().locator("button")).toHaveAccessibleName(/^Swap 10 JUP at 0.30000 USDC/);
  await expect(page.locator("#price")).toHaveText("0.30000");
});

test("recent trades stay scoped to their pool, fit the smallest panels and preserve keyboard focus",async({page})=>{
  const f=await fixture(page);
  await page.goto("/room.html#markets");
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  f.send(log(swap(jup,true,10_000_000,3_000_000)),300);
  f.send(log(swap(bonk,true,100_000_000_000,2_000_000)),300,102);
  await page.locator('#rows [data-token="1"]').click();
  await page.locator("#trades-toggle").click();
  const trades=page.locator(".trade-row");
  await expect(trades).toHaveCount(1);
  await expect(trades.first().locator("button")).toHaveAccessibleName(/^Sell 1,000,000 BONK at 0.000002000/);
  await trades.first().locator("a").focus();
  f.send({...log(swap(bonk,false,1_000,36_800_338)),signature:"other"},301,102);
  await expect(trades).toHaveCount(2);
  await expect(trades.first().locator("button")).toHaveAccessibleName(/^Buy 368.00338 BONK/);
  await expect(trades.nth(1).locator("a")).toBeFocused();
  for (const [width,height] of [[1440,900],[851,720],[390,844],[320,568],[568,320]]) {
    await page.setViewportSize({width,height});
    if (width===568) await page.locator("#list-split").press("End");
    const overflow=await page.locator("body,main,#market,.market-heading,.widget-actions,#trade-panel,#trade-labels,#trade-list,.trade-fields,.trade-row")
      .evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth).map(e=>e.id||e.className));
    expect(overflow).toEqual([]);
    expect(await page.locator(".trade-row:first-child").evaluate(el=>{
      const [a,b]=[...el.children].map(n=>n.getBoundingClientRect());
      const prices=el.querySelectorAll(".trade-fields>span");
      return Math.abs(a.top-b.top)<=1 && a.height>=44 && b.height>=44 && a.right<=b.left &&
        prices[1].offsetHeight<22 && prices[2].offsetHeight<22;
    })).toBe(true);
  }
  await page.locator("#trades-toggle").click();
  await page.locator('#rows [data-token="0"]').click();
  await page.locator("#trades-toggle").click();
  await expect(trades).toHaveCount(1);
  await expect(trades.first().locator("button")).toHaveAccessibleName(/^Sell 10 JUP/);
});

test("a quiet pool shows the date of older trades without overwriting prices or replaying historical volume",async({page})=>{
  const f=await fixture(page);
  const time=Date.UTC(2026,11,12,18,40)/1000;
  await page.clock.setFixedTime(new Date(time*1000));
  includeRpcTrade(f,"old",90,time-86400,[swap(jup,true,10_000_000,4_000_000)]);
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await page.locator("#trades-toggle").click();
  await expect(page.locator(".trade-row time")).toContainText("12-11");
  await expect(page.locator(".trade-row button")).toBeDisabled();
  await expect(page.locator(".trade-row a")).toHaveAttribute("href",/\/old$/);
  await expect(page.locator("#price")).toHaveText("0.20000");
  await expect(page.locator("#stats strong").last()).toHaveText("96");
  await expect(page.locator("#market-status")).toContainText("Snapshot");
});

test("the trade list caps visible events without losing volume or focus while scrolling",async({page})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date(Date.UTC(2026,11,12,18,40)));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await page.locator("#trades-toggle").click();
  const trade=swap(jup,true,10_000_000,2_000_000);
  f.send(log(...Array(50).fill(trade)),501);
  const rows=page.locator(".trade-row");
  await expect(rows).toHaveCount(50);
  const link=page.locator('.trade-row a[aria-label$="Swap 30"]');
  await link.focus();
  const y=(await link.boundingBox()).y;
  f.send({...log(trade),signature:"extra"},502);
  await expect(rows.first().locator("a")).toHaveAttribute("href",/\/extra$/);
  await expect(rows).toHaveCount(50);
  await expect(link).toBeFocused();
  expect(Math.abs((await link.boundingBox()).y-y)).toBeLessThanOrEqual(1);
  await expect(page.locator("#stats strong").last()).toHaveText("198");
});

test("a block time delivered after disconnect cannot relabel the feed Live",async({page})=>{
  const f=await fixture(page);
  const time=Date.UTC(2026,11,12,18,40)/1000;
  await page.clock.setFixedTime(new Date(time*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  let finish;
  f.chain.times.set(82,new Promise(resolve=>{finish=resolve;}));
  f.send(log(swap(jup,true,10_000_000,3_000_000)),82);
  await expect.poll(()=>f.rpc.some(([method])=>method==="getBlockTime")).toBe(true);
  await f.sockets[0].ws.close();
  await expect.poll(()=>f.sockets[1]?.pools.length).toBe(3);
  finish(time);
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#market-status")).not.toContainText("Live");
  f.send({...log(swap(jup,true,10_000_000,5_000_000)),signature:"new"},84);
  await expect(page.locator("#market-status")).toContainText("Live");
  includeRpcTrade(f,"missed",83,time+1,[swap(jup,true,10_000_000,4_000_000)]);
  await page.clock.setFixedTime(new Date((time+5)*1000));
  await page.locator("#trades-toggle").click();
  await expect(page.locator(".trade-row")).toHaveCount(3,{timeout:9000});
  await expect(page.locator(".trade-row").nth(1).locator("a")).toHaveAttribute("href",/\/missed$/);
  await expect(page.locator("#price")).toHaveText("0.50000");
  await expect(page.locator("#stats strong").last()).toHaveText("108");
});

test("selecting another pool starts its own recovery while the old RPC is still pending",async({page})=>{
  const f=await fixture(page);
  let finish;
  f.chain.rows=new Promise(resolve=>{finish=resolve;});
  await page.goto(file);
  await expect.poll(()=>f.rpc.some(([m,args])=>m==="getSignaturesForAddress" && args[0]===jup.pool)).toBe(true);
  f.chain.rows=[];
  includeRpcTrade(f,"inverse",401,Math.floor(Date.now()/1000),[swap(pyth,true,1_000_000,25_000_000)]);
  await page.locator('#rows [data-token="2"]').click();
  await expect(page.locator("#market-status")).toContainText("Recent");
  finish([]);
  await page.locator("#trades-toggle").click();
  await expect(page.locator(".trade-row button")).toHaveAccessibleName(/^Buy 25 PYTH at 0.04000/);
});

test("silent socket recovers confirmed transactions and replays from either transport count once", {tag:"@acceptance"}, async({page})=>{
  const f=await fixture(page);
  const time=Date.UTC(2026,11,12,18,40)/1000;
  await page.clock.setFixedTime(new Date(time*1000));
  await page.setViewportSize({width:320,height:568});
  await page.goto("/room.html#markets");
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  const event=swap(jup,true,10_000_000,3_000_000);
  includeRpcTrade(f,"recovered",100,time+2,[event]);
  includeRpcTrade(f,"failed",101,time+3,[event],{meta:{err:{InstructionError:[1,1]},logMessages:log(event).logs}});
  includeRpcTrade(f,"wrong",102,time+4,[event],{transaction:{signatures:["different"]}});
  includeRpcTrade(f,"wrongPool",103,time+4,[swap(pyth,true,10_000_000,2_000_000)]);
  await page.clock.setFixedTime(new Date((time+6)*1000));
  await page.locator("#market-status").click();
  await page.locator("#retry-feed").click();
  await expect(page.locator("#market-status")).toContainText("Recent");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#stats strong").last()).toHaveText("99");
  await page.locator("#market-status").click();
  await expect(page.locator("#swap-link")).toHaveAttribute("href","https://explorer.solana.com/tx/recovered");
  await expect(page.locator("#swap-time")).toContainText("18:40:02 UTC · Slot 100");
  await expect(page.locator("#swap-price")).toContainText("10 JUP");
  expect(await page.locator("#data-dialog").evaluate(el=>el.scrollWidth-el.clientWidth)).toEqual(0);
  await expect.poll(()=>f.rpc.filter(([m])=>m==="getTransaction").length).toBe(4);
  expect(f.rpc.find(([m])=>m==="getTransaction")[1][1]).toMatchObject({maxSupportedTransactionVersion:1,commitment:"confirmed"});
  await page.locator("#data-dialog [data-close]").click();
  f.send({...log(event),signature:"recovered"},100);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"next"},104);
  await expect(page.locator("#market-status")).toContainText("Live");
  await expect(page.locator("#price")).toHaveText("0.40000");
  await expect(page.locator("#stats strong").last()).toHaveText("103");
  await page.locator('#rows [data-token="1"]').click();
  await page.locator("#market-status").click();
  await expect(page.locator("#data-swap")).toBeHidden();
});

test("an unknown block time never invents a candle from arrival time",async({page})=>{
  const f=await fixture(page);
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  f.chain.times.set(80,null);
  f.send(log(swap(jup,true,10_000_000,6_000_000)),80);
  await expect.poll(()=>f.rpc.some(([m])=>m==="getBlockTime")).toBe(true);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"valid"},81);
  await expect(page.locator("#price")).toHaveText("0.40000");
  await expect(page.locator("#stats strong").last()).toHaveText("100");
});

test("an inactive pool keeps its actual candles and resumes at the first confirmed swap",async({page})=>{
  const f=await fixture(page,900);
  const time=Date.UTC(2026,11,12,18,40)/1000;
  await page.clock.setFixedTime(new Date(time*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toHaveText("Delayed · 15m");
  await expect(page.locator("#price")).toHaveText("0.20000");
  await expect(page.locator("#move")).toHaveText("— · 24h");
  await expect(page.locator("#stats strong").last()).toHaveText("95");
  await page.locator("#market-status").click();
  await expect(page.locator("#data-time")).toContainText("18:15 UTC");
  await page.locator("#data-dialog [data-close]").click();
  f.send(log(swap(jup,true,10_000_000,3_000_000)),200);
  await expect(page.locator("#market-status")).toHaveText("Live · 15m");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#stats strong").last()).toHaveText("98");
  await page.locator("#chart").press("End");
  await expect(page.locator("#chart-reading")).toContainText("18:30 UTC. Open 0.30000");
  await expect(page.locator("#chart-reading")).toContainText("volume 3 USDC");
});

test("later history may already include a recovered trade",()=>{
  const time=Date.UTC(2026,11,12,18,30)/1000;
  for (const volume of [1,4]) {
    const first={time,open:1,high:1,low:1,close:1,volume:1};
    const series={period:day,coveredBefore:time,snapshotStart:time+6,
      bars:reconcile([first],[{...first,volume}],day,0,time+6)};
    recordTransaction(series,{time:time+2,slot:10,index:0,swaps:[{price:2,volume:3}]},time+7);
    expect(series.bars[0]).toMatchObject({open:1,high:2,low:1,close:2,volume:4});
    recordTransaction(series,{time:time+8,slot:11,index:1,swaps:[{price:3,volume:2}]},time+8);
    expect(series.bars[0]).toMatchObject({open:1,high:3,low:1,close:3,volume:6});
  }
});

test("a lagging snapshot within the live window preserves each candle's own fill",()=>{
  const start=Date.UTC(2026,11,12,18,40)/1000;
  const period=periods[0], series={period,bars:[]};
  for (const [delta,price] of [[-1,2],[1,3]]) {
    recordTransaction(series,{time:start+delta,slot:50+delta,index:1,swaps:[{price,volume:12}]},start+2);
  }
  const history=series.bars.map(({time})=>({time,open:1,close:1,high:1,low:1,volume:5}));
  const merged=reconcile(series.bars,history,period,series.latest.time,start+75);
  expect(merged.map(b=>[b.close,b.volume])).toEqual([[2,12],[3,12]]);
  const settled=reconcile(merged,history,period,series.latest.time,start+90);
  expect(settled.map(b=>b.close)).toEqual([1,3]);
});

const monday=Date.UTC(2026,11,14)/1000;
const utc=time=>new Date(time*1000).toISOString().slice(0,16).replace("T"," ")+" UTC";
async function pickPeriod(page,name) {
  await page.locator("#range").click();
  await page.getByRole("option",{name,exact:true}).click();
  await expect(page.locator("#range")).toHaveText(name);
}

test("each range has the expected first and last UTC candle, return and USDC volume", {tag:"@acceptance"}, async({page})=>{
  // Deliberately different opens for all four windows sharing two responses.
  const f=await fixture(page,0,(rows,group)=>{
    for (const p of group.periods) {
      const row=rows[(p.count-1)*p.seconds/group.seconds];
      const open=({"1h":.5,"4h":1.25,"24h":1,"7d":.8})[p.range]*row[4];
      row[1]=open;
      row[2]=Math.max(open,row[4]);
      row[3]=Math.min(open,row[4]);
    }
  });
  await page.clock.setFixedTime(new Date(monday*1000));
  await page.goto(file);
  await expect(page.locator("#range")).toHaveText("1 day");
  const plot=page.locator("#chart"),reading=page.locator("#chart-reading");
  for(const [label,count,seconds,step,move,volume] of [
    ["1 hour",60,60,"1m","+100.00% · 1h",60],
    ["4 hours",48,300,"5m","-20.00% · 4h",236],
    ["1 day",96,900,"15m","+0.00% · 24h",96],
    ["1 week",168,3600,"1h","+25.00% · 7d",669]
  ]) {
    await pickPeriod(page,label);
    await expect(page.locator("#move")).toHaveText(move);
    await expect(page.locator("#market-status")).toHaveText("Snapshot · "+step);
    await expect(page.locator("#data-range")).toContainText(count+" of "+count+" candles");
    await expect(page.locator("#stats strong").last()).toHaveText(String(volume));
    await expect(page.locator('#rows [data-token="0"]')).toContainText("+0.00%");
    await plot.press("Home");
    await expect(reading).toContainText(utc(monday-(count-1)*seconds));
    await plot.press("End");
    await expect(reading).toContainText(utc(monday));
    await plot.press("ArrowLeft");
    await expect(reading).toContainText(utc(monday-seconds));
  }
  expect(f.requests.filter(q=>q.startsWith("JUP")).sort()).toEqual(["JUP 60","JUP 900"]);
  await page.locator('#rows [data-token="1"]').click();
  await expect(page.locator("#range")).toHaveText("1 week");
  await expect(plot).toHaveAttribute("aria-label",/BONK.*7d range.*1h candles/);
  await pickPeriod(page,"4 hours");
  await page.reload();
  await expect(page.locator("#range")).toHaveText("4 hours");
  await expect(page.locator("#pair")).toHaveText("BONK / USDC");
  await expect(page.locator("#move")).toHaveText("-20.00% · 4h");
});

test("weekly candles start on Monday UTC and aggregate all seven days",()=>{
  const weekly=candlePeriods[3],step=86400;
  expect(bucket(monday-1,weekly.seconds)).toBe(monday-7*step);
  expect(bucket(monday,weekly.seconds)).toBe(monday);
  const bars=Array.from({length:8},(_,i)=>({time:monday+(i-7)*step,open:10+i,high:13+i,low:9+i,close:12+i,volume:i+1}));
  expect(aggregate(bars,weekly)).toEqual([
    {time:monday-7*step,open:10,high:19,low:9,close:18,volume:28},
    {time:monday,open:17,high:20,low:16,close:19,volume:8}
  ]);
  expect(historyUrl(jup,historyGroups[2])).toContain("/ohlcv/hour?aggregate=4&limit=180");
  expect(historyUrl(jup,historyGroups[3])).toContain("/ohlcv/day?aggregate=1&limit=182");
});

test("larger candle intervals preserve live prices across lazy history, keyboard selection and offline reload", {tag:"@acceptance"}, async({page,context})=>{
  const f=await fixture(page);
  await page.setViewportSize({width:320,height:568});
  await page.clock.setFixedTime(new Date((monday+20)*1000));
  await page.goto(file+"#markets");
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  f.send(log(swap(jup,true,10_000_000,3_000_000)));
  await expect(page.locator("#price")).toHaveText("0.30000");
  for (const [name,count,range] of [["1h",168,"7d"],["4h",180,"30d"],["1d",90,"90d"],["1w",26,"26w"]]) {
    await pickPeriod(page,name+" candles");
    await expect(page.locator("#data-range")).toHaveText(range+" range · "+count+" of "+count+" candles · "+name+" each");
    await expect(page.locator("#move")).toHaveText("+50.00% · "+range);
    await expect(page.locator("#price")).toHaveText("0.30000");
    await expect(page.locator("#market-status")).toHaveText("Live");
    await expect(page.locator("#chart-empty")).toBeHidden();
    const overflow=await page.locator(".chart-tools,#range span").evaluateAll(nodes=>nodes.some(n=>n.scrollWidth>n.clientWidth));
    expect(overflow).toBe(false);
  }
  expect(f.requests.filter(q=>q.startsWith("JUP")).sort()).toEqual(["JUP 14400","JUP 60","JUP 86400","JUP 900"]);
  const range=page.locator("#range");
  await range.click();
  await expect(page.getByRole("group",{name:"Interval"}).getByRole("option",{selected:true})).toHaveText("1w candles");
  await expect(page.getByRole("listbox")).toBeInViewport({ratio:1});
  await range.press("ArrowLeft");
  await range.press("Home");
  await range.press("Enter");
  await expect(range).toHaveText("1 hour");
  await range.click();
  await range.press("ArrowRight");
  await range.press("End");
  await range.press("Enter");
  await expect(range).toHaveText("1w candles");
  await context.setOffline(true);
  await page.reload();
  await expect(range).toHaveText("1w candles");
  await expect(page.locator("#market-status")).toHaveText("Cached");
  await expect(page.locator("#data-range")).toContainText("26 of 26 candles");
  await expect(page.locator("#price")).toHaveText("0.30000");
  for(const p of periods) {
    await pickPeriod(page,p.label);
    await expect(page.locator("#market-status")).toContainText("Cached");
    await expect(page.locator("#data-range")).toContainText(p.count+" of "+p.count+" candles");
    await expect(page.locator("#price")).toHaveText("0.30000");
  }
});

test("missing daily history falls back to complete shorter bars and keeps partial returns blank",async({page})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date((monday+20)*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await pickPeriod(page,"4h candles");
  await expect(page.locator("#data-range")).toContainText("180 of 180");
  f.fail();
  await pickPeriod(page,"1d candles");
  await expect(page.locator("#market-status")).toHaveText("Partial");
  // 180 four-hour bars include five at the start without that day's open.
  await expect(page.locator("#data-range")).toContainText("30 of 90");
  await expect(page.locator("#stats strong").last()).toHaveText("175");
  await expect(page.locator("#move")).toHaveText("— · 90d");
  await pickPeriod(page,"1w candles");
  await expect(page.locator("#data-range")).toContainText("5 of 26");
  await expect(page.locator("#stats strong").last()).toHaveText("169");
  await expect(page.locator("#move")).toHaveText("— · 26w");
  await page.locator("#chart").press("Home");
  await expect(page.locator("#chart-reading")).toContainText(utc(monday-28*86400));
  await page.locator("#chart").press("End");
  await expect(page.locator("#chart-reading")).toContainText(utc(monday));
});

async function savedClose(page,token,seconds) {
  const db=await sqliteFile(page,candleFile);
  try {
    return db.exec("SELECT close FROM candles WHERE pool=? AND seconds=? ORDER BY time DESC LIMIT 1",
      [token.pool,seconds])[0]?.values[0][0];
  } finally {db.close();}
}

test("a damaged market file restores the previous valid SQLite snapshot offline",async({page,context})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date((monday+20)*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  f.send(log(swap(jup,true,10_000_000,3_000_000)),510);
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.3);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"new"},511);
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.4);
  await context.setOffline(true);
  await putStored(page,candleFile,Buffer.from("incomplete market cache"));
  await page.reload();
  await expect(page.locator("#market-status")).toContainText("Cached");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#data-storage")).toContainText("previous SQLite snapshot");
  await expect(page.locator("#swap-time")).toContainText("Slot 510");
});

// A new Chromium process must load the room even after the static server exits.
// Only market traffic is mocked. The actual page, service worker and on-disk
// SQLite stores survive the restart in a temporary browser profile.
test("cold restart without the web server restores signed chat, ticker, candles and fill deduplication", {tag:"@acceptance"}, async()=>{
  test.setTimeout(60000);
  const root=new URL("../frontend/",import.meta.url);
  const html=await readFile(new URL("room.html",root));
  const worker=await readFile(new URL("room-sw.js",root));
  const server=createServer((req,res)=>{
    if (req.url==="/room.html") res.writeHead(200,{"content-type":"text/html; charset=utf-8"}).end(html);
    else if(req.url==="/room-sw.js") res.writeHead(200,{"content-type":"text/javascript"}).end(worker);
    else res.writeHead(404).end();
  });
  const dir=await mkdtemp(join(tmpdir(),"afterbell-test-"));
  const stop=()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  let context;
  const event={...log(swap(bonk,true,100_000_000_000,3_000_000)),signature:"cached-trade"};
  const clock=new Date((monday+20)*1000);
  try {
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const url="http://127.0.0.1:"+server.address().port+"/room.html#markets";
    context=await chromium.launchPersistentContext(dir);
    const page=context.pages()[0];
    const f=await fixture(page);
    await page.clock.setFixedTime(clock);
    await page.goto(url);
    await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await page.locator('#rows [data-token="1"]').click();
    await pickPeriod(page,"4 hours");
    await expect(page.locator("#market-status")).toHaveText("Snapshot · 5m");
    f.send(event,800,102);
    await expect(page.locator("#price")).toHaveText("0.000003000");
    await expect(page.locator("#stats strong").last()).toHaveText("239");
    await login(page);
    await send(page,"Signed before shutdown");
    await expect.poll(()=>savedClose(page,bonk,300)).toBe(.000003);
    await context.close();
    context=null;
    await stop();

    context=await chromium.launchPersistentContext(dir,{offline:true});
    const offline=context.pages()[0];
    const back=await fixture(offline);
    await offline.clock.setFixedTime(clock);
    const response=await offline.goto(url);
    expect(response.fromServiceWorker()).toBe(true);
    await expect(offline.locator("#pair")).toHaveText("BONK / USDC");
    await expect(offline.locator("#range")).toHaveText("4 hours");
    await expect(offline.locator("#market-status")).toHaveText("Cached · 5m");
    await expect(offline.locator("#swap-link")).toHaveAttribute("href",/tx\/cached-trade$/);
    await expect(offline.locator("#price")).toHaveText("0.000003000");
    await expect(offline.locator("#stats strong").last()).toHaveText("239");
    await expect(offline.getByText("Signed before shutdown")).toHaveCount(0);
    await login(offline,"unlock");
    await expect(offline.getByText("Signed before shutdown")).toBeVisible();
    await expect(offline.locator("#count")).toContainText("998 / 1,000");
    await expect(offline.locator("#credits")).toHaveText("127 credits");
    await send(offline,"Signed while offline");
    await expect(offline.locator("#count")).toContainText("999 / 1,000");
    expect([...back.requests,...back.rpc,...back.sockets]).toHaveLength(0);
    await context.setOffline(false);
    await expect.poll(()=>back.sockets[0]?.pools.length).toBe(3);
    await expect(offline.locator("#market-status")).toHaveText("Snapshot · 5m");
    back.send(event,800,102);
    back.send({...log(swap(bonk,true,100_000_000_000,4_000_000)),signature:"next-trade"},801,102);
    await expect(offline.locator("#market-status")).toHaveText("Live · 5m");
    await expect(offline.locator("#stats strong").last()).toHaveText("243");
    await expect(offline.locator("#price")).toHaveText("0.000004000");
  } finally {
    if (context) await context.close();
    if (server.listening) await stop();
    await rm(dir,{recursive:true,force:true});
  }
});

test("widgets follow the selected chart, share live swaps and recover the same offline values",async({page,context})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date(bucket(Date.now()/1000,900)*1000+180000));
  await page.goto("/room.html#markets");
  await expect(page.locator("#price")).toHaveText("0.20000");
  await page.locator("#widget-switch").click();
  await page.locator("#widget-file").setInputFiles(fileURLToPath(new URL("../widget-starter/widget.json",import.meta.url)));
  await expect(page.locator("#widget-sample .widget-figure")).toContainText("0.20000");
  await page.locator("#widget-save").click();
  const grid=page.locator("#widget-grid");
  await expect(grid.locator(".widget-trend polyline")).toHaveCount(1);
  await expect(grid.locator(".widget-stats strong")).toHaveText(["0.20000","0.20000","96"]);
  const event=log(swap(jup,true,10_000_000,3_000_000));
  f.send(event);f.send(event);
  await expect(grid.locator(".widget-figure")).toContainText("0.30000+50.00%");
  await expect(grid.locator(".widget-stats strong")).toHaveText(["0.30000","0.20000","99"]);
  expect(f.sockets).toHaveLength(1);
  await context.setOffline(true);
  await page.reload();
  await expect(grid.locator(".widget-figure")).toContainText("0.30000+50.00%");
  await expect(grid.locator(".widget-meta").first()).toContainText("Cached");
  await page.locator("#widget-switch").click();
  await page.locator('#rows [data-token="1"]').click();
  await page.locator("#widget-switch").click();
  await expect(grid.locator(".widget-figure")).toContainText("0.000002000");
  await expect(grid.locator(".widget-meta").first()).toContainText("BONK");
});

test("an invalid candle in a structurally sound cache is quarantined and repaired offline",{tag:"@acceptance"},async({page,context})=>{
  const f=await fixture(page);
  await page.clock.setFixedTime(new Date((monday+20)*1000));
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  f.send(log(swap(jup,true,10_000_000,3_000_000)),520);
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.3);
  f.send({...log(swap(jup,true,10_000_000,4_000_000)),signature:"second"},521);
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.4);
  await context.setOffline(true);
  const db=await sqliteFile(page,candleFile);
  db.run("UPDATE candles SET high=-1 WHERE pool=? AND seconds=900",[jup.pool]);
  const corrupted=Buffer.from(db.export());db.close();
  await putStored(page,candleFile,corrupted);
  await page.reload();
  await expect(page.locator("#data-storage")).toContainText("previous SQLite snapshot");
  await expect(page.locator("#price")).toHaveText("0.30000");
  expect(await stored(page,[...marketStore,"candles.quarantine.sqlite"])).toEqual(corrupted);
  expect(await savedClose(page,jup,900)).toBe(.3);
  await page.reload();
  await expect(page.locator("#data-storage")).toContainText("SQLite cache on this device");
  await expect(page.locator("#swap-time")).toContainText("Slot 520");
});

test("two unreadable price snapshots are isolated and the next connection rebuilds only market data",async({page,context})=>{
  await fixture(page);
  await context.setOffline(true);
  await page.goto(file);
  await login(page);await send(page,"Keep my offline messages");
  const previous=[...marketStore,"candles.previous.sqlite"];
  const bad=Buffer.from("damaged market primary"),older=Buffer.from("damaged market snapshot");
  await putStored(page,candleFile,bad);
  await putStored(page,previous,older);
  await page.reload();
  await expect(page.locator("#data-storage")).toContainText("Market cache damaged");
  await expect(page.locator("#market-status")).toContainText("Offline");
  expect(await stored(page,[...marketStore,"candles.quarantine.sqlite"])).toEqual(bad);
  expect(await stored(page,[...marketStore,"candles.previous.quarantine.sqlite"])).toEqual(older);
  await login(page,"unlock");
  await expect(page.getByText("Keep my offline messages")).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await expect(page.locator("#data-storage")).toContainText("rebuilt");
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.2);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#market-status")).toContainText("Cached");
  await expect(page.locator("#price")).toHaveText("0.20000");
  await login(page,"unlock");
  await expect(page.getByText("Keep my offline messages")).toBeVisible();
});

test("Refresh retries a failed SQLite transaction without duplicating a fill",async({page,context})=>{
  const f=await fixture(page);
  await page.goto(file);
  await expect(page.locator("#market-status")).toContainText("Snapshot");
  await expect.poll(async()=>!!await stored(page,candleFile)).toBe(true);
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.2);
  await expect.poll(()=>f.sockets[0]?.pools.length).toBe(3);
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key) {
      if (key==="candles.sqlite") {
        IDBObjectStore.prototype.put=put;
        throw new DOMException("Full","QuotaExceededError");
      }
      return put.call(this,value,key);
    };
  });
  f.send(log(swap(jup,true,10_000_000,3_000_000)),530);
  await expect(page.locator("#price")).toHaveText("0.30000");
  await expect(page.locator("#data-storage")).toContainText("Could not save prices");
  expect(await savedClose(page,jup,900)).toBe(.2);
  await context.setOffline(true);
  await page.locator("#market-status").click();
  await page.locator("#retry-feed").click();
  await expect(page.locator("#data-storage")).toContainText("SQLite cache on this device");
  await expect.poll(()=>savedClose(page,jup,900)).toBe(.3);
  await page.reload();
  await expect(page.locator("#swap-time")).toContainText("Slot 530");
  const db=await sqliteFile(page,candleFile);
  expect(db.exec("SELECT COUNT(*) FROM fills")[0].values).toEqual([[1]]);
  db.close();
});

test("pinned pair charts keep their range and cursor, reuse one feed and recover from SQLite",async({page,context})=>{
  const f=await fixture(page);
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  await page.setViewportSize({width:1540,height:950});
  await page.goto(file);
  await expect(page.locator("#market-status")).toHaveText("Snapshot · 15m");
  const add=async(id,direction,sym)=>{
    await page.locator(id).click({button:"right",position:{x:20,y:4}});
    await page.locator('#area-menu [data-edge="'+direction+'"]').click();
    await page.locator("#area-menu [data-library]").click();
    await page.locator('[data-chart="chart:'+sym+'"]').click();
  };
  await add("#quote","right","BONK");
  const bonkPane=page.locator("#area-chart-BONK"),other=page.locator("#area-chart-JUP");
  await expect(bonkPane.locator(".pair-quote strong")).toHaveText("0.000002000");
  await bonkPane.locator(".pair-period").click();
  await page.getByRole("option",{name:"1 hour",exact:true}).click();
  await expect(bonkPane.locator(".pair-plot")).toHaveAccessibleName(/BONK .*1m candles/);
  await expect(bonkPane.locator(".pair-empty")).toBeHidden();
  await bonkPane.locator(".pair-plot").press("Home");
  await expect(bonkPane.locator("output")).toContainText("0.000002000");
  await expect(page.locator("#chart-reading")).toBeEmpty();
  await add("#area-chart-BONK","bottom","JUP");
  await expect(other.locator(".pair-quote strong")).toHaveText("0.20000");
  await expect.poll(()=>f.sockets[0]?.pools.length).toBe(3);
  f.send(log(swap(jup,true,10_000_000,3_000_000)));
  await expect(other.locator(".pair-quote strong")).toHaveText("0.30000");
  await expect(page.locator("#price")).toHaveText("0.30000");
  await page.locator('#rows [data-token="2"]').click();
  await expect(page.locator("#pair")).toContainText("PYTH");
  await expect(other.locator(".pair-quote strong")).toHaveText("0.30000");
  expect(f.sockets.length).toBe(1);
  expect(f.requests.filter(req=>req==="JUP 900")).toHaveLength(1);
  await bonkPane.hover();
  await bonkPane.locator(".rpc-trigger").click();
  await expect(page.locator("#rpc-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await context.setOffline(true);
  await expect(bonkPane.locator(".chart-tools small")).toHaveText("Cached · 1m");
  await page.reload();
  await expect(bonkPane.locator(".pair-period")).toHaveText("1 hour");
  await expect(bonkPane.locator(".pair-quote strong")).toHaveText("0.000002000");
  await expect(other.locator(".pair-quote strong")).toHaveText("0.30000");
  await bonkPane.locator("h2").dblclick();
  await expect(other).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(other).toBeVisible();
  await bonkPane.click({button:"right",position:{x:4,y:4}});
  await page.getByRole("menuitem",{name:"Close area"}).click();
  await expect(bonkPane).toHaveCount(0);
  await page.keyboard.press("Alt+z");
  await expect(bonkPane.locator(".tv-lightweight-charts")).toHaveCount(1);
  expect(errors).toEqual([]);
});
