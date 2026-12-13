import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {catalog} from "../landing/site/src/catalog.mjs";
import {validateWidget} from "../previews/widget-format.js";
import release from "../landing/releases.json" with {type:"json"};

const web="http://127.0.0.1:5274/";
const tour=new URL("../landing/preview.html",import.meta.url).href;
const pages=["index","widgets","docs","widget-guide","download"];

async function download(page,link) {
  const event=page.waitForEvent("download");
  await link.click();
  const result=await event;
  expect(await result.failure()).toBeNull();
  return result;
}

test("every landing view has one headline, local assets, 44px controls and aligned actions",async({page})=>{
  test.setTimeout(60000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("requestfailed",r=>errors.push(r.url()));
  page.on("request",r=>{if(!r.url().startsWith(web))errors.push(r.url());});
  for (const name of pages) {
    await page.goto(web+name+".html");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator(".site-head .brand .icon-logo")).toHaveAttribute("src","./assets/nav-mark.svg");
    await expect(page.locator(".site-foot .brand .icon-logo")).toHaveAttribute("src","./assets/favicon-48.png");
    await expect(page.locator("#nav a").first()).toHaveCSS("font-weight","400");
    await expect(page.locator(".top-actions .btn")).toHaveCSS("font-weight","400");
    await expect(page.getByRole("navigation",{name:"Footer"}).getByRole("heading")).toHaveText(["Explore","Learn","Support"]);
    await page.evaluate(()=>document.fonts.ready);
    if (name==="index") {
      await expect(page.locator(".hero h1 em")).toHaveCSS("font-style","italic");
      await expect(page.locator(".hero h1 em")).toHaveCSS("font-family",/Instrument Serif/);
      await expect(page.locator(".hero .primary")).toHaveCSS("font-family",/Roboto/);
      const artwork=await page.locator(".pulse-stage").evaluate(el=>getComputedStyle(el,"::before").backgroundImage);
      expect(artwork).toContain("/assets/gauntlet.png");
      expect(await page.evaluate(()=>[...document.fonts].some(f=>f.family.includes("Instrument Serif") && f.status==="loaded"))).toBe(true);
    }
    for (const width of [320,390,680,760,761,768,980,1081,1280,1440]) {
      await page.setViewportSize({width,height:820});
      const problems=await page.evaluate(async()=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const problems=[];
        if(document.documentElement.scrollWidth!==innerWidth)problems.push("viewport");
        const visible=n=>n.getClientRects().length>0;
        for(const n of document.querySelectorAll("h1,.terminal-stage,.template,.widget-card,.widget-stats strong,button,a.btn,.site-foot a,.action-row,.platform,.plot,.prose,.nav-inner")) {
          if(!visible(n))continue;
          const rect=n.getBoundingClientRect();
          if(n.scrollWidth>n.clientWidth+1 || rect.left<-.5 || rect.right>innerWidth+.5)problems.push([n.className,n.textContent.trim().slice(0,24),"width"]);
          if(n.matches("button,.btn,.site-foot a") && rect.height<44)problems.push([n.textContent.trim(),"touch",rect.height]);
          if(n.matches(".widget-stats strong") && rect.height>22)problems.push(["wrapped quote",n.textContent]);
          if(n.matches(".action-row")) {
            const tops=[...n.children].filter(visible).map(b=>b.getBoundingClientRect().top);
            if(Math.max(...tops)-Math.min(...tops)>1) problems.push(["misaligned",n.textContent]);
          }
        }
        if(document.querySelector("h1").previousElementSibling)problems.push("decorative label");
        if([...document.images].some(i=>!i.naturalWidth)) problems.push("image");
        return problems;
      });
      expect(problems,name+" at "+width).toEqual([]);
    }
  }
  expect(errors).toEqual([]);
});

