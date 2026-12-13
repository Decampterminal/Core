// Opt-in, isolated desktop check. The default run uses generated credentials
// and local RPC fixtures. --live uses the two public endpoints without a key.
import {_electron as electron} from "playwright";
import {expect} from "@playwright/test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import network from "./network.json" with {type:"json"};
import pkg from "./package.json" with {type:"json"};

const args=process.argv.slice(2);
const executablePath=args.find(value=>!value.startsWith("--"));
if(!executablePath) throw Error("Provide a packaged decapm executable.");
const live=args.includes("--live");
const requireEncryption=args.includes("--require-encrypted");
const profile=await mkdtemp(join(tmpdir(),"afterbell-rpc-"));
const file=join(profile,"market-connection.json");
const env={...process.env};
delete env.AFTERBELL_HELIUS_API_KEY;
delete env.AFTERBELL_SOLANA_WS;
const sampleKey=randomUUID();
const fixture="rpc.example.invalid";
const http=live?"https://"+network.fallback+"/":"https://"+fixture+"/v1/{key}";
const ws=live?"wss://"+network.publicSocket+"/":"wss://"+fixture+"/ws/{key}";
let app,page;
async function launch() {
  const flags=["--user-data-dir="+profile,"--disable-gpu"];
  if(!live) flags.push("--host-resolver-rules=MAP * ~NOTFOUND","--disable-quic");
  if(process.platform==="linux" && requireEncryption) flags.push("--password-store=gnome-libsecret");
  app=await electron.launch({executablePath,args:flags,env,offline:!live,timeout:30000});
  const runtime=await app.evaluate(({app})=>({profile:app.getPath("userData"),version:app.getVersion()}));
  assert.equal(await realpath(runtime.profile),await realpath(profile));
  assert.equal(runtime.version,pkg.version);
  page=await app.firstWindow();
  page.setDefaultTimeout(18000);
  await expect(page.locator("#pair")).toHaveText("JUP / USDC");
  if(!live) {
    // These replacements live only in this throwaway process. No test
    // listener, override or injected transport ships in the packaged app.
    await app.evaluate(({},genesisHash)=>{
      globalThis.fixtureMode="ok";
      globalThis.fixtureReads=[];
      globalThis.fetch=async(url,options)=>{
        const {method,id}=JSON.parse(options.body);
        globalThis.fixtureReads.push(method);
        if(globalThis.fixtureMode==="wait") {
          return new Promise((_,reject)=>options.signal.addEventListener("abort",()=>reject(Error("cancelled")),{once:true}));
        }
        const result=method==="getGenesisHash"?(globalThis.fixtureMode==="chain"?"bad":genesisHash):
          method==="getSignaturesForAddress"?[{signature:"A".repeat(86),slot:7,blockTime:1754000000,
            err:null,confirmationStatus:"confirmed"}]:null;
        return {ok:true,json:async()=>({jsonrpc:"2.0",id,result})};
      };
      globalThis.WebSocket=class {
        constructor() {queueMicrotask(()=>this.onopen?.());}
        close() {this.closed=true;}
        send(value) {
          const {id}=JSON.parse(value);
          queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({jsonrpc:"2.0",id,result:id+100})}));
        }
      };
    },network.genesisHash);
  }
}

const state=()=>page.evaluate(()=>window.afterbellConnection.info());
async function settings() {
  await page.locator("#quote h1").hover();
  await page.locator("#chart-settings").click();
  await expect(page.locator("#rpc-provider")).toBeEnabled();
}
async function choose(name) {
  await page.locator("#rpc-provider").click();
  await page.getByRole("option",{name,exact:true}).click();
}
async function checkProfile(encrypted) {
  if(encrypted) {
    const raw=await readFile(file,"utf8");
    assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),["sealed","version"]);
    for(const value of [fixture,sampleKey,http,ws]) assert(!raw.includes(value),"Unsealed credentials in profile");
  } else await assert.rejects(readFile(file),{code:"ENOENT"});
}
async function redacted() {
  const snapshot=await page.evaluate(async()=>({
    info:await window.afterbellConnection.info(),storage:JSON.stringify(localStorage),
    html:document.documentElement.outerHTML,inputs:[...document.querySelectorAll("#rpc-dialog input")].map(input=>input.value)
  }));
  assert(snapshot.inputs.every(value=>value===""));
  for(const value of [sampleKey,fixture]) assert(!JSON.stringify(snapshot).includes(value),"Private value in the room");
}
async function screenshot(name) {
  if(process.env.CONNECTION_SCREEN_DIR) {
    await page.screenshot({path:join(process.env.CONNECTION_SCREEN_DIR,name+".png"),animations:"disabled"});
  }
}

