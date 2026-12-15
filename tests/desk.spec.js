import {test,expect} from "@playwright/test";
import {choose} from "./room-helpers.js";

const desktop=new URL("../desktop/room.html",import.meta.url).href;
const btc="series:BTC",clock="widget:example.world-clock";
const panes=page=>page.locator("main>[data-area]:visible");
const area=id=>'main>[data-area="'+id+'"]';

test.beforeEach(async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.context().setOffline(true);
  await page.goto(desktop);
  await expect(page.locator("#desk-layouts")).toBeVisible();
});

async function preset(page,id) {
  await page.locator("#desk-layouts").click();
  await page.locator('#desk-gallery [data-layout="'+id+'"]').click();
  await expect(page.locator("#desk-gallery")).toBeHidden();
}

async function addClock(page) {
  await page.locator('[data-desk="widget"]').click();
  await page.locator('[data-add="'+clock+'"]').click();
  await expect(page.locator("#desk-add")).toBeHidden();
}

async function areaAction(page,id,name) {
  const box=await page.locator(area(id)).boundingBox();
  await page.mouse.click(box.x+box.width/2,box.y+2,{button:"right"});
  await page.getByRole("menuitem",{name,exact:true}).click();
}

test("Trader desk gives each starter widget a separate area beside charts and chat",async({page})=>{
  await preset(page,"trader");
  const ids=[btc,"series:FNG","room","widget:example.solana-watchlist","widget:example.market-pulse",clock];
  await expect(panes(page)).toHaveCount(ids.length);
  for(const id of ids) await expect(page.locator(area(id))).toBeVisible();
  const dividers=page.locator("main>.ui-splitter:visible");
  await expect(dividers).toHaveCount(ids.length-1);
  const broken=await dividers.evaluateAll(bars=>bars.filter(bar=>{
    const rule=getComputedStyle(bar,"::before");
    const vertical=bar.getAttribute("aria-orientation")==="vertical";
    return rule.width!==(vertical?"1px":bar.clientWidth+"px") ||
      rule.height!==(vertical?bar.clientHeight+"px":"1px") || rule.backgroundColor==="rgba(0, 0, 0, 0)";
  }).map(bar=>bar.id));
  expect(broken).toEqual([]);
  for(const id of ids.filter(id=>id.startsWith("widget:"))) {
    await expect(page.locator(area(id)+" h3")).toHaveCount(1);
  }
});

test("repeated clock splits survive reload, close and undo independently",async({page})=>{
  await preset(page,"single");
  await expect(panes(page)).toHaveCount(1);
  await addClock(page);
  await addClock(page);
  const copy=clock+"~2";
  for(const id of [clock,copy]) {
    await expect(page.locator(area(id)+" .widget-time").first()).toBeVisible();
  }
  await page.reload();
  await expect(panes(page)).toHaveCount(3);
  const first=page.locator(area(clock)),second=page.locator(area(copy));
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  expect(await first.getAttribute("id")).not.toEqual(await second.getAttribute("id"));
  await areaAction(page,copy,"Close area");
  await expect(second).toBeHidden();
  await expect(first).toBeVisible();
  await page.locator('[data-desk="undo"]').click();
  await expect(second.locator(".widget-time").first()).toBeVisible();
  await expect(panes(page)).toHaveCount(3);
});

test("a named layout restores its split after switching presets and restarting",async({page})=>{
  await preset(page,"single");
  await addClock(page);
  const clockArea=page.locator(area(clock));
  await expect(clockArea).toBeVisible();
  const original=await clockArea.boundingBox();
  await page.locator("#desk-layouts").click();
  await page.locator("#layout-name").fill("BTC with clock");
  await page.locator("#save-layout button").click();
  await expect(page.locator("#desk-gallery")).toBeHidden();
  await preset(page,"single");
  await expect(clockArea).toBeHidden();
  await page.reload();
  await page.locator("#desk-layouts").click();
  await page.locator('[data-layout="saved"]').filter({hasText:"BTC with clock"}).click();
  await expect(panes(page)).toHaveCount(2);
  await expect(page.locator(area(btc))).toBeVisible();
  await expect(clockArea).toBeVisible();
  expect(await clockArea.boundingBox()).toEqual(original);
});