test("terminal controls change the sample chart without signing in or contacting a market provider",async({page})=>{
  await page.goto(web);
  await page.locator('.hero a[href="#terminal-preview"]').click();
  await expect(page.locator("#chart canvas").first()).toBeVisible();
  await expect(page.locator("#terminal-preview")).toBeInViewport();
  const pulse=page.locator('[data-view="pulse"]');
  for (const symbol of ["BONK","PYTH","JUP"]) {
    await page.locator('[data-ticker="'+symbol+'"]').click();
    await expect(page.locator("#asset")).toContainText(symbol+" / USDC");
    await expect(pulse.locator(".widget-meta")).toContainText(symbol+" / USDC");
    await expect(page.locator("[data-ticker][aria-pressed=true]")).toHaveCount(1);
  }
  for (const [i,range] of ["1 hour","4 hours","1 day","1 week"].entries()) {
    await page.locator('[data-range="'+i+'"]').click();
    await expect(page.locator("#chart")).toHaveAttribute("aria-label",new RegExp(range));
    const [,high,low,volume]=await page.locator("#preview-stats dd").allTextContents();
    await expect(pulse.locator(".widget-stats strong")).toHaveText([high,low,volume.replace(" USDC","")]);
  }
  await page.locator(".hero .primary").click();
  await expect(page).toHaveURL(web+"download.html");
});

test("sample shortcuts, chart styles and expanded panels follow the selected market",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(web);
  const chart=page.locator("#chart");
  const bonk=page.locator('[data-market="BONK"]');
  await bonk.focus();
  await bonk.press("Enter");
  await expect(page.locator("#terminal-preview")).toBeFocused();
  await expect(chart).toBeInViewport();
  await expect(chart).toHaveAttribute("aria-label",/BONK candlestick example, 1 day, -3.12%/);
  await page.getByRole("button",{name:"Line chart",exact:true}).click();
  await page.getByRole("button",{name:"4H",exact:true}).click();
  await expect(chart).toHaveAttribute("aria-label",/BONK line example, 4 hours/);
  await expect(page.locator("#sample-period")).toContainText("4h");
  await expect(bonk.locator(".market-move")).toHaveText("-1.44%");
  await page.locator("#focus-chart").click();
  await expect(page.locator(".conversation")).toBeHidden();
  await expect(page.locator(".side-charts")).toBeHidden();
  await expect(chart.locator("canvas").first()).toBeVisible();
  await page.locator("#focus-chart").click();
  await expect(page.locator(".conversation")).toBeVisible();
  await page.locator('[data-ticker="PYTH"]').click();
  await expect(chart).toHaveAttribute("aria-label",/PYTH line example, 4 hours/);
  await expect(page.locator('[data-market="PYTH"]')).toHaveAttribute("aria-current","true");
  await expect(page.locator("#pulse-card")).toContainText("PYTH / USDC");
  await page.getByRole("button",{name:"Candlesticks",exact:true}).click();
  await expect(chart).toHaveAttribute("aria-label",/PYTH candlestick example, 4 hours/);
});

test("the palm moves toward the widget on scroll, reverses and respects reduced motion",async({page})=>{
  await page.goto(web);
  await page.evaluate(()=>document.fonts.ready);
  const stage=page.locator(".pulse-stage");
  const offsets=progress=>stage.evaluate(async(el,p)=>{
    const rect=el.getBoundingClientRect();
    scrollBy(0,rect.top-innerHeight+p*(innerHeight+rect.height));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const shift=style=>parseFloat(style.translate.split(" ")[1])||0;
    return [shift(getComputedStyle(el,"::before")),shift(getComputedStyle(el.querySelector("#pulse-card")))];
  },progress);
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:"no-preference"});
    const start=await offsets(.32),end=await offsets(.66);
    expect(start[0]-end[0]).toBeGreaterThan(5);
    expect(end[1]).toBeGreaterThan(start[1]);
    const back=await offsets(.32);
    expect(Math.abs(back[0]-start[0])).toBeLessThan(1);
    await page.emulateMedia({reducedMotion:"reduce"});
    expect(await offsets(.32)).toEqual([0,0]);
    expect(await offsets(.66)).toEqual([0,0]);
  }
});

