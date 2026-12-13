import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {githubURL,validateWidget,newer,maxBytes} from "../previews/widget-format.js";
import {choose} from "./room-helpers.js";

const room=new URL("../frontend/room.html",import.meta.url).href;
const readExample=async path=>JSON.parse(await readFile(new URL("../widget-starter/"+path,import.meta.url),"utf8"));
const sample=await readExample("widget.json");
const url="https://raw.githubusercontent.com/studio/desk/HEAD/widget.json";

async function open(page,width=1440,height=900) {
  await page.setViewportSize({width,height});
  await page.context().setOffline(true);
  await page.goto(room+"#markets");
  await page.locator("#widget-switch").click();
}
async function upload(page,data) {
  await page.locator("#widget-file").setInputFiles({name:"widget.json",mimeType:"application/json",
    buffer:Buffer.from(typeof data==="string"?data:JSON.stringify(data))});
}
async function fit(page) {
  await page.locator("#widget-dialog").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  const issues=await page.locator("body,main,#market,.market-heading,.widget-actions,#widget-grid,.widget-card,#widget-dialog,#widget-dialog .action-row,#widget-dialog button")
    .evaluateAll(els=>els.filter(e=>e.getClientRects().length && (e.scrollWidth>e.clientWidth ||
      (e.matches("button") && e.getBoundingClientRect().height<44))).map(e=>[e.id,e.className,e.scrollWidth,e.clientWidth,e.getBoundingClientRect().height]));
  expect(issues).toEqual([]);
}

test("public repository references resolve to just one HTTPS GitHub JSON file",()=>{
  for (const input of ["studio/desk","https://github.com/studio/desk.git","github.com/studio/desk/",url]) {
    expect(githubURL(input)).toBe(url);
  }
  const nested="https://raw.githubusercontent.com/studio/desk/dev/tools/widget.json";
  expect(githubURL("https://github.com/studio/desk/tree/dev/tools")).toBe(nested);
  expect(githubURL("https://github.com/studio/desk/blob/dev/tools/widget.json?raw=true")).toBe(nested);
  for (const bad of ["http://github.com/a/b","https://github.com.fake.example/org/repo",
    "https://a:b@github.com/team/room","https://github.com/a/b/blob/main/../widget.json",
    "https://github.com/a/b/blob/main/app.js",url+"?token=abc","https://localhost:8080/widget.json"]) {
    expect(()=>githubURL(bad)).toThrow();
  }
  expect(newer("1.10.0","1.9.9")).toBe(true);
  expect(newer("1.1.1","2.0.0")).toBe(false);
});

test("v1 accepts the starter widgets and rejects unknown code, fields, limits and unsupported formats",async()=>{
  for(const filename of ["widget.json","examples/clocks.json","examples/watchlist.json"]) {
    const data=await readExample(filename);
    expect(validateWidget(data)).toEqual(data);
  }
  for(const bad of [{script:"run()"}, {format:"afterbell.widget/v2"}, {version:"1.1"}, {name:" "}, {blocks:[]},
    {blocks:[{type:"clock",label:"Clock",zone:"not-a-zone"}]}, {blocks:[{type:"frame",url}]},
    {blocks:[{type:"stats",symbol:"active",fields:["low","low"]}]}, {blocks:[{type:"quote",symbol:"JUP",src:url}]},
    {blocks:Array(7).fill({type:"text",text:"hello"})}]) {
    expect(()=>validateWidget({...sample,...bad})).toThrow();
  }
});

