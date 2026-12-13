// Opt-in integration check. No login, key or market orders. Requires real market data.
import {_electron as electron} from "playwright";
import {expect} from "@playwright/test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,realpath,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {snapshot,verifyDisplay,verifyReceipt} from "./market-proof.mjs";
import {interruptPrimary,verifyHttpFailover} from "../ops/failover.mjs";
import pkg from "./package.json" with {type:"json"};

const failover=process.argv.includes("--failover");
const strict=failover || process.argv.includes("--live") || process.env.REQUIRE_SOCKET==="1";
const executablePath=process.argv.slice(2).find(arg=>arg!=="--live" && arg!=="--failover");
if (!executablePath) throw Error("Provide a packaged decapm executable.");
await mkdir("test-results",{recursive:true});
const out=await mkdtemp("test-results/market-");
console.log("Market evidence",out);
const profile=await mkdtemp(join(tmpdir(),"afterbell-market-"));
let app,fault;
async function launch(offline) {
  const args=["--user-data-dir="+profile,"--disable-gpu"];
  if(offline) args.push("--host-resolver-rules=MAP * ~NOTFOUND","--disable-quic");
  app=await electron.launch({executablePath,args,offline,env:fault?.env,timeout:25000});
  const runtime=await app.evaluate(({app})=>({profile:app.getPath("userData"),version:app.getVersion()}));
  assert.equal(await realpath(runtime.profile),await realpath(profile));
  assert.equal(runtime.version,pkg.version);
  const page=await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>console.error(e.message.slice(0,160)));
  await expect(page.locator("#pair")).toHaveText("JUP / USDC");
  assert.equal(await page.evaluate(()=>navigator.onLine),!offline);
  return page;
}