test("customized Market pulse exports the same blocks that open in the editor, including offline",async({page,context})=>{
  for (const address of [web,tour]) {
    await context.setOffline(address===tour);
    await page.goto(address);
    await page.setViewportSize({width:320,height:640});
    const card=page.locator("#pulse-card");
    await page.getByLabel("Price trend",{exact:true}).uncheck();
    await page.getByLabel("Local clock",{exact:true}).check();
    await expect(card.locator(".widget-trend")).toHaveCount(0);
    await expect(card.locator(".widget-time")).toBeVisible();
    await expect(card.locator(".widget-stats strong")).toHaveCount(3);
    const result=await download(page,page.locator("#save-pulse"));
    const saved=validateWidget(JSON.parse(await readFile(await result.path(),"utf8")));
    expect(saved.blocks.map(block=>block.type)).toEqual(["quote","stats","clock"]);
    expect(saved.blocks[0].trend).toBe(false);
    expect(saved.blocks[2].zone).toBe(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone));
    await page.locator("#edit-pulse").click();
    await expect(page.locator("#source")).toBeVisible();
    expect(JSON.parse(await page.locator("#source").inputValue())).toEqual(saved);
    await page.locator("#nav [data-page=index]").evaluate(a=>a.click());
    await page.getByLabel("High, low and volume",{exact:true}).uncheck();
    await expect(card.locator(".widget-stats")).toHaveCount(0);
    await page.locator("#edit-pulse").click();
    await expect(page.locator("#editor-preview .widget-stats")).toHaveCount(0);
  }
});

test("compact menus, links to docs and cross-page editor targets work with keyboard",async({page})=>{
  await page.setViewportSize({width:320,height:640});
  await page.goto(web);
  const toggle=page.getByRole("button",{name:"Menu",exact:true});
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#nav a").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.locator("#nav a[data-page=docs]").click();
  await page.locator(".contents-toggle").click();
  await page.locator('a[href="#pairing"]').first().click();
  await expect(page.locator("#pairing h2")).toBeInViewport();
  await page.locator(".contents-toggle").click();
  await page.locator(".contents .crosslink").first().click();
  await page.locator(".contents-toggle").click();
  await page.locator('.contents a[href="#editor"]').click();
  await expect(page.locator("#source")).toBeInViewport();
  await expect(page.locator("#editor h2")).toBeInViewport();
});

test("all JSON downloads import into the offline desktop room and the kit includes the schema and prompt",{tag:"@acceptance"},async({page,browser})=>{
  test.setTimeout(50000);
  await page.goto(web+"widgets.html");
  const kit=await download(page,page.locator(".page-head [download]"));
  const files=JSON.parse(execFileSync("python3",["-c",
    "import json,sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))",await kit.path()],{encoding:"utf8"}));
  expect(files["prompt.txt"]).toContain("afterbell.widget/v1");
  expect(Object.keys(files)).toHaveLength(catalog.length+4);
  expect(JSON.parse(files["widget.schema.json"]).title).toContain("decapm");
  const app=await browser.newPage();
  try {
    await app.context().setOffline(true);
    await app.goto(new URL("../frontend/room.html#markets",import.meta.url).href);
    await app.locator("#widget-switch").click();
    for (const [i,{slug,widget}] of catalog.entries()) {
      const link=page.locator('[data-template="'+slug+'"] [download]');
      const item=await download(page,link);
      const json=await readFile(await item.path(),"utf8");
      expect(validateWidget(JSON.parse(json))).toEqual(widget);
      expect(JSON.parse(files[slug==="pulse"?"widget.json":"examples/"+slug+".json"])).toEqual(widget);
      if(i)await app.locator("#widget-add").click();
      await app.locator("#widget-file").setInputFiles({name:item.suggestedFilename(),mimeType:"application/json",buffer:Buffer.from(json)});
      await expect(app.locator("#widget-sample h3")).toHaveText(widget.name);
      await app.locator("#widget-save").click();
    }
    await app.reload();
    await expect(app.locator("#widget-grid h3")).toHaveText(catalog.map(c=>c.widget.name));
  } finally {await app.close();}
});