try {
  await launch();
  const initial=await state();
  assert.equal(initial.mode,"auto");
  assert.equal(initial.envKey,false);
  if(requireEncryption) assert(initial.secure,"This check requires a working system key store");
  console.log("decapm",pkg.version,live?"public mainnet":"isolated fixtures",initial.secure?"encrypted":"session only");
  if(live) {
    await expect(page.locator("#data-range")).toContainText("96 of 96 candles",{timeout:120000});
    await page.locator("#widget-switch").click();
    for(const [i,id] of ["pulse","watchlist","clocks"].entries()) {
      if(i) await page.locator("#widget-add").click();
      await page.locator("[data-starter="+id+"]").click();
      await page.locator("#widget-save").click();
    }
    await page.locator("#list-split").press("Home");
    await page.locator("#widget-grid .widget-card").first().hover();
    await page.locator("#widget-grid .rpc-trigger").first().hover();
    await expect(page.locator("#widget-grid .rpc-trigger").first()).toHaveCSS("opacity","1");
    await screenshot("widget-hover");
    await page.locator("#widget-grid .rpc-trigger").first().click();
  } else await settings();
  await choose("Helius");
  await screenshot("helius");
  await page.locator("#rpc-key").fill("bad");
  await page.locator("#rpc-check").click();
  await expect(page.locator("#rpc-status")).toContainText("valid Helius");
  if(!live) {
    await page.locator("#rpc-key").fill(sampleKey);
    await page.locator('[data-reveal="key"]').click();
    await expect(page.locator("#rpc-key")).toHaveAttribute("type","text");
    await app.evaluate(()=>{globalThis.fixtureMode="wait";});
    await page.locator("#rpc-save").click();
    await expect(page.locator("#rpc-provider")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.locator("#rpc-dialog")).toBeHidden();
    await redacted();
    assert.equal((await state()).mode,"auto");
    await app.evaluate(()=>{globalThis.fixtureMode="ok";});
    await settings();
    await choose("Helius");
    await expect(page.locator("#rpc-key")).toHaveAttribute("type","password");
    await page.locator("#rpc-key").fill(sampleKey);
    await page.locator("#rpc-save").click();
    await expect(page.locator("#rpc-dialog")).toBeHidden();
    assert.equal((await state()).mode,"helius");
    await checkProfile(initial.secure);
    await redacted();
    await settings();
    await expect(page.locator("#rpc-key")).toHaveValue("");
    await expect(page.locator("#rpc-key")).toHaveAttribute("placeholder",/Saved/);
    await page.locator("#rpc-key").fill(randomUUID());
  }
  await choose("Custom RPC");
  await expect(page.locator("#rpc-key")).toHaveValue("");
  await screenshot("custom-rpc");
  await page.locator("#rpc-http").fill(http);
  await page.locator("#rpc-ws").fill(ws);
  if(!live) {
    await page.locator("#rpc-check").click();
    await expect(page.locator("#rpc-status")).toContainText("new API key");
    await page.locator("#rpc-key").fill(sampleKey);
    await app.evaluate(()=>{globalThis.fixtureMode="chain";});
    await page.locator("#rpc-save").click();
    await expect(page.locator("#rpc-status")).toContainText("different network");
    assert.equal((await state()).mode,"helius");
    await app.evaluate(()=>{globalThis.fixtureMode="ok";});
  }
  await page.locator("#rpc-check").click();
  await expect(page.locator("#rpc-status")).toContainText("Mainnet confirmed",{timeout:30000});
  assert.equal((await state()).mode,live?"auto":"helius");
  console.log("Test passed without applying the draft.");
  await page.locator("#rpc-save").click();
  await expect(page.locator("#rpc-dialog")).toBeHidden({timeout:30000});
  assert.equal((await state()).provider,"Custom RPC");
  await redacted();
  await checkProfile(initial.secure);
  if(live) {
    await expect(page.locator("#market-status")).toHaveAttribute("data-state","Live",{timeout:240000});
    await expect(page.locator("#data-rpc")).toContainText("Custom RPC");
    console.log("Live swap received after switching the shared feed.",await page.locator("#swap-link").getAttribute("href"));
    await page.locator("#widget-grid .widget-card").first().hover();
    await screenshot("widget-live");
  }
  await app.close();
  app=null;
  await launch();
  const restored=await state();
  assert.equal(restored.locked,false);
  assert.equal(restored.mode,initial.secure?"custom":"auto");
  assert.equal(restored.hasKey,initial.secure && !live);
  console.log("Restored after process restart",restored.mode);
  await settings();
  await redacted();
  if(initial.secure) {
    await expect(page.locator("#rpc-http")).toHaveAttribute("placeholder",/Saved/);
    if(!live) {
      await page.locator("#rpc-key").fill(randomUUID());
      await page.locator("#rpc-save").click();
      await expect(page.locator("#rpc-dialog")).toBeHidden();
      await settings();
      await redacted();
    }
    await page.locator("#rpc-reset").click();
    await page.getByRole("alertdialog").getByRole("button",{name:"Reset"}).click();
    await expect(page.locator("#rpc-dialog")).toBeHidden();
  }
  assert.equal((await state()).mode,"auto");
  await checkProfile(false);
  console.log("PASS. Credential isolation, validation, switch, restart and default connection verified.");
} finally {
  if(app) await app.close();
  await rm(profile,{force:true,recursive:true,maxRetries:6});
}
