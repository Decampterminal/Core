import {test,expect} from "@playwright/test";
import {readFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {build} from "esbuild";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {choose} from "./room-helpers.js";
import {githubURL,maxBytes,decodeWidget,validateWidget} from "../previews/widget-format.js";

const room=new URL("../desktop/room.html#markets",import.meta.url).href;
const key="afterbell-widgets-v1";
const pulse=JSON.parse(await readFile(new URL("../widget-starter/widget.json",import.meta.url)));
const clocks=JSON.parse(await readFile(new URL("../widget-starter/examples/clocks.json",import.meta.url)));
const library=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
const card=(page,n=0)=>page.locator("#widget-grid .widget-card").nth(n);
const manage=(page,n=0)=>card(page,n).locator(".widget-more").click();
async function open(page,width=1440) {
  await page.setViewportSize({width,height:width===320?568:844});
  await page.context().setOffline(true);
  await page.goto(room);
  await page.locator("#widget-switch").click();
}
async function install(page,source) {
  await page.locator("#widget-url").fill(source);
  await page.locator("#widget-fetch").click();
  await page.locator("#widget-save").click();
}
async function fit(page) {
  await page.locator("#widget-dialog").evaluate(panel=>Promise.all(panel.getAnimations().map(a=>a.finished)));
  const issues=await page.evaluate(()=>{
    const bad=[];
    if (document.documentElement.scrollWidth>innerWidth) bad.push("page");
    for (const el of document.querySelectorAll("#widget-dialog,#widget-dialog .action-row,#widget-dialog button,#widget-grid,#widget-dialog .widget-block-editor")) {
      if (!el.getClientRects().length) continue;
      if (el.scrollWidth>el.clientWidth || (el.matches("button") && el.getBoundingClientRect().height<44)) bad.push(el.id||el.textContent);
      if (el.matches(".action-row")) {
        const tops=[...el.querySelectorAll("button")].filter(b=>b.offsetHeight).map(b=>b.getBoundingClientRect().top);
        if (Math.max(...tops)-Math.min(...tops)>1) bad.push("misaligned "+el.id);
      }
    }
    return bad;
  });
  expect(issues).toEqual([]);
}
async function capture(page,name) {
  if (process.env.WIDGET_SCREENS) await page.screenshot({path:join(process.env.WIDGET_SCREENS,name+".png")});
}

test("build, reorder, export and re-edit a multi-block widget with a stable ID",{tag:"@acceptance"},async({page})=>{
  test.setTimeout(75000);
  await open(page);
  await page.locator("[data-build=quote]").click();
  await page.locator("#widget-name").fill("Seoul session");
  await page.locator("#widget-details").click();
  await page.locator("#widget-id").fill("desk.seoul");
  await page.locator("#widget-version").fill("1.9.999999");
  await page.locator("#widget-about").fill("Watch the Tokyo and Seoul overlap.");
  await page.locator("#widget-details").click();
  await choose(page,"#widget-token","JUP");
  await page.locator("#widget-trend").click();
  await page.locator("[data-insert=stats]").click();
  await choose(page,"#widget-token","JUP");
  await expect(page.locator("[data-stat=open]")).toBeDisabled();
  await page.locator("[data-stat=high]").click();
  await page.locator("[data-stat=open]").click();
  await page.locator("[data-insert=text]").click();
  await expect(page.locator("#widget-save")).toBeDisabled();
  await page.locator("#widget-text").fill("Check the opening range.");
  await page.locator("[data-insert=clock]").click();
  await page.locator("#widget-zone").fill("Bad/Zone");
  await expect(page.locator("#widget-save")).toBeDisabled();
  await page.locator("#widget-zone").fill("Asia/Seoul");
  await page.locator("#widget-label").fill("Seoul");
  await page.locator("#widget-up").click();
  await expect(page.locator("#widget-block")).toHaveText("3 · Clock");
  await expect(page.locator("#widget-sample .widget-stats small")).toHaveText(["Low","Volume","Open"]);
  await fit(page);await capture(page,"editor");
  await page.locator("[data-insert=quote]").click();
  await page.locator("[data-insert=stats]").click();
  await expect(page.locator("[data-insert=clock]")).toBeDisabled();
  for (const width of [320,390,800,1440]) {
    await page.setViewportSize({width,height:width===320?568:844});
    await fit(page);
    if (width===390) await capture(page,"mobile");
  }
  await page.locator("#widget-drop").click();
  await page.locator("#widget-drop").click();
  await choose(page,"#widget-block","3 · Clock");
  await expect(page.locator("#widget-zone")).toHaveValue("Asia/Seoul");
  const event=page.waitForEvent("download");
  await page.locator("#widget-draft-export").click();
  const manifest=decodeWidget(await readFile(await (await event).path()));
  expect(manifest).toEqual({format:pulse.format,id:"desk.seoul",version:"1.9.999999",name:"Seoul session",
    description:"Watch the Tokyo and Seoul overlap.",blocks:[
      {type:"quote",symbol:"JUP",trend:false},{type:"stats",symbol:"JUP",fields:["low","volume","open"]},
      {type:"clock",zone:"Asia/Seoul",label:"Seoul"},{type:"text",text:"Check the opening range."}
    ]});
  expect(await library(page)).toBeNull();
  await page.locator("#widget-save").click();
  await page.reload();
  await manage(page);
  await page.locator("#widget-edit").click();
  await page.locator("#widget-details").click();
  await expect(page.locator("#widget-id")).toHaveAttribute("readonly","");
  await expect(page.locator("#widget-version")).toHaveValue("1.10.0");
  await choose(page,"#widget-block","4 · Note");
  await page.locator("#widget-text").fill("수정한 메모");
  await page.locator("#widget-save").click();
  const item=(await library(page)).items[0];
  expect(item.previous).toEqual(manifest);
  expect(item.manifest.blocks[3].text).toBe("수정한 메모");
  expect(item.manifest.id).toEqual(manifest.id);
});

test("an author exports a release, another profile installs from GitHub and reviews the next release",{tag:"@acceptance"},async({page:author,browser})=>{
  const page=await browser.newPage();
  try {
    await open(author);
    await author.locator("[data-build=text]").click();
    await author.locator("#widget-name").fill("Daily plan");
    await author.locator("#widget-text").fill("First draft");
    await author.locator("#widget-save").click();
    const release=async()=>{
      await manage(author);
      const event=author.waitForEvent("download");
      await author.locator("#widget-export").click();
      const result=await event;
      expect(result.suggestedFilename()).toBe("widget.json");
      await author.keyboard.press("Escape");
      return readFile(await result.path());
    };
    let bytes=await release();
    const requests=[];
    await page.route("https://raw.githubusercontent.com/**",route=>{
      requests.push(route.request().url());
      return route.fulfill({body:bytes,contentType:"text/plain"});
    });
    await open(page,320);
    await install(page,"https://github.com/studio/widgets/blob/main/desk/widget.json?raw=1");
    await expect(card(page)).toContainText("First draft");
    await manage(author);
    await author.locator("#widget-edit").click();
    await author.locator("#widget-text").fill("Second draft");
    await author.locator("#widget-save").click();
    bytes=await release();
    await manage(page);
    await page.locator("#widget-update").click();
    await expect(page.locator("#widget-changes")).toContainText("Note changed");
    await expect(card(page)).toContainText("First draft");
    await fit(page);
    await page.locator("#widget-save").click();
    await page.reload();
    await expect(card(page)).toContainText("Second draft");
    expect(requests).toEqual(Array(2).fill("https://raw.githubusercontent.com/studio/widgets/main/desk/widget.json"));
    await manage(page);
    await page.locator("#widget-revert").click();
    await fit(page);
    await page.locator("#widget-save").click();
    await page.reload();
    await expect(card(page)).toContainText("First draft");
    await manage(page);
    await expect(page.locator("#widget-revert")).toBeHidden();
    expect(requests).toHaveLength(2);
  } finally {await page.close();}
});

test("manual GitHub checks isolate failed sources, freeze the reviewed version and preserve size and order",{tag:"@acceptance"},async({page})=>{
  const sources=new Map([[githubURL("studio/pulse"),pulse],[githubURL("studio/time"),clocks]]);
  const calls=[];
  await page.route("https://raw.githubusercontent.com/**",route=>{
    const url=route.request().url(),manifest=sources.get(url);
    calls.push(url);
    return manifest?route.fulfill({json:manifest}):route.fulfill({status:404,body:"Missing"});
  });
  await open(page,390);
  await install(page,"studio/time");
  await page.locator("#widget-add").click();
  await install(page,"studio/pulse");
  await manage(page,1);
  await page.locator("#widget-prev").click();
  await page.locator("#widget-wide").click();
  await page.keyboard.press("Escape");
  await page.locator("#widget-add").click();
  await install(page,JSON.stringify({...pulse,id:"another.local",name:"Local only"}));
  const before=await library(page);
  await page.reload();
  expect(calls).toHaveLength(2);
  const upgraded={...pulse,version:"1.10.0",name:"Market pulse II",blocks:[...pulse.blocks,{type:"clock",zone:"Asia/Seoul",label:"Seoul"}]};
  sources.set(githubURL("studio/pulse"),upgraded);
  sources.set(githubURL("studio/time"),null);
  await page.locator("#widget-check-all").click();
  await expect(page.locator("#widget-progress")).toHaveText("1 available · 2 checked");
  await expect(page.locator("#widget-results")).toContainText("unavailable");
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:width===320?568:844});
    await fit(page);
    const heading=page.locator("#market-heading");
    expect(await heading.evaluate(el=>{
      const r=document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().right<=el.nextElementSibling.getBoundingClientRect().left;
    })).toBe(true);
  }
  await capture(page,"updates");
  await page.locator("#widget-results button").click();
  await expect(page.locator("#widget-changes")).toContainText("Added Clock");
  await expect(page.locator("#widget-source")).toContainText("v1.0.0 → v1.10.0");
  await fit(page);await capture(page,"review");
  await page.locator("#widget-back").click();
  expect(await library(page)).toEqual(before);
  sources.set(githubURL("studio/pulse"),{...upgraded,version:"2.0.0",name:"Unexpected"});
  await page.locator("#widget-results button").click();
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-progress")).toHaveText("0 available · 2 checked");
  await page.keyboard.press("Escape");
  await page.reload();
  expect(calls).toHaveLength(4);
  await expect(card(page)).toHaveClass(/wide/);
  expect((await library(page)).items).toEqual([{...before.items[0],previous:pulse,manifest:upgraded},...before.items.slice(1)]);
  await page.locator("#widget-check-all").click();
  await expect(page.locator("#widget-progress")).toContainText("1 available");
  await page.keyboard.press("Escape");
  expect((await library(page)).items[0].manifest).toEqual(upgraded);
});