test("the guide validates an edited template and exports only supported data",async({page,context})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"]);
  await page.goto(web+"widgets.html");
  await page.locator('[data-template=clocks] a:not([download])').click();
  await expect(page.locator("#editor-preview h3")).toHaveText("World clock");
  await page.locator("#copy-prompt").click();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain("afterbell.widget/v1");
  const source=page.locator("#source"),save=page.locator("#save-widget");
  const initial=JSON.parse(await source.inputValue());
  for(const invalid of ["{"," ".repeat(16385),JSON.stringify({...initial,script:"evil()"})]) {
    await source.fill(invalid);
    await expect(save).toBeDisabled();
    await expect(source).toHaveAttribute("aria-invalid","true");
    await expect(page.locator("#editor-preview")).toBeHidden();
  }
  const edited={...initial,id:"test.desk",name:"Seoul desk",blocks:[initial.blocks[0],{type:"text",text:"<img src=x>"}]};
  await source.fill(JSON.stringify(edited));
  await expect(page.locator("#editor-preview h3")).toHaveText(edited.name);
  await expect(page.locator("#editor-preview img")).toHaveCount(0);
  const out=await download(page,save);
  expect(out.suggestedFilename()).toBe("widget.json");
  expect(validateWidget(JSON.parse(await readFile(await out.path(),"utf8")))).toEqual(edited);
  await page.locator("#reset-widget").click();
  await expect(page.locator("#editor-preview h3")).toHaveText(initial.name);
});

test("the download page exposes only staged installers and matches release checksums",async({page,context,request})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"]);
  await page.goto(web+"download.html");
  const published=await (await request.get(web+"SHA256SUMS.txt")).text();
  for(const [index,f] of release.files.entries()) {
    const name="decapm-"+release.version+"-"+f.target;
    const card=page.locator(".platform").nth(index);
    await expect(card.locator(".action-row > .copy-hash")).toHaveCount(1);
    const link=card.locator("a[download]");
    if(await link.count()) {
      await expect(link).toHaveAttribute("href","./"+name);
      await expect(card.locator(".action-row > a[download]")).toHaveCount(1);
      const head=await request.head(web+name);
      expect(head.ok()).toBeTruthy();
      expect(Number(head.headers()["content-length"])).toBe(f.size);
      const local=fileURLToPath(new URL("../landing/dist/"+name,import.meta.url));
      await page.locator("#installer-file").setInputFiles(local);
      await expect(page.locator("#installer-status")).toHaveText(
        "SHA-256 matches this release for "+f.platform+" · "+f.cpu+".",{timeout:30000});
    } else {
      await expect(card).toContainText("Build unavailable");
      expect((await request.head(web+name)).status()).toBe(404);
    }
    await card.locator(".copy-hash").click();
    expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(f.sha256);
    expect(published).toContain(f.sha256+"  "+name);
  }
});

test("portable copy can navigate, preview and download a template with the network disabled",async({page,context})=>{
  await context.setOffline(true);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(tour);
  await expect(page.locator(".hero-art")).toHaveAttribute("src",/^data:image\/webp;base64,/);
  await expect(page.locator("body")).toHaveClass(/\bhome\b/);
  await page.locator("#nav [data-page=widgets]").click();
  await expect(page.locator("body")).not.toHaveClass(/\bhome\b/);
  const visible=page.locator("[data-route=widgets]");
  await expect(visible).toBeVisible();
  const out=await download(page,visible.locator("[data-template=pulse] [download]"));
  expect(JSON.parse(await readFile(await out.path(),"utf8"))).toEqual(catalog[0].widget);
  await visible.locator("[data-template=sessions] a:not([download])").click();
  await expect(page.locator("#editor-preview h3")).toHaveText("Trading sessions");
  await page.locator("#nav [data-page=docs]").click();
  await expect(page.locator("[data-route=docs] h1")).toBeVisible();
  await page.locator(".nav-inner .brand").click();
  await expect(page.locator(".hero")).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/\bhome\b/);
  expect(await page.evaluate(()=>[...document.images].every(i=>i.naturalWidth>0))).toBeTruthy();
  expect(errors).toEqual([]);
});