test("create, edit, export and install a local widget in another browser offline",async({page,browser})=>{
  await open(page,320,568);
  await fit(page);
  await page.getByRole("button",{name:"Note",exact:true}).click();
  await expect(page.locator("#widget-save")).toBeDisabled();
  await page.locator("#widget-name").fill("개인 메모");
  await page.locator("#widget-text").fill("첫 줄\n두 번째 줄");
  await page.locator("#widget-save").click();
  const card=page.locator("#widget-grid .widget-card");
  await expect(card).toContainText("두 번째 줄");
  await card.getByRole("button").click();
  await page.locator("#widget-edit").click();
  await page.locator("#widget-text").fill("수정한 메모");
  await page.locator("#widget-save").click();
  await page.reload();
  await expect(card).toContainText("수정한 메모");
  await card.getByRole("button").click();
  const wait=page.waitForEvent("download");
  await page.locator("#widget-export").click();
  const exported=await wait;
  expect(exported.suggestedFilename()).toBe("widget.json");
  const file=await exported.path();
  const manifest=JSON.parse(await readFile(file,"utf8"));
  expect(manifest).toEqual({format:"afterbell.widget/v1",id:expect.any(String),version:"1.0.1",name:"개인 메모",
    blocks:[{type:"text",text:"수정한 메모"}]});
  const second=await browser.newPage();
  try {
    await open(second);
    await second.locator("#widget-file").setInputFiles(file);
    await expect(second.locator("#widget-sample")).toContainText("수정한 메모");
    await expect(second.locator("#widget-grid .widget-card")).toHaveCount(0);
    await second.locator("#widget-save").click();
    await expect(second.locator("#widget-grid .widget-card")).toContainText("개인 메모");
  } finally {await second.close();}
});

test("GitHub install, share, manual version upgrade, failed upgrade and offline restore",async({page,context})=>{
  const calls=[];
  let next=sample;
  await context.grantPermissions(["clipboard-write","clipboard-read"]);
  await context.route("https://raw.githubusercontent.com/**",route=>{
    calls.push(route.request().url());
    return next?route.fulfill({json:next}):route.fulfill({status:404,body:"Not found"});
  });
  await open(page,390,844);
  await page.locator("#widget-url").fill("studio/desk");
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-source")).toContainText("studio/desk/HEAD/widget.json");
  await expect(page.locator("#widget-sample")).toContainText("Market pulse");
  await expect(page.locator("#widget-grid .widget-card")).toHaveCount(0);
  await page.locator("#widget-save").click();
  const more=page.locator("#widget-grid .widget-more");
  await more.click();
  await page.locator("#widget-copy").click();
  await expect(page.locator("#widget-message")).toHaveText("GitHub link copied.");
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(url);
  const check=page.locator("#widget-update");
  await check.click();
  await expect(page.locator("#widget-message")).toContainText("No newer version");
  next={...sample,id:"different",version:"2.0.0"};
  await check.click();
  await expect(page.locator("#widget-message")).toContainText("ID has changed");
  next={...sample,name:"Market pulse II",version:"1.1.0"};
  await check.click();
  await expect(page.locator("#widget-source")).toContainText("1.0.0 → v1.1.0");
  await expect(page.locator("#widget-grid h3")).toHaveText("Market pulse");
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-grid h3")).toHaveText("Market pulse II");
  await more.click();
  next=null;
  await check.click();
  await expect(page.locator("#widget-message")).toContainText("unavailable");
  await page.reload();
  await expect(page.locator("#widget-grid h3")).toHaveText("Market pulse II");
  expect(calls).toEqual(Array(5).fill(url));
});

test("invalid manifests cannot run markup or displace a widget from another source",async({page,context})=>{
  const text='<img src=x onerror="window.ran=true"><script>window.ran=true</script>';
  await context.route(url,route=>route.fulfill({json:{...sample,version:"2.0.0"}}));
  await open(page);
  await upload(page,"bad json");
  await expect(page.locator("#widget-message")).toContainText("valid widget.json");
  await upload(page," ".repeat(maxBytes+1));
  await expect(page.locator("#widget-message")).toContainText("16 KB");
  await upload(page,{...sample,blocks:[{type:"text",text}]});
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-grid p")).toHaveText(text);
  await expect(page.locator("#widget-grid img, #widget-grid script")).toHaveCount(0);
  expect(await page.evaluate(()=>window.ran)).toBeUndefined();
  await page.locator("#widget-add").click();
  await page.locator("#widget-url").fill(url);
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-message")).toContainText("another source");
  await expect(page.locator("#widget-grid p")).toHaveText(text);
});

