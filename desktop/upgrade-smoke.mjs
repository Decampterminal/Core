import {strict as assert} from "node:assert";
import {createHash} from "node:crypto";
import {mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {_electron as electron,expect} from "@playwright/test";
import {choose,login,send,chatFile,sqliteFile,stored} from "../tests/room-helpers.js";

const widget=fileURLToPath(new URL("../widget-starter/widget.json",import.meta.url));
const retained="Before update · keep this message";
const added="After update · new signed message";

async function session(executablePath,profile,version,callback) {
  const app=await electron.launch({executablePath,args:["--user-data-dir="+profile],timeout:30000});
  try {
    const runtime=await app.evaluate(({app})=>({
      version:app.getVersion(),exe:process.execPath,profile:app.getPath("userData"),
      platform:process.platform,arch:process.arch
    }));
    assert.equal(runtime.version,version,"The running version differs from the installation");
    assert.equal(runtime.arch,process.arch);
    assert.equal(runtime.platform,process.platform);
    assert.equal(await realpath(runtime.exe),await realpath(executablePath));
    assert.equal(await realpath(runtime.profile),await realpath(profile));
    const page=await app.firstWindow({timeout:20000});
    page.setDefaultTimeout(16000);
    await app.context().setOffline(true);
    await page.setViewportSize({width:1440,height:900});
    await page.reload();
    await expect(page.locator("#pair")).toHaveText("JUP / USDC");
    await expect(page.locator("#feed article")).toHaveCount(0);
    return await callback(page);
  } finally {
    await app.close();
  }
}

async function snapshot(page) {
  const file=await chatFile(page);
  const db=await sqliteFile(page,file);
  try {
    const rows=db.exec("SELECT seq,id,previous,kind,signature,body FROM events ORDER BY seq")[0]?.values??[];
    return {key:file.at(-1),rows,hash:createHash("sha256").update(await stored(page,file)).digest("hex")};
  } finally {db.close();}
}

async function proof(page,n) {
  await page.locator("#feed .byline button").nth(n).click();
  await expect(page.locator("#message-verification")).toHaveAttribute("data-state","verified");
  await page.locator("#done").click();
}

async function measuredLayout(page) {
  return page.evaluate(()=>{
    const byId=id=>document.getElementById(id);
    const main=document.querySelector("main");
    return {chat:byId("room").offsetWidth/(main.clientWidth-byId("chat-split").offsetWidth),
      chart:byId("quote").offsetHeight/(main.clientHeight-byId("list-split").offsetHeight),
      areas:JSON.parse(localStorage.getItem("afterbell-areas-v1"))?.desktop?.tree};
  });
}

// Installers must finish replacing the previous executable only after session() closes it.
export async function exerciseUpgrade({previous,current,install,uninstall},out,step) {
  const dir=await mkdtemp(join(tmpdir(),"afterbell-upgrade-"));
  const profile=join(dir,"continued");
  const snap=(page,name)=>page.screenshot({path:join(out,name+".png")});
  try {
    const fresh=await install(current,false);
    await session(fresh,join(dir,"fresh"),current,async page=>{
      await login(page);
      await expect(page.locator("#feed .room-empty h3")).toHaveText("Start a conversation");
      await expect(page.locator("#feed article,#credits,#count")).toHaveCount(0);
      assert.equal((await snapshot(page)).rows.length,0);
      await snap(page,"01-clean");
    });
    step("clean-launch",{version:current,events:0});
    await uninstall();

    const old=await install(previous,false);
    const before=await session(old,profile,previous,async page=>{
      await login(page);
      await send(page,retained);
      await send(page,"Before update · remove this message");
      await page.locator("#feed .remove").last().click();
      await expect(page.locator("#feed article p")).toHaveText([retained]);
      await page.locator("#widget-switch").click();
      await page.locator("#widget-file").setInputFiles(widget);
      await page.locator("#widget-save").click();
      await expect(page.locator("#widget-grid h3")).toHaveText("Market pulse");
      await page.locator("#widget-grid .widget-more").click();
      await page.locator("#widget-wide").click();
      await page.locator("#widget-dialog [data-close]").first().click();
      await expect(page.locator("#widget-grid .widget-card")).toHaveClass(/wide/);
      await page.locator("#chat-split").press("Shift+ArrowLeft");
      await page.locator("#list-split").press("Shift+ArrowUp");
      const state=await snapshot(page);
      state.layout=await measuredLayout(page);
      assert.ok(state.layout.chat>0 && state.layout.chart>0 && state.layout.areas);
      assert.equal(state.rows.length,3);
      assert.equal(state.rows[1][5],null);
      assert.equal(state.rows[2][3],"delete");
      await snap(page,"02-before");
      return state;
    });
    step("previous-launch",{version:previous,events:before.rows.length,sqlite:before.hash});

    const updated=await install(current,true);
    const after=await session(updated,profile,current,async page=>{
      await login(page,"unlock");
      await expect(page.locator("#feed article p")).toHaveText([retained]);
      await expect(page.locator("#widget-grid .widget-card.wide h3")).toHaveText("Market pulse");
      await expect(page.locator("#credits,#count")).toHaveCount(0);
      // Compare the actual split tree and proportions, including a saved
      // three-pane workspace that predates the new market desk default.
      const dimensions=await measuredLayout(page);
      assert.deepEqual(dimensions.areas,before.layout.areas,"Workspace tree changed on upgrade");
      for(const name of ["chat","chart"]) {
        assert.ok(Math.abs(dimensions[name]-before.layout[name])<.002,name+" proportion changed on upgrade");
      }
      // The imported widget and its host-owned controls remain usable.
      const card=page.locator("#widget-grid .widget-card.wide");
      await card.hover();
      await card.locator(".rpc-trigger").click();
      await expect(page.locator("#rpc-provider")).toHaveText("Automatic");
      await choose(page,"#rpc-provider","Solana public");
      await page.locator("#rpc-save").click();
      await expect(page.locator("#rpc-dialog")).toBeHidden();
      await proof(page,0);
      const restored=await snapshot(page);
      assert.equal(restored.key,before.key,"Chat identity changed");
      assert.equal(restored.hash,before.hash,"SQLite changed before the first write");
      step("preserved",{version:current,sqlite:restored.hash,widget:"Market pulse",wide:true,layout:dimensions});
      await send(page,added);
      const state=await snapshot(page);
      assert.deepEqual(state.rows.slice(0,3),before.rows);
      assert.equal(state.rows.length,4);
      assert.equal(state.rows[3][2],before.rows[2][1],"Broken event chain");
      assert.equal(state.rows[3][3],"message");
      await snap(page,"03-updated");
      return state;
    });
    step("new-write",{version:current,events:after.rows.length,sqlite:after.hash});

    await session(updated,profile,current,async page=>{
      await login(page,"unlock");
      await expect(page.locator("#feed article p")).toHaveText([retained,added]);
      await expect(page.locator("#widget-grid .widget-card.wide h3")).toHaveText("Market pulse");
      assert.equal(await page.evaluate(async()=>(await window.afterbellConnection.info()).mode),"solana");
      step("widget-connection",{provider:"Solana public",restored:true});
      await proof(page,0);
      await proof(page,1);
      const state=await snapshot(page);
      assert.equal(state.key,before.key);
      assert.equal(state.hash,after.hash);
      await page.locator("#history").click();
      await expect(page.locator("#info")).toContainText("2 verified messages");
      await snap(page,"04-reopened");
    });
    step("restart",{version:current,verified:2,deletions:1,sqlite:after.hash});
    await uninstall();
  } finally {
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  }
}