test("candidate headers allow the local site and keep backup and privacy information reachable",async({page})=>{
  const headers=await readFile(new URL("../landing/dist/_headers",import.meta.url),"utf8");
  const rules=Object.fromEntries(headers.split("\n").filter(s=>s.startsWith("  ")).map(line=>{
    const i=line.indexOf(":");
    return [line.slice(0,i).trim(),line.slice(i+1).trim()];
  }));
  expect(rules["Content-Security-Policy"]).toContain("script-src 'self'");
  const violations=[];
  page.on("console",entry=>{if (/content security policy/i.test(entry.text())) violations.push(entry.text());});
  await page.route(/\.html(?:\?|$)/,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,headers:{...response.headers(),...rules}});
  });
  await page.goto(web+"index.html");
  await page.locator("footer").getByRole("link",{name:"Privacy"}).click();
  await expect(page.locator("#privacy h2")).toBeInViewport();
  await expect(page.locator("#storage")).toContainText(".abchat");
  await expect(page.locator("#storage")).toContainText(".abmove");
  await expect(page.locator("#storage")).toContainText("Move from another device");
  await expect(page.locator("#protocol")).toContainText("no message charges");
  await page.goto(web+"widget-guide.html#editor");
  await expect(page.locator("#editor-preview h3")).toBeVisible();
  await expect(page.locator("#save-widget")).toBeEnabled();
  expect(violations).toEqual([]);
});

test("all relative site links resolve, including document fragments and staged assets",async({page,request})=>{
  test.setTimeout(80000);
  const anchors=new Map(),links=new Set();
  for (const name of pages) {
    await page.goto(web+name+".html");
    const info=await page.evaluate(()=>({
      ids:[...document.querySelectorAll("[id]")].map(e=>e.id),
      hrefs:[...document.querySelectorAll("a[href],link[href],script[src],img[src]")].map(e=>e.href||e.src)
    }));
    anchors.set(page.url(),new Set(info.ids));
    expect(new Set(info.ids).size).toBe(info.ids.length);
    for(const url of info.hrefs) if(url.startsWith(web)) links.add(url);
  }
  for(const href of links) {
    const url=new URL(href);
    const hash=url.hash.slice(1);
    url.hash=url.search="";
    if (hash) expect(anchors.get(url.href)?.has(hash),href).toBe(true);
    if (!anchors.has(url.href)) expect((await request.head(url.href)).ok(),href).toBe(true);
  }
});

test("docs search supports keyboard navigation, focus return and links into both guides",{tag:"@acceptance"},async({page})=>{
  await page.goto(web);
  await page.setViewportSize({width:320,height:568});
  const trigger=page.locator("#open-search"),input=page.locator("#search-input");
  const selected=page.getByRole("option",{selected:true});
  await trigger.click();
  await expect(input).toBeFocused();
  await input.fill("missing <img src=x>");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(page.locator("#search-count")).toContainText("No matches");
  await input.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Control+k");
  await input.fill("backup");
  await expect(selected).toContainText("Backup & recovery");
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-activedescendant","search-result-1");
  await input.press("ArrowUp");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await input.press("Enter");
  await expect(page).toHaveURL(web+"docs.html#storage");
  await expect(page.locator("#storage h2")).toBeInViewport();
  await page.keyboard.press("Meta+k");
  await input.fill("check an update");
  await selected.click();
  await expect(page).toHaveURL(web+"widget-guide.html#check-update");
  await expect(page.locator("#compare-widget")).toBeInViewport();
});

test("template filters match block types and the editor can fork a private copy",async({page,context})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"]);
  await page.goto(web+"widgets.html");
  await page.setViewportSize({width:390,height:844});
  for (const [label,types] of Object.entries({Markets:["quote","stats"],Clocks:["clock"],All:[],Notes:["text"]})) {
    await page.locator('[data-filter="'+label+'"]').click();
    const expected=catalog.filter(entry=>!types.length || entry.widget.blocks.some(b=>types.includes(b.type)));
    await expect(page.locator(".library .template:visible h3")).toHaveText(expected.map(entry=>entry.widget.name));
    await expect(page.locator("#template-count")).toHaveText(String(expected.length));
    await expect(page.locator(".filters [aria-pressed=true]")).toHaveText(label);
  }
  await page.getByRole("link",{name:"Edit Seoul session"}).click();
  const source=page.locator("#source"),original=await source.inputValue();
  await page.locator("[data-sample=BONK]").click();
  await expect(page.locator("#editor-preview .widget-meta")).toContainText("BONK / USDC");
  await expect(source).toHaveValue(original);
  await page.locator("#fork-widget").click();
  const fork=validateWidget(JSON.parse(await source.inputValue()));
  expect(fork.id).not.toBe(JSON.parse(original).id);
  expect(fork.blocks).toEqual(JSON.parse(original).blocks);
  await page.locator("#copy-widget").click();
  expect(JSON.parse(await page.evaluate(()=>navigator.clipboard.readText()))).toEqual(fork);
  await page.locator("#reset-widget").click();
  await expect(source).toHaveValue(original);
});