test("forking a GitHub widget detaches it and cannot silently replace another card",{tag:"@acceptance"},async({page})=>{
  await page.route(githubURL("studio/kit"),route=>route.fulfill({json:pulse}));
  await open(page,320);
  await install(page,"studio/kit");
  await manage(page);
  await expect(page.locator("#widget-edit")).toBeHidden();
  await page.locator("#widget-fork").click();
  await page.locator("#widget-details").click();
  const id=await page.locator("#widget-id").inputValue();
  expect(id).not.toBe(pulse.id);
  await page.locator("#widget-id").fill(pulse.id);
  await expect(page.locator("#widget-save")).toBeDisabled();
  await expect(page.locator("#widget-message")).toContainText("unique ID");
  await page.locator("#widget-id").fill(id);
  await choose(page,"#widget-token","PYTH");
  await fit(page);
  await page.locator("#widget-save").click();
  await page.reload();
  const [original,copy]=(await library(page)).items;
  expect(original.manifest).toEqual(pulse);
  expect(copy.source).toBeNull();
  expect(copy.manifest.blocks[0].symbol).toBe("PYTH");
  expect(copy.manifest.blocks[1]).toEqual(pulse.blocks[1]);
  await manage(page,1);
  await expect(page.locator("#widget-update")).toBeHidden();
  await expect(page.locator("#widget-edit")).toBeVisible();
});