async function inspect(page,link) {
  const buttons=page.locator(".trade-row").filter({has:page.locator("a[href='"+link+"']")}).locator("button");
  await expect(buttons.first()).toBeEnabled();
  await buttons.first().click();
  await expect(page.locator("#chart-reading")).toContainText(/UTC.*volume .* USDC/);
  return {rows:await buttons.evaluateAll(nodes=>nodes.map(n=>n.getAttribute("aria-label"))),
    chart:await page.locator("#chart-reading").textContent(),
    range:await page.locator("#data-range").textContent(),price:await page.locator("#price").textContent()};
}
try {
  if(failover) fault=await interruptPrimary();
  const started=Date.now();
  const page=await launch(false);
  const pid=app.process().pid;
  await expect(page.locator("#price")).toHaveText(/^\d+\.\d+$/,{timeout:30000});
  await expect(page.locator("#swap-link")).toHaveAttribute("href",/^https:\/\/explorer.solana.com\/tx\/[1-9A-HJ-NP-Za-km-z]{64,88}$/,{timeout:120000});
  const sample=()=>page.evaluate(()=>Object.fromEntries(
    ["pair","data-range","data-time","market-status","swap-time","swap-price","data-rpc","data-storage"]
      .map(id=>[id,document.getElementById(id).textContent])));
  console.log(JSON.stringify(await sample()));
  const live=page.locator("#market-status");
  if(strict) {
    await expect(page.locator("#data-range")).toContainText("96 of 96 candles",{timeout:120000});
    await expect(live).toHaveAttribute("data-state","Live",{timeout:240000});
  }
  await page.mouse.move(0,0);
  if (process.env.SMOKE_SCREEN) await page.screenshot({path:process.env.SMOKE_SCREEN});
  await page.locator("#trades-toggle").click();
  const trades=page.locator(".trade-row");
  await expect(trades.first().locator("button")).toHaveAccessibleName(/^(Buy|Sell) .* USDC/);
  // Read state and receipt in a single frame so a polling update cannot pass as a socket event.
  const observed=await (await page.waitForFunction(strict=>{
    const state=document.querySelector("#market-status").dataset.state;
    if(strict && state!=="Live") return false;
    return {state,receivedAt:new Date().toISOString(),link:document.querySelector("#swap-link").href,rpc:document.querySelector("#data-rpc").textContent,
      time:document.querySelector("#swap-time").textContent,price:document.querySelector("#swap-price").textContent};
  },strict,{timeout:240000})).jsonValue();
  const {link}=observed;
  const socket=fault?.verify(observed);
  if(socket) console.log("Socket failover",socket);
  assert.match(link,/^https:\/\/explorer\.solana\.com\/tx\/[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  const signature=link.split("/").at(-1);
  await expect(page.locator("#trade-list a[href='"+link+"']")).not.toHaveCount(0);
  await page.mouse.move(0,0);
  await page.screenshot({path:join(out,"online.png")});
  if (process.env.TRADE_SCREEN) {
    await trades.nth(2).waitFor({timeout:30000}).catch(()=>{});
    await page.mouse.move(0,0);
    await page.screenshot({path:process.env.TRADE_SCREEN});
  }
  console.log("On-chain receipt",link);
  const online=await inspect(page,link);
  console.log(JSON.stringify(await sample()));
  if (process.env.WIDGET_SCREEN) {
    if (await page.locator("#trade-panel").isVisible()) await page.locator("#trades-toggle").click();
    await page.locator("#widget-switch").click();
    await page.locator("[data-build=quote]").click();
    await page.locator("#widget-name").fill("Seoul session");
    await page.locator("#widget-details").click();
    await page.locator("#widget-id").fill("desk.seoul");
    await page.locator("#widget-details").click();
    await page.locator("[data-insert=stats]").click();
    await page.locator("[data-insert=clock]").click();
    await page.locator("#widget-zone").fill("Asia/Seoul");
    await page.locator("[data-insert=text]").click();
    await page.locator("#widget-text").fill("Review the opening range before the next session.");
    await expect(page.locator("#widget-sample .widget-figure")).toContainText(/^\d+\.\d+/);
    await page.mouse.move(0,0);
    await page.screenshot({path:process.env.WIDGET_SCREEN});
    await page.locator("#widget-save").click();
    await expect(page.locator("#widget-grid .widget-clock b")).toHaveText("Seoul");
    await page.locator("#widget-switch").click();
    console.log("Built a four-block widget with a live price, stats, clock and note.");
  }
  // Stop incoming changes before comparing the exact final SQLite bytes.
  await app.context().setOffline(true);
  await expect(live).toHaveAttribute("data-state","Cached");
  const before=await inspect(page,link);
  assert.deepEqual(before.rows,online.rows);
  const saved=strict?await snapshot(page,signature):null;
  await app.close();
  app=null;

  const offline=await launch(true);
  assert.notEqual(app.process().pid,pid);
  await expect(offline.locator("#market-status")).toHaveAttribute("data-state","Cached",{timeout:18000});
  await expect(offline.locator("#data-storage")).toHaveText("SQLite cache on this device");
  await offline.locator("#trades-toggle").click();
  await offline.mouse.move(0,0);
  await offline.screenshot({path:join(out,"offline.png")});
  const restored=await inspect(offline,link);
  assert.deepEqual(restored,before);
  if(strict) {
    const reopened=await snapshot(offline,signature);
    assert.deepEqual(reopened.proof,saved.proof);
    assert.ok(reopened.bytes.equals(saved.bytes));
    const {proof}=saved;
    verifyDisplay(restored,proof);
    assert.ok(observed.time.endsWith("Slot "+proof.slot));
    assert.ok(proof.time>=Math.floor(started/1000)-10,"Expected a fresh socket event");
    await app.close();
    app=null;
    const receipt=await verifyReceipt(signature,proof);
    const result={version:pkg.version,pair:"JUP / USDC",started:new Date(started).toISOString(),observed,receipt,cache:proof,
      offline:{state:"Cached",hash:reopened.proof.hash,processRestarted:true,...restored}};
    if(failover) {
      const http=await verifyHttpFailover(receipt);
      result.failover={socket,http};
      console.log("HTTP failover",http.attempts);
    }
    await writeFile(join(out,"candles.sqlite"),saved.bytes);
    await writeFile(join(out,"result.json"),JSON.stringify(result,null,2)+"\n");
    console.log("Confirmed on mainnet",receipt.slot,receipt.swaps);
    console.log("Identical SQLite after offline restart",proof.count,"candles",proof.hash);
  }
  console.log("Cached chart and trade reopened after a full offline restart.");
} finally {
  fault?.close();
  await app?.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