test("local files use the app's size, UTF-8 and update checks without losing the draft",async({page})=>{
  await page.goto(web+"widget-guide.html#editor");
  const source=page.locator("#source"),previous=page.locator("#previous-input");
  const original=await source.inputValue(),widget=JSON.parse(original);
  const file=buffer=>({name:"widget.json",mimeType:"application/json",buffer});
  for (const bad of [Buffer.alloc(16385),Buffer.from([255]),Buffer.from('{"script":"bad"}')]) {
    await page.locator("#widget-input").setInputFiles(file(bad));
    await expect(page.locator("#file-status")).toContainText("Could not open file");
    await expect(source).toHaveValue(original);
  }
  await previous.setInputFiles(file(Buffer.from(original)));
  const result=page.locator("#comparison");
  await expect(result).toContainText("higher version");
  await source.fill(JSON.stringify({...widget,id:"other.id",version:"1.0.1"}));
  await expect(result).toContainText("Different IDs");
  await source.fill("{");
  await expect(result).toContainText("Fix the JSON");
  await source.fill(JSON.stringify({...widget,version:"1.0.10"}));
  await expect(result).toContainText("Version change only");
  await previous.setInputFiles(file(Buffer.from("invalid")));
  await expect(result).toContainText("Could not open file");
  await expect(result.locator("li")).toHaveCount(0);
});

test("portable docs search, deep links and draft switching stay usable offline",async({page,context})=>{
  await context.setOffline(true);
  const remote=[];
  page.on("request",r=>{if(/^https?:/.test(r.url())) remote.push(r.url());});
  await page.goto(tour+"#docs/workspace");
  await expect(page.locator("#workspace h2")).toBeInViewport();
  await expect(page.locator("#docs-contents [aria-current]")).toHaveText("Set up your desk");
  const find=async text=>{
    await page.locator("#open-search").click();
    await page.locator("#search-input").fill(text);
    await page.locator("#search-input").press("Enter");
  };
  await find("Seoul session");
  await expect(page.locator("#editor-preview h3")).toHaveText("Seoul session");
  await page.locator("#fork-widget").click();
  const source=page.locator("#source"),draft=await source.inputValue();
  await find("World clock");
  await expect(page.locator("#editor-preview h3")).toHaveText("World clock");
  await page.goBack();
  await expect(source).toHaveValue(draft);
  await page.locator('#widget-guide-contents a[href="#widget-guide/sharing"]').click();
  await expect(page.locator("#sharing h2")).toBeInViewport();
  await page.locator("#widget-guide-contents .crosslink").first().click();
  await expect(page.locator("[data-route=docs]")).toBeVisible();
  expect(remote).toEqual([]);
});