test("a full store or a concurrent edit leaves the installed snapshot untouched",{tag:"@acceptance"},async({page})=>{
  let remote=pulse;
  await page.route(githubURL("studio/feed"),route=>route.fulfill({json:remote}));
  await open(page);
  await install(page,"studio/feed");
  const before=await library(page);
  remote={...pulse,version:"1.0.1",name:"Should stay in preview"};
  await manage(page);
  await page.locator("#widget-update").click();
  await expect(page.locator("#widget-sample")).toContainText(remote.name);
  await page.evaluate(key=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,value) {
      if (k===key) {
        Storage.prototype.setItem=set;
        throw new DOMException("Simulated quota","QuotaExceededError");
      }
      return set.apply(this,arguments);
    };
  },key);
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-message")).toContainText("Free some space");
  expect(await library(page)).toEqual(before);
  const concurrent=structuredClone(before);
  concurrent.items[0].wide=true;
  await page.evaluate(([key,board])=>localStorage.setItem(key,JSON.stringify(board)),[key,concurrent]);
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-message")).toContainText("another window");
  expect(await library(page)).toEqual(concurrent);
  await page.reload();
  await expect(card(page)).toHaveClass(/wide/);
  await expect(card(page)).toContainText(pulse.name);
});

test("cancelled checks, source substitutions and invalid undo records cannot displace an installed widget",async({page})=>{
  let release,remote=pulse;
  const delayed=new Promise(resolve=>{release=resolve;});
  const url=githubURL("studio/kit");
  await page.route(url,async route=>{
    if (remote===null) await delayed;
    await route.fulfill({json:remote??pulse}).catch(()=>{});
  });
  await open(page);
  await install(page,url);
  const persisted=await library(page);
  persisted.items[0].previous={...clocks,id:pulse.id,version:"0.0.1",script:"ignored"};
  await page.evaluate(([key,state])=>localStorage.setItem(key,JSON.stringify(state)),[key,persisted]);
  await page.reload();
  await manage(page);
  await expect(page.locator("#widget-revert")).toBeHidden();
  await page.keyboard.press("Escape");
  remote=null;
  const started=page.waitForRequest(url);
  await page.locator("#widget-check-all").click();
  await started;
  await page.keyboard.press("Escape");
  await page.locator("#widget-add").click();
  release();
  await expect(page.locator("#widget-title")).toHaveText("Add widget");
  remote={...pulse,id:"changed.id",version:"2.0.0"};
  await page.locator("#widget-url").fill(url);
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-message")).toContainText("ID has changed");
  await page.locator("#widget-file").setInputFiles({name:"bad.json",mimeType:"application/json",buffer:Buffer.from([0xc3,0x28])});
  await expect(page.locator("#widget-message")).toContainText("UTF-8");
  expect(await library(page)).toEqual(persisted);
});

