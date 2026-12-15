import {test,expect} from "@playwright/test";
import {login,send,choose as selectOption} from "./room-helpers.js";
import {readFile} from "node:fs/promises";

const room=new URL("../frontend/room.html",import.meta.url).href;
const desktop=new URL("../desktop/room.html",import.meta.url).href;
const layoutKey="afterbell-areas-v1";
const size={width:1440,height:900};
const menu="#area-menu";
const clock="widget:example.world-clock";

async function start(page,url=room,viewport=size) {
  await page.setViewportSize(viewport);
  await page.context().setOffline(true);
  await page.goto(url);
  await expect(page.locator("#pair")).toHaveText("JUP / USDC");
  await page.evaluate(()=>document.fonts.ready);
}
// These geometry tests need the original three panes. Select the same
// preset that upgraded users can retain, and exercise the new preset UI.
async function startSolana(page,url=room) {
  await start(page,url);
  await page.locator("#room .layout-button").click();
  await selectOption(page,"#desk-preset","Solana");
  await page.locator("#layout-dialog [data-close].primary").click();
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(3);
}
const item=(page,name)=>page.getByRole("menuitem",{name,exact:true});
const pane=(page,id)=>page.locator('[data-area="'+id+'"]');
const box=(page,id)=>pane(page,id).boundingBox();
const choose=(page,id)=>page.locator('[data-component="'+id+'"]').click();
const chooser=(page,id="empty")=>pane(page,id).getByRole("button",{name:"Choose widget"});
async function clickCorner(page,id,corner) {
  const {x,y,width,height}=await box(page,id);
  const point=[x+(corner.endsWith("right")?width-6:6),y+(corner.startsWith("bottom")?height-6:6)];
  await page.mouse.move(...point);
  await expect(pane(page,id)).toHaveAttribute("data-corner",corner);
  await page.mouse.click(...point);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(menu)).toBeHidden();
}
async function options(page,id,edge="top") {
  const {x,y,width,height}=await box(page,id);
  const px=edge==="left"?x+2:edge==="right"?x+width-2:x+width/2;
  const py=edge==="top"?y+2:edge==="bottom"?y+height-2:y+height/2;
  await page.mouse.click(px,py,{button:"right"});
  await expect(page.locator(menu)).toBeVisible();
  await expect(page.locator(menu+" [data-nearest]")).toHaveAttribute("data-edge",edge);
}
async function insert(page,id,edge,other) {
  await options(page,id,edge);
  await page.locator(menu+' [data-edge="'+edge+'"]').click();
  await choose(page,other);
  await expect(pane(page,other)).toBeVisible();
  await expect(page.locator(menu)).toBeHidden();
}
async function drag(page,from,to,escape=false) {
  const {mouse}=page;
  await mouse.move(...from);
  await mouse.down();
  await mouse.move(...to,{steps:8});
  if(escape) await page.keyboard.press("Escape");
  await mouse.up();
}
async function pop(page) {
  await pane(page,"room").hover();
  const [child]=await Promise.all([page.waitForEvent("popup"),page.locator("#pop-chat").click()]);
  await expect(child.locator("#room")).toBeVisible();
  await expect(page.locator("#room")).toHaveCount(0);
  return child;
}

test("the offline desk and detached chat share the decapm mark and window icon",async({page})=>{
  const asset=async name=>(await readFile(new URL("../desktop/assets/"+name,import.meta.url))).toString("base64");
  const mark="data:image/svg+xml;base64,"+await asset("nav-mark.svg");
  const icon="data:image/png;base64,"+await asset("favicon-48.png");
  await start(page,desktop);
  await expect(page.locator("#desk-bar")).not.toContainText("decapm");
  await expect(page.locator(".desk-brand")).toHaveAttribute("alt","decapm");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href",icon);
  const chat=await pop(page);
  await expect(chat).toHaveTitle("decapm · Chat");
  await expect(chat.locator('link[rel="icon"]')).toHaveAttribute("href",icon);
  for(const image of [page.locator(".desk-brand"),chat.locator(".room-title img")]) {
    await expect(image).toHaveAttribute("src",mark);
    await image.evaluate(img=>img.decode());
    await expect(image).toHaveCSS("background-image","none");
    await expect(image).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
  }
});