test("downloaded example validates, updates and rolls back in the offline desktop room",{tag:"@acceptance"},async({page,context},info)=>{
  await context.setOffline(true);
  await page.goto(tour+"#widget-guide/check-update");
  const zip=await download(page,page.locator("#check-update [download]"));
  expect(zip.suggestedFilename()).toBe("decapm-widget-example.zip");
  const dir=info.outputPath("example");
  execFileSync("python3",["-c","import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;z.extractall(sys.argv[2])",await zip.path(),dir]);
  const current=join(dir,"widget.json"),next=join(dir,"next","widget.json");
  expect(execFileSync(process.execPath,["check-widget.mjs",next,current],{cwd:dir,encoding:"utf8"})).toContain("desk.seoul v1.0.1");
  await page.locator("#widget-input").setInputFiles(next);
  await page.locator("#previous-input").setInputFiles(current);
  await expect(page.locator("#comparison")).toContainText("1.0.0 → 1.0.1");
  await expect(page.locator("#comparison")).toContainText("America/New_York");
  const diff=await page.locator("#comparison li").allTextContents();
  const output=await download(page,page.locator("#save-widget"));
  await page.goto(new URL("../desktop/room.html#markets",import.meta.url).href);
  await page.locator("#widget-switch").click();
  await page.locator("#widget-file").setInputFiles(current);
  await page.locator("#widget-save").click();
  const clocks=page.locator("#widget-grid .widget-clock b");
  await expect(clocks).toHaveText(["Seoul"]);
  await page.locator("#widget-add").click();
  await page.locator("#widget-file").setInputFiles({name:"widget.json",mimeType:"application/json",buffer:await readFile(await output.path())});
  for (const line of diff) await expect(page.locator("#widget-changes")).toContainText(line);
  await page.locator("#widget-save").click();
  await page.reload();
  await expect(clocks).toHaveText(["Seoul","New York"]);
  await page.locator("#widget-grid .widget-more").click();
  await page.locator("#widget-revert").click();
  await page.locator("#widget-save").click();
  await page.reload();
  await expect(clocks).toHaveText(["Seoul"]);
});

test("file checks run locally and reject both size changes and same-size content changes",async({page,context})=>{
  await context.setOffline(true);
  await page.goto(tour+"#download");
  const file=page.locator("#installer-file");
  const status=page.locator("#installer-status");
  const button=page.locator("#installer-check");
  const requests=[];
  page.on("request",r=>requests.push(r.url()));
  const pick=async value=>{
    const chooser=page.waitForEvent("filechooser");
    await button.click();
    await (await chooser).setFiles({name:"test.zip",mimeType:"application/zip",buffer:Buffer.from(value)});
  };
  await pick("ZIP");
  await expect(status).toContainText("size doesn’t match");
  // A small deterministic release descriptor exercises both hash paths
  // even when a source checkout has no installers.
  const card=page.locator(".platform").first();
  expect(await card.getAttribute("data-bytes")).toBe(String(release.files[0].size));
  await card.evaluate(el=>{
    el.dataset.bytes="3";
    el.querySelector(".copy-hash").dataset.copy="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  });
  await pick("abc");
  await expect(status).toContainText("SHA-256 matches this release for macOS · Apple silicon");
  await pick("abd");
  await expect(status).toContainText("SHA-256 does not match");
  await expect(button).toBeEnabled();
  expect(await file.evaluate(element=>element.files.length)).toBe(0);
  expect(requests).toEqual([]);
});

test("local landing previews Bitcoin, sentiment and one public room and links both guides without market requests",async({page})=>{
  const thirdParty=[];
  page.on("request",r=>{if(/^https?:/.test(r.url()) && !r.url().startsWith(web)) thirdParty.push(r.url());});
  await page.goto(web);
  await expect(page.locator(".hero h1")).toContainText("built from widgets");
  await expect(page.locator(".hero .lede")).toContainText("locally");
  await expect(page.locator(".conversation h2")).toContainText("Global chat");
  await expect(page.locator(".chrome small")).toHaveText("Sample data");
  for(const id of ["#sample-bitcoin","#sample-fear","#chart"]) await expect(page.locator(id+" canvas").first()).toBeVisible();
  await page.locator('.demo-note a[href$="#charts"]').click();
  await expect(page.locator("#charts h2")).toBeInViewport();
  await expect(page.locator("#charts")).toContainText("CBOE:VIX");
  await expect(page.locator("#charts")).toContainText("Alternative.me");
  await page.goto(web);
  await page.locator('.home-end a[href$="#global-chat"]').click();
  await expect(page.locator("#global-chat h2")).toBeInViewport();
  await expect(page.locator("#global-chat")).toContainText("Add to draft");
  await expect(page.locator("#privacy")).toContainText("relay.primal.net");
  expect(thirdParty).toEqual([]);
});