test("a saved empty area accepts another copy of an open chart without moving the original",async({page})=>{
  await preset(page,"single");
  await page.locator('[data-desk="right"]').click();
  await page.getByRole("menuitem",{name:"Empty area",exact:true}).click();
  const empty=page.locator("main>.empty-area");
  const original=await page.locator(area(btc)).boundingBox(),reserved=await empty.boundingBox();
  await page.locator("#desk-layouts").click();
  await page.locator("#layout-name").fill("Room for comparison");
  await page.locator("#save-layout button").click();
  await preset(page,"single");
  await page.reload();
  await page.locator("#desk-layouts").click();
  await page.locator('[data-layout="saved"]').filter({hasText:"Room for comparison"}).click();
  expect(await empty.boundingBox()).toEqual(reserved);
  await empty.getByRole("button",{name:"Choose widget"}).click();
  const picker=page.locator("#desk-add"),chart=picker.locator('[data-add="chart"]');
  await expect(chart).toHaveText(/Chart\s*Choose market/);
  await expect(picker.locator('[data-add="quote"],[data-add^="chart:"],[data-add^="series:"],[data-add^="tv:"]')).toHaveCount(0);
  await expect(page.locator("#chart-library")).toBeHidden();
  const logos=picker.locator(".widget-logo");
  await expect(logos).toHaveCount(3);
  for(const logo of await logos.all()) {
    await expect(logo).toHaveAttribute("src",/^data:image\//);
    await expect.poll(()=>logo.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  }
  await chart.click();
  await expect(page.getByRole("dialog",{name:"Choose a market"})).toBeVisible();
  await expect(page.locator("#symbol-search")).toBeFocused();
  const entry=page.locator('[data-chart="'+btc+'"]');
  await expect(entry.locator(".library-source small")).toHaveText("Copy");
  await entry.click();
  await expect(panes(page)).toHaveCount(2);
  expect(await page.locator(area(btc)).boundingBox()).toEqual(original);
  expect(await page.locator(area(btc+"~2")).boundingBox()).toEqual(reserved);
});

test("duplicated charts keep separate periods across reloads",async({page})=>{
  await preset(page,"single");
  await areaAction(page,btc,"Duplicate area");
  await expect(panes(page)).toHaveCount(2);
  const first=area(btc)+" .pair-period",copy=area(btc+"~2")+" .pair-period";
  await choose(page,copy,"4h");
  await expect(page.locator(first)).toHaveText("1h");
  await expect(page.locator(copy)).toHaveText("4h");
  await page.reload();
  await expect(page.locator(first)).toHaveText("1h");
  await expect(page.locator(copy)).toHaveText("4h");
});

test("installing from the desk honors placement without a Markets area and removes every copy",async({page})=>{
  await preset(page,"single");
  const custom="widget:user.first-widget";
  const source={format:"afterbell.widget/v1",id:"user.first-widget",name:"My notes",version:"1.0.0",
    blocks:[{type:"text",text:"Keep this next to BTC"}]};
  await page.locator('[data-desk="widget"]').click();
  await choose(page,"#desk-direction","Split left");
  await page.locator("#desk-import").click();
  await page.locator("#widget-file").setInputFiles({name:"widget.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(source))});
  await page.locator("#widget-save").click();
  await expect(page.locator(area(custom))).toContainText("Keep this next to BTC");
  await expect(page.locator("#market")).toBeHidden();
  const widgetBox=await page.locator(area(custom)).boundingBox();
  expect(widgetBox.x+widgetBox.width).toBeLessThan((await page.locator(area(btc)).boundingBox()).x);
  await areaAction(page,custom,"Duplicate area");
  await expect(panes(page)).toHaveCount(3);
  await page.locator(area(custom+"~2")+" .widget-more").click();
  await page.locator("#widget-remove").click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Remove",exact:true}).click();
  await expect(panes(page)).toHaveCount(1);
  await page.locator('[data-desk="undo"]').click();
  await expect(page.locator('main>[data-area^="widget:user.first-widget"]')).toHaveCount(0);
  await page.reload();
  await expect(panes(page)).toHaveCount(1);
  await expect(page.locator(area(btc))).toBeVisible();
});

test("settings retarget the area after a preset swap and stay accessible without chat",async({page})=>{
  await preset(page,"single");
  await page.locator('[data-desk="settings"]').click();
  await choose(page,"#desk-preset","Solana");
  await page.locator("#edit-areas").click();
  await expect(page.locator("#area-menu strong")).toHaveText("Chart");
  await page.keyboard.press("Escape");
  await preset(page,"single");
  await page.locator('[data-desk="settings"]').click();
  await page.locator("#desk-rpc").click();
  await expect(page.locator("#rpc-dialog")).toBeVisible();
});