test("order, width, navigation and removal work across desktop and compact screens",async({page})=>{
  await open(page);
  await page.locator("[data-build=clock]").click();
  await page.locator("#widget-zone").fill("Asia/Seoul");
  await page.locator("#widget-save").click();
  await page.locator("#widget-add").click();
  await page.locator("[data-build=quote]").click();
  await choose(page,"#widget-token","BONK");
  await page.locator("#widget-save").click();
  const cards=page.locator("#widget-grid .widget-card");
  await expect(cards.last()).toContainText("BONK");
  for(const card of [cards.first(),cards.last()]) {
    await expect(card).toHaveCSS("outline-width","1px");
    await expect(card).toHaveCSS("outline-style","solid");
  }
  await expect(page.locator("#widget-grid")).toHaveCSS("gap","1px");
  await cards.last().locator(".widget-more").click();
  await page.locator("#widget-prev").click();
  await page.locator("#widget-wide").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(cards.first()).toHaveClass(/wide/);
  await expect(cards.first()).toContainText("BONK");
  await expect(cards.last()).toContainText("Seoul");
  for (const [width,height] of [[1440,900],[851,720],[390,844],[320,568],[568,320]]) {
    await page.setViewportSize({width,height});
    await fit(page);
    const overlap=await page.locator("#market-heading").evaluate(el=>{
      const range=document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().right>el.nextElementSibling.getBoundingClientRect().left;
    });
    expect(overlap).toBe(false);
    await page.locator("#widget-switch").click();
    await expect(page.locator("#rows")).toBeVisible();
    await page.locator("#widget-switch").click();
    await expect(cards).toHaveCount(2);
  }
  for (const count of [1,0]) {
    await cards.first().locator(".widget-more").click();
    await page.locator("#widget-remove").click();
    await page.getByRole("alertdialog").getByRole("button",{name:"Remove"}).click();
    await expect(cards).toHaveCount(count);
  }
  await page.reload();
  await expect(page.locator("#rows")).toBeVisible();
});

test("a large GitHub response is rejected and blocked storage still allows a temporary widget",async({page,context})=>{
  await page.addInitScript(()=>Object.defineProperty(window,"localStorage",{get(){throw Error("blocked");}}));
  await context.route(url,route=>route.fulfill({body:JSON.stringify(sample)+" ".repeat(maxBytes)}));
  await open(page,320,568);
  await page.locator("#widget-url").fill("studio/desk");
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-message")).toContainText("16 KB");
  await expect(page.locator("#widget-grid .widget-card")).toHaveCount(0);
  await upload(page,sample);
  await page.locator("#widget-save").click();
  await expect(page.locator("#widget-storage")).toContainText("this tab only");
  await expect(page.locator("#widget-grid")).toContainText(sample.name);
  await page.reload();
  await expect(page.locator("#rows")).toBeVisible();
});

test("starter cards and pasted AI widgets work locally with the same preview and validation",async({page,context})=>{
  await context.grantPermissions(["clipboard-write","clipboard-read"]);
  await open(page,320,568);
  await fit(page);
  await page.locator("#widget-prompt").click();
  await expect(page.locator("#widget-help")).toContainText("Prompt copied");
  const prompt=await page.evaluate(()=>navigator.clipboard.readText());
  const expected=await readFile(new URL("../widget-starter/prompt.txt",import.meta.url),"utf8");
  // Windows clipboard text uses CRLF. Compare content with normalized line endings.
  expect(prompt.replaceAll("\r\n","\n")).toBe(expected.replaceAll("\r\n","\n"));
  const ai=JSON.parse(prompt.split("Example ").at(-1));
  await page.locator("#widget-url").fill(JSON.stringify({...ai,script:"run()"}));
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-message")).toContainText("supported fields only");
  await page.locator("#widget-url").fill(JSON.stringify(ai,null,2));
  await page.locator("#widget-fetch").click();
  await expect(page.locator("#widget-sample h3")).toHaveText("Session");
  await expect(page.locator("#widget-grid .widget-card")).toHaveCount(0);
  await page.locator("#widget-save").click();
  for (const [id,name] of [["pulse","Market pulse"],["watchlist","Watchlist"],["clocks","World clock"]]) {
    await page.locator("#widget-add").click();
    await page.locator('[data-starter="'+id+'"]').click();
    await expect(page.locator("#widget-sample h3")).toHaveText(name);
    await fit(page);
    await page.locator("#widget-save").click();
  }
  await page.reload();
  await expect(page.locator("#widget-grid h3")).toHaveText(["Session","Market pulse","Watchlist","World clock"]);
  await fit(page);
});