test("all four edges and both sides of a divider open an accessible, bounded area menu",async({page})=>{
  await start(page);
  for(const [id,edge] of [["quote","top"],["market","left"],["room","right"],["room","bottom"]]) {
    await options(page,id,edge);
    await expect(page.locator(menu)).toBeInViewport({ratio:1});
    const controls=await page.locator(menu+" [data-edge]").evaluateAll(list=>list.map(b=>{
      const r=b.getBoundingClientRect();return [r.y,r.height,r.width,b.scrollWidth-b.clientWidth];
    }));
    expect(controls.length).toBe(4);
    expect(controls.every(([y,h,w,overflow])=>Math.abs(y-controls[0][0])<=1 && h>=44 && w>=44 && overflow===0)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(pane(page,id)).toBeFocused();
  }
  const bar=await page.locator("#chat-split").boundingBox();
  for(const [x,label] of [[bar.x+1,"Chart"],[bar.x+bar.width-1,"Chat"]]) {
    await page.mouse.click(x,bar.y+160,{button:"right"});
    await expect(page.locator(menu+" strong")).toHaveText(label);
    await page.keyboard.press("Escape");
  }
  await pane(page,"market").press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  await expect(item(page,"Split left")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#area-preview")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(item(page,"Change area")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#composer input").click({button:"right"});
  await expect(page.locator(menu)).toBeHidden();
});

test("independent flat chart, trades, chat, markets and clock panels resize, undo and reopen in place",async({page})=>{
  await startSolana(page);
  const startMarket=await box(page,"market"),startChat=await box(page,"room");
  await insert(page,"quote","right","trades");
  expect(await box(page,"market")).toEqual(startMarket);
  expect(await box(page,"room")).toEqual(startChat);
  await expect(page.locator("#trades-area #trade-panel")).toBeVisible();
  await expect(page.locator("#trades-toggle")).toBeHidden();
  await insert(page,"market","left",clock);
  await expect(pane(page,clock).locator(".widget-time").first()).toBeVisible();
  const flat=await page.locator("main>[data-area]:visible").evaluateAll(elements=>elements.map(el=>{
    const s=getComputedStyle(el);
    return [s.backgroundColor,s.borderRadius,s.borderWidth,s.boxShadow];
  }));
  expect(flat).toEqual(Array(5).fill(["rgba(0, 0, 0, 0)","0px","0px","none"]));
  const split=page.locator('.ui-splitter[aria-controls="quote trades-area"]');
  const initial=await box(page,"trades");
  const b=await split.boundingBox(),a=[b.x+4,b.y+40],end=[a[0]+55,a[1]];
  await drag(page,a,end,true);
  expect(await box(page,"trades")).toEqual(initial);
  await drag(page,a,end);
  const moved=await box(page,"trades");
  expect(moved.width).toBe(initial.width-55);
  await page.reload();
  await expect(pane(page,clock)).toBeVisible();
  expect(await box(page,"trades")).toEqual(moved);
  await options(page,"trades");
  await item(page,"Close area").click();
  await expect(page.locator("#trades-toggle")).toBeVisible();
  await options(page,"quote");
  await item(page,"Undo layout change").click();
  expect(await box(page,"trades")).toEqual(moved);
  await page.locator("#trades-area h2").dblclick();
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(1);
  await expect(page.locator("#trades-area #trade-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await box(page,"trades")).toEqual(moved);
});

test("widget dimensions can shrink independently and standard undo stays out of the chat draft",async({page})=>{
  const pulse="widget:example.market-pulse";
  await page.addInitScript(({key,clock,pulse})=>{
    if(!localStorage.getItem(key)) {
      localStorage.setItem(key,JSON.stringify({desktop:{tree:{axis:"x",ratio:.42,
        a:{axis:"y",a:clock,b:pulse},b:"room"}}}));
    }
  },{key:layoutKey,clock,pulse});
  await start(page,desktop);
  const original=await box(page,clock);
  await pane(page,clock).press("Alt+l");
  const width=page.getByRole("slider",{name:"Widget width"});
  const height=page.getByRole("slider",{name:"Widget height"});
  await width.press("Home");
  expect((await box(page,clock)).width).toBeLessThan(206);
  await height.press("Home");
  expect((await box(page,clock)).height).toBeLessThan(128);
  await page.keyboard.press("Control+z");
  expect((await box(page,clock)).height).toBe(original.height);
  expect((await box(page,clock)).width).toBeLessThan(206);
  await page.keyboard.press("Meta+z");
  expect(await box(page,clock)).toEqual(original);

  await height.press("Home");
  const compact=await box(page,clock);
  await page.getByRole("button",{name:"Done",exact:true}).click();
  const draft=page.locator("#composer input");
  await draft.evaluate(el=>{el.value="Draft";});
  await draft.press("End");
  await page.keyboard.type("!");
  await expect(draft).toHaveValue("Draft!");
  await page.keyboard.press("Control+z");
  await expect(draft).toHaveValue("Draft");
  expect(await box(page,clock)).toEqual(compact);
  await page.reload();
  expect(await box(page,clock)).toEqual(compact);
  await expect(pane(page,pulse).locator(".rpc-trigger")).toBeAttached();
});

test("all four corners create an empty area before the user picks a widget",async({page})=>{
  await startSolana(page,desktop);
  const picker=page.getByRole("dialog",{name:"Choose widget"});
  const cases=[
    ["quote","top-left","x",-1], ["quote","bottom-right","x",1],
    ["room","top-right","y",-1], ["room","bottom-left","y",1],
  ];
  for(const [id,corner,axis,sign] of cases) {
    const before=await box(page,id);
    await clickCorner(page,id,corner);
    await expect(chooser(page)).toBeFocused();
    expect(Math.sign((await box(page,"empty"))[axis]-(await box(page,id))[axis])).toBe(sign);
    await page.keyboard.press("Control+z");
    await expect(chooser(page)).toHaveCount(0);
    expect(await box(page,id)).toEqual(before);
  }
  const original=await box(page,"quote");
  await clickCorner(page,"quote","top-left");
  const blank=await box(page,"empty");
  await page.keyboard.press("Enter");
  await expect(picker).toBeVisible();
  await expect(page.locator("#desk-direction")).toBeHidden();
  await expect(picker.locator('[data-add="empty"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toBeFocused();
  expect(await box(page,"empty")).toEqual(blank);
  await chooser(page).click();
  await picker.locator('[data-add="'+clock+'"]').click();
  expect(await box(page,clock)).toEqual(blank);
  await expect(chooser(page)).toHaveCount(0);
  await page.keyboard.press("Meta+z");
  expect(await box(page,"empty")).toEqual(blank);
  await expect(pane(page,clock)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(chooser(page)).toHaveCount(0);
  expect(await box(page,"quote")).toEqual(original);
});

test("empty areas split, resize and persist independently until filled in any order",async({page})=>{
  await startSolana(page,desktop);
  await clickCorner(page,"quote","top-left");
  await clickCorner(page,"empty","bottom-right");
  await expect(page.locator("main>.empty-area")).toHaveCount(2);
  const second="empty~2";
  await chooser(page,second).press("Alt+l");
  const slider=page.getByRole("slider",{name:"Area height"});
  await slider.press("ArrowLeft");
  await page.keyboard.press("Escape");
  const firstBox=await box(page,"empty"),secondBox=await box(page,second);
  await page.reload();
  expect(await box(page,"empty")).toEqual(firstBox);
  expect(await box(page,second)).toEqual(secondBox);
  await chooser(page,second).click();
  await page.locator('[data-add="'+clock+'"]').click();
  expect(await box(page,clock)).toEqual(secondBox);
  expect(await box(page,"empty")).toEqual(firstBox);
  await chooser(page).focus();
  await page.locator('[data-desk="widget"]').click();
  const entry=page.locator('[data-add="'+clock+'"]');
  await expect(entry.locator("small")).toHaveText("Copy");
  await entry.click();
  expect(await box(page,clock+"~2")).toEqual(firstBox);
  expect(await box(page,clock)).toEqual(secondBox);
  await expect(page.locator("main>.empty-area")).toHaveCount(0);
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(5);
});

test("a corner tap creates a portrait area that can be filled later",async({browser})=>{
  const page=await browser.newPage({isMobile:true,hasTouch:true});
  try {
    for(const [width,height] of [[320,620],[390,844]]) {
      await start(page,room+"#markets",{width,height});
      const {x,y}=await box(page,"quote");
      await page.touchscreen.tap(x+26,y+26);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const blank=await box(page,"empty");
      expect(blank.y).toBeLessThan((await box(page,"quote")).y);
      expect((await chooser(page).boundingBox()).height).toBeGreaterThanOrEqual(44);
      await chooser(page).tap();
      await page.locator('[data-add="'+clock+'"]').tap();
      expect(await box(page,clock)).toEqual(blank);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toEqual(0);
      await page.keyboard.press("Control+z");
      await page.keyboard.press("Control+z");
      await expect(page.locator("main>[data-area]:visible")).toHaveCount(2);
    }
  } finally {await page.context().close();}
});

test("corner drag previews a proportional empty split and heading drag swaps, moves and cancels",async({page})=>{
  await startSolana(page);
  const quote=await box(page,"quote");
  const origin=[quote.x+6,quote.y+6];
  await page.mouse.move(...origin);
  await expect(pane(page,"quote")).toHaveAttribute("data-corner","top-left");
  await drag(page,origin,[quote.x+320,quote.y+60],true);
  await expect(chooser(page)).toHaveCount(0);
  const market=await box(page,"market");
  await drag(page,origin,[market.x+60,market.y+60]);
  expect(await box(page,"quote")).toEqual(quote);
  await page.mouse.move(...origin);
  await page.mouse.down();
  await page.mouse.move(quote.x+320,quote.y+60,{steps:8});
  const marker=page.locator("#area-preview");
  await expect(marker).toBeVisible();
  const preview=await marker.boundingBox();
  await page.mouse.up();
  await expect(marker).toBeHidden();
  await expect(page.locator(menu)).toBeHidden();
  expect(await box(page,"empty")).toEqual(preview);
  await chooser(page).click();
  await page.locator('[data-add="'+clock+'"]').click();
  const before=await box(page,clock);
  expect(Math.abs(before.width-320)).toBeLessThan(6);
  const target=await box(page,"market");
  const heading=await pane(page,clock).locator("h3").boundingBox();
  const from=[heading.x+10,heading.y+5],center=[target.x+target.width/2,target.y+target.height/2];
  await drag(page,from,center,true);
  expect(await box(page,clock)).toEqual(before);
  await drag(page,from,center);
  expect(await box(page,"market")).toEqual(before);
  expect(await box(page,clock)).toEqual(target);
  const h=await page.locator("#market h2").boundingBox();
  await drag(page,[h.x+5,h.y+5],[target.x+120,target.y+target.height-5]);
  expect((await box(page,"market")).y).toBeGreaterThan((await box(page,clock)).y);
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(4);
  await page.keyboard.press("Alt+z");
  expect(await box(page,"market")).toEqual(before);
});

test("closing chat retains the draft, swapping and the last area remain recoverable",async({page})=>{
  await startSolana(page);
  const draft="Disconnecting a pane must keep this text.";
  await page.locator("#composer input").fill(draft);
  for(const id of ["room","market"]) {
    await options(page,id);
    await item(page,"Close area").click();
    await expect(pane(page,id)).toBeHidden();
  }
  await options(page,"quote");
  await expect(item(page,"Close area")).toHaveCount(0);
  await item(page,"Change area").click();
  await choose(page,"room");
  await expect(page.locator("#composer input")).toHaveValue(draft);
  const child=await pop(page);
  await expect(pane(page,"quote")).toBeVisible();
  await child.close();
  await expect(pane(page,"quote")).toBeHidden();
  await expect(page.locator("#composer input")).toHaveValue(draft);
  await options(page,"room","top");
  await item(page,"Split above").click();
  await page.locator("#area-menu [data-library]").click();
  await page.getByRole("button",{name:"Follow Markets",exact:true}).click();
  const old=await box(page,"quote");
  await options(page,"quote");
  await item(page,"Change area").click();
  await choose(page,"room");
  expect(await box(page,"room")).toEqual(old);
  await page.locator("#room .layout-button").click();
  await page.locator("#layout-reset").click();
  await page.keyboard.press("Escape");
  await expect(pane(page,"market")).toBeVisible();
  await expect(page.locator("#composer input")).toHaveValue(draft);
});

test("a detached chat signs posts, selects tickers, handles its own dialogs, and docks on a chosen side",async({page})=>{
  const errors=[];
  await start(page);
  const observe=p=>p.on("pageerror",err=>errors.push(err.message));
  observe(page);
  await page.locator("#composer input").fill("A pending draft");
  await options(page,"room");
  const [child]=await Promise.all([page.waitForEvent("popup"),item(page,"Pop out chat").click()]);
  observe(child);
  await expect(child.locator("#composer input")).toHaveValue("A pending draft");
  await expect(page.locator("#room")).toHaveCount(0);
  await login(child);
  await send(child,"Review $PYTH");
  // The backup counter stays in Layout on the main desk.
  await expect(page.locator("#count")).toContainText("998");
  await child.locator("#feed article").last().locator(".symbol").click();
  await expect(page.locator("#pair")).toHaveText("PYTH / USDC");
  await child.locator("#insert-ticker").click();
  await child.locator("#ticker-panel").getByRole("button",{name:/BONK/}).click();
  await expect(child.locator("#composer input")).toHaveValue(/BONK/);
  await child.locator("#history").click();
  await expect(child.locator("#modal")).toBeVisible();
  await page.locator("#quote").hover();
  await page.locator("#chart-settings").click();
  await expect(page.locator("#rpc-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(child.locator("#modal")).toBeVisible();
  await child.keyboard.press("Escape");
  await insert(page,"quote","left","room");
  await expect.poll(()=>child.isClosed()).toBe(true);
  expect((await box(page,"room")).x).toBeLessThan((await box(page,"quote")).x);
  await expect(page.locator("#composer input")).toHaveValue(/BONK/);
  await page.locator("#feed article").last().locator(".byline button").click();
  await expect(page.locator("#message-verification")).toHaveAttribute("data-state","verified");
  expect(errors).toEqual([]);
});

test("native close with a dialog open and viewport changes reattach the same chat exactly once",async({page})=>{
  await start(page,desktop);
  await page.locator("#composer input").fill("Keep my draft");
  const child=await pop(page);
  await child.locator("#login").click();
  await child.locator("#method").click();
  await expect(child.locator(".ui-options")).toBeVisible();
  await child.close();
  await expect(page.locator("#room:not([inert])")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#composer input")).toHaveValue("Keep my draft");
  const next=await pop(page);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>next.isClosed()).toBe(true);
  await expect(page.locator("#composer input")).toHaveValue("Keep my draft");
  await expect(page.locator("#pop-chat")).toBeHidden();
  await page.setViewportSize(size);
  await expect(page.locator("#room")).toHaveCount(1);
  await login(page);
  await send(page,"One event after repeated docks");
  await expect(page.locator("#feed article")).toHaveCount(1);
});

test("refusing a popup or local storage never hides the room or destroys a draft",async({page})=>{
  await page.addInitScript(()=>{
    window.open=()=>null;
    Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Unavailable","SecurityError");}});
  });
  await start(page,desktop);
  await page.locator("#composer input").fill("Still editing");
  await page.locator("#pop-chat").click();
  await expect(page.locator("#area-status")).toContainText("Allow pop-ups");
  await expect(page.locator("#composer input")).toHaveValue("Still editing");
  await insert(page,"quote","right","trades");
  await expect(page.locator("#area-status")).toContainText("this window only");
  await expect(page.locator("#composer input")).toHaveValue("Still editing");
});

test("legacy sizing survives an upgrade and damaged area data recovers without duplicate panels",async({page})=>{
  await start(page,desktop);
  await page.evaluate(()=>{
    localStorage.setItem("afterbell-layout-v1",JSON.stringify({desktop:{chat:.38,chart:.53,text:18}}));
  });
  await page.reload();
  expect((await box(page,"room")).width).toBe(Math.round((size.width-16)*.38));
  expect((await box(page,"quote")).height).toBe(Math.round(((await page.locator('main').evaluate(el=>el.clientHeight))-10)*.53));
  await insert(page,"quote","right","widgets");
  await page.evaluate(key=>{
    const data=JSON.parse(localStorage.getItem(key));
    data.desktop.tree={axis:"x",a:"room",b:{axis:"y",a:"room",b:"widget:no.such.item"}};
    localStorage.setItem(key,JSON.stringify(data));
  },layoutKey);
  await page.reload();
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(1);
  await expect(page.locator("#room")).toBeVisible();
  await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({desktop:{tree:{axis:"invalid"}}})),layoutKey);
  await page.reload();
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(5);
  await expect(page.locator("#area-series-BTC")).toBeVisible();
  await expect(page.locator("#area-series-FNG")).toBeVisible();
  await expect(page.locator("#composer input")).toBeEditable();
});

test("installed widgets have independent areas and their placement is removed when uninstalled",async({page})=>{
  const manifest=JSON.parse(await readFile(new URL("../widget-starter/widget.json",import.meta.url),"utf8"));
  manifest.id="user.my-pulse";
  manifest.name="Custom JUP";
  await start(page);
  await page.evaluate(manifest=>{
    localStorage.setItem("afterbell-widgets-v1",JSON.stringify({items:[{source:null,manifest}],visible:false}));
  },manifest);
  await page.reload();
  await insert(page,"market","right","widgets");
  await expect(page.locator("#widgets-area #widget-grid .widget-card")).toBeVisible();
  const key="widget:"+manifest.id;
  await insert(page,"quote","right",key);
  await expect(pane(page,key).locator("h3")).toHaveText(manifest.name);
  await expect(page.locator("#widget-grid .widget-card")).toBeHidden();
  await pane(page,key).hover();
  await pane(page,key).locator(".rpc-trigger").click();
  await expect(page.locator("#rpc-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await pane(page,key).locator(".widget-more").click();
  await page.locator("#widget-remove").click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Remove",exact:true}).click();
  await expect(pane(page,key)).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),layoutKey)).not.toContain(manifest.id);
  await page.reload();
  await expect(page.locator("#widgets-area .empty-widgets")).toBeVisible();
  await expect(page.locator("#market #rows")).toBeVisible();
});

test("mobile area editing remains reachable at 320px even when Markets is replaced",async({browser})=>{
  const page=await browser.newPage({isMobile:true,hasTouch:true});
  try {
    await start(page,room+"#markets",{width:320,height:620});
    await page.locator("#market .layout-button").tap();
    await page.locator("#edit-areas").tap();
    await item(page,"Change area").tap();
    await page.locator('[data-component="'+clock+'"]').tap();
    await expect(pane(page,"market")).toBeHidden();
    await page.locator("#nav-layout").tap();
    await page.locator("#edit-areas").tap();
    await item(page,"Split below").tap();
    await page.locator('[data-component="trades"]').tap();
    await expect(pane(page,"trades")).toBeVisible();
    await expect(page.locator("main > [data-area]:visible")).toHaveCount(3);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toEqual(0);
    await page.getByRole("link",{name:"Chat"}).tap();
    await expect(page.locator("#composer input")).toBeVisible();
    await expect(page.locator("#nav-layout")).toBeHidden();
    await page.getByRole("link",{name:"Markets"}).tap();
    await page.locator("#nav-layout").tap();
    await page.locator("#layout-reset").tap();
    await page.getByRole("button",{name:"Done"}).tap();
    await expect(page.locator("#market .layout-button")).toBeVisible();
    await expect(page.locator("#nav-layout")).toBeHidden();
  } finally {await page.context().close();}
});

test("dragging the chat label moves the pane while a click still opens connection settings",async({page})=>{
  await start(page,desktop);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  const title=page.locator("#peer-button strong");
  const chats=await box(page,"room"),market=await box(page,"market");
  const r=await title.boundingBox();
  await drag(page,[r.x+12,r.y+6],[market.x+market.width/2,market.y+market.height/2]);
  expect(await box(page,"room")).not.toEqual(chats);
  expect((await box(page,"room")).x).toBe(market.x);
  await expect(page.locator("#peer-panel")).toBeHidden();
  await title.click();
  await expect(page.locator("#peer-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#peer-panel")).toBeHidden();
});

test("dense layouts preserve usable header controls and contain excess width in the desk",async({page})=>{
  await startSolana(page,desktop);
  await insert(page,"quote","right","trades");
  await insert(page,"market","right",clock);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  for(const [width,height] of [[1440,900],[912,690],[851,640]]) {
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.locator("main").evaluate(m=>m.clientWidth<=innerWidth)).toBe(true);
    const measurement=await page.evaluate(()=>{
      const main=document.querySelector("main");
      const els=[...main.querySelectorAll("[data-area]:not([hidden]) > :is(.bar,.market-heading,.chart-tools)")];
      return {page:document.documentElement.scrollWidth-innerWidth,
        desk:main.scrollWidth-main.clientWidth,
        clipping:els.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.parentElement.id),
        small:els.flatMap(el=>[...el.querySelectorAll("button")]).filter(el=>el.offsetHeight && el.offsetHeight<44).map(el=>el.id)};
    });
    expect(measurement.page).toBe(0);
    if(width>=912)expect(measurement.desk).toBe(0);
    expect(measurement.clipping).toEqual([]);
    expect(measurement.small).toEqual([]);
  }
});