test("the standalone widget validator checks versions and rejects malformed or oversized releases",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"afterbell-kit-"));
  try {
    const entry=fileURLToPath(new URL("../widget-starter/check-widget.mjs",import.meta.url));
    await build({entryPoints:[entry],platform:"node",target:"node22",bundle:true,
      format:"esm",outfile:join(dir,"check-widget.mjs")});
    await writeFile(join(dir,"widget.json"),JSON.stringify(pulse));
    const check=(...files)=>spawnSync(process.execPath,["check-widget.mjs",...files],{cwd:dir,encoding:"utf8"});
    expect(check().stdout).toContain(pulse.id);
    const next=async data=>{
      await writeFile(join(dir,"next.json"),typeof data==="string"?data:JSON.stringify(data));
      return check("next.json","widget.json");
    };
    expect((await next({...pulse,version:"1.10.0"})).status).toBe(0);
    for (const data of [pulse,clocks,{...pulse,version:"0.9.9"},{...pulse,blocks:[{type:"script"}]},
      { ...pulse,version:"3.0.0",name:"Bad\ud800"},JSON.stringify(pulse)+" ".repeat(maxBytes)]) {
      expect((await next(data)).status).toBe(1);
    }
    expect(()=>validateWidget({...pulse,id:"__proto__"})).toThrow();
    for (const link of ["https://github.com/a/b?token=secret","https://github.com/a/b/blob/dev/a.json#credentials",
      "https://github.com/a/b/blob/main/%2E%2E/widget.json","https://github.com/a/b/blob/main/a.json?raw=1&token=a"]) {
      expect(()=>githubURL(link)).toThrow();
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
