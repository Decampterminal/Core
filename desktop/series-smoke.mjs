// Opt-in packaged app integration. Uses an empty profile and only subscribes to
// the public room. No profile key, wallet, public message or order is created.
import {_electron as electron,expect} from "@playwright/test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sqliteFile} from "../tests/room-helpers.js";
import pkg from "./package.json" with {type:"json"};

const executablePath=process.argv[2];
if(!executablePath) throw Error("Provide a packaged decapm executable.");
await mkdir("test-results",{recursive:true});
const out=await mkdtemp("test-results/series-");
const profile=await mkdtemp(join(tmpdir(),"afterbell-charts-qa-"));
const result={runtime:process.platform,version:pkg.version,at:new Date(),relays:[],cache:{}};
let app;
console.log("Chart evidence",out);
async function start(offline=false) {
  const args=["--user-data-dir="+profile,"--disable-gpu"];
  if(offline) args.push("--host-resolver-rules=MAP * ~NOTFOUND","--disable-quic");
  app=await electron.launch({executablePath,args,offline,timeout:25000});
  const runtime=await app.evaluate(({app})=>({profile:app.getPath("userData"),version:app.getVersion()}));
  assert.equal(await realpath(runtime.profile),await realpath(profile));
  assert.equal(runtime.version,pkg.version);
  const page=await app.firstWindow();
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>console.error(e.message.slice(0,145)));
  page.on("websocket",ws=>{
    const host=new URL(ws.url()).hostname;
    if(!["relay.primal.net","nos.lol"].includes(host)) return;
    const log={host,sent:[],eose:false};
    result.relays.push(log);
    ws.on("framesent",({payload})=>log.sent.push(JSON.parse(payload)[0]));
    ws.on("framereceived",({payload})=>{if(JSON.parse(payload)[0]==="EOSE")log.eose=true;});
  });
  await expect(page.locator("#area-series-BTC")).toBeVisible();
  assert.equal(await page.evaluate(()=>navigator.onLine),!offline);
  return page;
}
async function cache(page) {
  const db=await sqliteFile(page,["afterbell-series","files","history.sqlite"]);
  try {
    const rows=db.exec("SELECT id,payload FROM series ORDER BY id")[0].values;
    return Object.fromEntries(rows.map(([id,data])=>{
      const bars=JSON.parse(data);
      return [id,{length:bars.length,at:bars.at(-1).time,value:bars.at(-1).close}];
    }));
  } finally {db.close();}
}
try {
  let page=await start();
  const btc="#area-series-BTC",fear="#area-series-FNG";
  await expect(page.locator(fear+" .series-state")).toHaveText(/Daily|Delayed/,{timeout:24000});
  await expect(page.locator(btc+" .series-state")).toHaveText("Live",{timeout:32000});
  result.cache=await cache(page);
  for(const id of ["Binance / series:BTC / 1h","Alternative.me / series:FNG / 3M"]) assert(result.cache[id]?.length>1);
  console.log("Live market and daily index",result.cache);
  await page.screenshot({path:join(out,"desk.png")});
  await page.locator("#browse-charts").click();
  await page.locator("#symbol-search").fill("NASDAQ:AAPL");
  await page.locator('[data-chart="tv:NASDAQ:AAPL"]').click();
  const wrapper=page.frameLocator('iframe[title="TradingView · NASDAQ:AAPL"]');
  const chart=wrapper.frameLocator('iframe[src^="https://www.tradingview-widget.com/"]');
  await expect(chart.locator("canvas").first()).toBeAttached({timeout:30000});
  await expect(chart.getByText(/Apple Inc/i).first()).toBeVisible({timeout:16000});
  await expect(page.locator("#area-tv-NASDAQ-AAPL .series-tools small")).toHaveText("Online",{timeout:16000});
  const frames=page.frames().filter(f=>/^afterbell:\/\/chart\/|^https:\/\/www\.tradingview-widget\.com\//.test(f.url()));
  assert(frames.length>=2);
  for(const f of frames) {
    assert.equal(await f.evaluate(()=>Boolean(window.afterbellRpc || window.afterbellMarket || window.afterbellConnection || window.require)),false);
  }
  result.isolatedFrames=frames.length;
  await page.screenshot({path:join(out,"online.png")});
  assert.equal(result.relays.length,0);
  await page.locator("#global-chat").click();
  await page.getByRole("button",{name:"Join global",exact:true}).click();
  await expect(page.locator("#global-status")).toHaveText(/Public · [12]\/2/,{timeout:22500});
  await expect.poll(()=>result.relays.some(r=>r.eose)).toBe(true);
  await expect.poll(()=>result.relays.length).toBe(2);
  await expect.poll(()=>result.relays.every(r=>r.eose),{timeout:10000}).toBe(true);
  assert(result.relays.every(r=>r.sent.every(type=>type==="REQ")));
  console.log("Read only",result.relays);
  await page.locator("#global-chat").click();
  await page.getByRole("button",{name:"Leave global",exact:true}).click();
  await app.close();app=null;
  page=await start(true);
  for(const id of [btc,fear]) {
    await expect(page.locator(id+" .series-state")).toHaveText("Cached");
    await expect(page.locator(id+" .series-value strong")).toHaveText(/\d/);
    await page.locator(id+" .series-plot").press("End");
    await expect(page.locator(id+" output")).toContainText("UTC");
  }
  await expect(page.locator(".global-on")).toHaveCount(0);
  await expect(page.locator(".series-panel iframe")).toHaveCount(0);
  await expect(page.getByText("Connect to view TradingView")).toBeVisible();
  const restored=await cache(page);
  for(const [k,v] of Object.entries(result.cache)) assert(restored[k]?.length>=v.length && restored[k].at>=v.at);
  result.restored=restored;
  await page.screenshot({path:join(out,"restored.png")});
  await writeFile(join(out,"read-only.json"),JSON.stringify(result,null,2));
  console.log("PASS charts, widget isolation, read-only chat and offline recovery");
} finally {
  await app?.close();
  await rm(profile,{recursive:true,force:true});
}
