import {_electron as electron} from "playwright";
import {expect} from "@playwright/test";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {login,send,chatFile,putStored,stored,chatStore,phrase,choose} from "../tests/room-helpers.js";

const executablePath=process.argv[2];
if (!executablePath) throw new Error("Provide a packaged decapm executable.");
const profile=await mkdtemp(join(tmpdir(),"afterbell-smoke-"));
const keyFile=join(profile,"identity.json"),history=join(profile,"migration.abchat");
const transfer=join(profile,"device.abmove");
const testPassword="local smoke test only";
async function saveNext(app,path) {
  await app.evaluate(({session},path)=>{
    session.defaultSession.once("will-download",(_,item)=>item.setSavePath(path));
  },path);
}
async function run(callback,name="original") {
  const app=await electron.launch({executablePath,args:["--user-data-dir="+join(profile,name),"--disable-gpu"],timeout:25000});
  app.process().stderr.on("data",chunk=>{
    for (const line of chunk.toString().split("\n")) if (/FATAL|ERROR:|GLib|Gtk-/i.test(line)) console.error(line.slice(0,160));
  });
  try {
    const page=await app.firstWindow({timeout:20000});
    page.setDefaultTimeout(18000);
    page.on("pageerror",e=>console.error(e.message.slice(0,200)));
    page.on("console",m=>{if (m.type()==="error") console.error(m.text().slice(0,230));});
    await app.context().setOffline(true);
    await page.reload();
    await expect(page.locator("#pair")).toHaveText("JUP / USDC");
    await expect(page.locator("#feed article,#credits,#count")).toHaveCount(0);
    await expect(page.locator("#feed .room-empty h3")).toHaveText("Your trading room");
    await expect(page.locator("#archive")).toContainText("Chat backup");
    expect(await page.evaluate(()=>typeof window.afterbellMarket)).toBe("function");
    expect(await page.evaluate(()=>window.afterbellRpc("sendTransaction","blocked"))).toEqual({status:400});
    expect(await page.evaluate(()=>[isSecureContext,typeof window.require,typeof window.process,location.origin]))
      .toEqual([true,"undefined","undefined","afterbell://room"]);
    await callback(page,app);
  } finally {await app.close();}
}
try {
  await run(async (page,app)=>{
    if (process.env.SIGNED_OUT_SCREEN) await page.screenshot({path:process.env.SIGNED_OUT_SCREEN});
    await login(page);
    await expect(page.locator("#feed .room-empty h3")).toHaveText("Start a conversation");
    await expect(page.locator("#feed article,#credits,#count")).toHaveCount(0);
    await page.locator("#history").click();
    await expect(page.locator("#info")).toContainText("0 verified messages");
    if (process.env.EMPTY_BACKUP_SCREEN) await page.screenshot({path:process.env.EMPTY_BACKUP_SCREEN});
    await page.locator("#done").click();
    if (process.env.EMPTY_SCREEN) await page.screenshot({path:process.env.EMPTY_SCREEN});
    await send(page,"decapm restart check");
    await expect(page.locator("#feed article p")).toHaveText(["decapm restart check"]);
    await page.locator("#login").click();
    await saveNext(app,keyFile);
    await page.getByRole("button",{name:"Back up",exact:true}).click();
    await expect.poll(async()=>readFile(keyFile,"utf8").then(s=>JSON.parse(s).format).catch(()=>null))
      .toBe("afterbell-chat-key-v1");
    await page.locator("#done").click();
    await page.locator("#history").click();
    await page.getByRole("button",{name:"Export history"}).click();
    await page.locator("#history-password").fill(testPassword);
    await page.locator("#history-repeat").fill(testPassword);
    await saveNext(app,history);
    await page.locator("#history-submit").click();
    await expect.poll(async()=>readFile(history).then(b=>b.length).catch(()=>0)).toBeGreaterThan(200);
    await page.locator("#history").click();
    await page.getByRole("button",{name:"Export history"}).click();
    await choose(page,"#history-format","Move to a new device");
    await page.locator("#history-password").fill(testPassword);
    await page.locator("#history-repeat").fill(testPassword);
    await saveNext(app,transfer);
    await page.locator("#history-submit").click();
    await expect.poll(async()=>readFile(transfer).then(b=>b.length).catch(()=>0)).toBeGreaterThan(200);
    expect((await readFile(transfer)).includes("decapm restart check")).toBe(false);
    await page.locator("#widget-switch").click();
    await page.locator("#widget-file").setInputFiles(fileURLToPath(new URL("../widget-starter/widget.json",import.meta.url)));
    await page.locator("#widget-save").click();
    await expect(page.locator("#widget-grid h3")).toHaveText("Market pulse");
    const clocks=await readFile(new URL("../widget-starter/examples/clocks.json",import.meta.url),"utf8");
    let remote=clocks;
    await page.route("https://raw.githubusercontent.com/example/clock/HEAD/widget.json",
      route=>route.fulfill({body:remote,contentType:"text/plain",headers:{"access-control-allow-origin":"*"}}));
    await page.locator("#widget-add").click();
    await page.locator("#widget-url").fill("example/clock");
    await page.locator("#widget-fetch").click();
    await expect(page.locator("#widget-sample")).toContainText("Seoul");
    await page.locator("#widget-save").click();
    await expect(page.locator("#widget-grid h3")).toHaveText(["Market pulse","World clock"]);
    await page.locator("#widget-grid .widget-more").last().click();
    // Exercise Electron's native download path with a temporary save target.
    const exportPath=join(profile,"widget.json");
    await app.evaluate(({session},path)=>{
      session.defaultSession.once("will-download",(_,item)=>{
        if (item.getFilename()==="widget.json") item.setSavePath(path);
      });
    },exportPath);
    await page.locator("#widget-export").click();
    await expect.poll(async()=>readFile(exportPath,"utf8").then(data=>JSON.parse(data)).catch(()=>null)).toEqual(JSON.parse(clocks));
    await page.locator("#widget-wide").click();
    remote=JSON.stringify({...JSON.parse(clocks),name:"Updated clock",version:"2.0.0"});
    await page.locator("#widget-update").click();
    await expect(page.locator("#widget-source")).toContainText("→ v2.0.0");
    await expect(page.locator("#widget-grid h3").last()).toHaveText("World clock");
    await page.locator("#widget-save").click();
    await expect(page.locator("#widget-grid .widget-card").last()).toHaveClass(/wide/);
    await expect(page.locator("#widget-grid h3").last()).toHaveText("Updated clock");
    console.log("Created signed chat, installed local and simulated GitHub widgets, exported and updated JSON.");
  });
  await run(async page=>{
    await login(page,"import",keyFile);
    await expect(page.locator("#history")).toBeVisible();
    await expect(page.locator("#feed article")).toHaveCount(0);
    await page.locator("#history").click();
    await page.getByRole("button",{name:"Restore history"}).click();
    await page.locator("#history-file").setInputFiles(history);
    await page.locator("#history-password").fill(testPassword);
    await page.locator("#history-submit").click();
    await expect(page.locator("#notice")).toContainText("History restored",{timeout:16000});
    await login(page,"unlock");
    await expect(page.getByText("decapm restart check")).toBeVisible();
    console.log("Restored the key and encrypted history into a fresh offline desktop profile.");
  },"migrated");
  await run(async page=>{
    await page.locator("#login").click();
    await choose(page,"#method","Move from another device");
    await page.locator("#move-file").setInputFiles(transfer);
    await page.locator("#transfer-password").fill(testPassword);
    await page.locator("#password").fill(phrase);
    await page.locator("#submit-login").click();
    await expect(page.locator(".ui-confirm")).toContainText("1 message · 1 author");
    if (process.env.APP_MOVE_SCREEN) await page.screenshot({path:process.env.APP_MOVE_SCREEN});
    await page.locator(".ui-confirm .primary").click();
    await expect(page.getByText("decapm restart check")).toBeVisible();
    await send(page,"Continued on a new device");
  },"transferred");
  await run(async page=>{
    await login(page,"unlock");
    await expect(page.locator("#feed article p")).toHaveText(["decapm restart check","Continued on a new device"]);
    console.log("Imported one encrypted transfer offline, signed the next post and reopened both messages.");
  },"transferred");
  await run(async page=>{
    await expect(page.locator("#widget-grid h3")).toHaveText(["Market pulse","Updated clock"]);
    await page.locator("#widget-grid .widget-more").last().click();
    await page.locator("#widget-revert").click();
    await page.locator("#widget-save").click();
    await expect(page.locator("#widget-grid h3")).toHaveText(["Market pulse","World clock"]);
    await expect(page.locator("#widget-grid .widget-card").last()).toHaveClass(/wide/);
    console.log("Rolled back the GitHub widget after an offline restart with the same width and order.");
    await login(page,"unlock");
    await expect(page.getByText("decapm restart check")).toBeVisible();
    await expect(page.locator("#feed article")).toHaveCount(1);
    await expect(page.locator("#credits")).toHaveCount(0);
    console.log("Offline restart restored the signed chat and widget.");
    const file=await chatFile(page),good=await stored(page,file);
    await putStored(page,file,good.subarray(0,good.length-1));
  });
  await run(async page=>{
    await login(page,"unlock");
    await expect(page.locator("#submit-login")).toHaveText("Restore verified copy");
    await expect(page.locator("#feed article")).toHaveCount(0);
    if (process.env.REPAIR_SCREEN) await page.screenshot({path:process.env.REPAIR_SCREEN});
    await page.locator("#submit-login").click();
    await expect(page.getByText("decapm restart check")).toBeVisible();
    const address=(await stored(page,[...chatStore,"profile"])).address;
    await putStored(page,await chatFile(page),Buffer.from("broken SQLite"));
    await putStored(page,[...chatStore,"replica:"+address],[{sig:"damaged"}]);
  });
  await run(async page=>{
    await login(page,"unlock");
    await expect(page.locator("#submit-login")).toHaveText("Verify and restore");
    await page.locator("#recovery-file").setInputFiles(history);
    await page.locator("#recovery-password").fill(testPassword);
    await page.locator("#submit-login").click();
    await expect(page.getByText("decapm restart check")).toBeVisible({timeout:16000});
    await send(page,"Still writable after recovery");
  });
  await run(async page=>{
    await login(page,"unlock");
    await expect(page.getByText("Still writable after recovery")).toBeVisible();
    await expect(page.locator("#feed article")).toHaveCount(2);
    console.log("Recovered a truncated SQLite file, then both damaged copies from .abchat, and reopened a new offline write.");
  });
} finally {await rm(profile,{recursive:true,force:true,maxRetries:5});}
