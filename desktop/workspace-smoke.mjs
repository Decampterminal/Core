// Run the installed app in an isolated offline profile. Both windows must
// share one signed chat and the outer window must not expose the RPC bridge.
import {_electron as electron} from "playwright";
import {expect} from "@playwright/test";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";
import {login,send} from "../tests/room-helpers.js";

const executablePath=process.argv[2];
if(!executablePath) throw Error("Provide the packaged decapm executable.");
const profile=await mkdtemp(join(tmpdir(),"afterbell-layout-"));
const args=["--user-data-dir="+profile,"--disable-gpu","--host-resolver-rules=MAP * ~NOTFOUND","--disable-quic"];
let app,main;
async function open() {
  app=await electron.launch({executablePath,args,offline:true,timeout:25000});
  main=await app.firstWindow();
  main.setDefaultTimeout(12000);
  await expect(main.locator("#pair")).toHaveText("JUP / USDC");
  assert.equal(await main.evaluate(()=>typeof window.afterbellConnection),"object");
}
async function pop() {
  await main.locator("#room").hover();
  const [chat]=await Promise.all([app.waitForEvent("window",{timeout:10000}),main.locator("#pop-chat").click()]);
  chat.setDefaultTimeout(12000);
  await expect(chat.locator("#room")).toBeVisible();
  await expect(main.locator("#room")).toHaveCount(0);
  assert.deepEqual(await chat.evaluate(()=>[typeof require,typeof window.afterbellConnection,typeof window.afterbellRpc,
    typeof window.afterbellMarket,typeof window.afterbellDesk,window.opener===null]),
    ["undefined","undefined","undefined","undefined","undefined",true]);
  return chat;
}
async function dragHeading(page,x,y) {
  const title=await page.locator("#peer-button strong").boundingBox();
  await page.mouse.move(title.x+title.width/2,title.y+title.height/2);
  await page.mouse.down();
  await page.mouse.move(x,y,{steps:8});
  await page.mouse.up().catch(error=>{if(!page.isClosed()) throw error;});
}
async function testTiling() {
  // Keep the main window below the browser's mobile breakpoint. Native
  // windows use the desktop layout even when snapped to half the display.
  await app.evaluate(({BrowserWindow,screen})=>{
    const {x,y}=screen.getPrimaryDisplay().workArea;
    BrowserWindow.getAllWindows()[0].setBounds({x:x+6,y:y+6,width:780,height:660});
  });
  await expect.poll(()=>main.evaluate(()=>innerWidth)).toBeLessThanOrEqual(780);
  await expect(main.locator("nav")).toBeHidden();
  await main.locator("#room>.bar").scrollIntoViewIfNeeded();
  const width=await main.evaluate(()=>innerWidth);
  const [child]=await Promise.all([app.waitForEvent("window",{timeout:10000}),dragHeading(main,width+30,150)]);
  await expect(child.locator("#room")).toBeVisible();
  await app.evaluate(({BrowserWindow,screen})=>{
    const {x,y,width}=screen.getPrimaryDisplay().workArea;
    const popup=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==="about:blank");
    popup.setBounds({x:x+width-406,y:y+6,width:396,height:660});
  });
  await expect(main.locator("#room")).toHaveCount(0);
  await expect.poll(()=>child.evaluate(()=>outerWidth)).toBe(396);
  const target=await main.evaluate(()=>screenX+(outerWidth-innerWidth)/2+16);
  const dest=await child.evaluate(left=>left-screenX-(outerWidth-innerWidth)/2,target);
  assert.ok(dest<0);
  await dragHeading(child,dest,115);
  await expect(main.locator("#room")).toBeVisible();
  const chat=await main.locator("#room").boundingBox(),chart=await main.locator("#quote").boundingBox();
  assert.ok(chat.x+chat.width<=chart.x);
  await expect(main.locator("#feed article p")).toHaveCount(2);
  await expect(main.locator("#peer-panel")).toBeHidden();
  await main.locator("#peer-button strong").click();
  await expect(main.locator("#peer-panel")).toBeVisible();
}
try {
  await open();
  const invoke=key=>app.evaluate(({Menu,BrowserWindow},id)=>{
    const item=Menu.getApplicationMenu().getMenuItemById("desk-"+id);
    const window=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith("afterbell://room/"));
    item.click(item,window);
  },key);
  await invoke("settings");
  await expect(main.locator("#layout-title")).toHaveText("Settings");
  await main.locator("#desk-rpc").click();
  await expect(main.locator("#rpc-dialog")).toBeVisible();
  await main.keyboard.press("Escape");
  await invoke("widget");
  await main.locator('[data-add="widget:example.world-clock"]').click();
  await expect(main.locator("main>.standalone .widget-time").first()).toBeVisible();
  await invoke("bottom");
  await main.locator('[data-component="widget:example.world-clock"]').click();
  await expect(main.locator("main>.standalone")).toHaveCount(2);
  await invoke("close");
  await expect(main.locator("main>.standalone")).toHaveCount(1);
  await main.locator("main>.standalone").focus();
  await main.keyboard.press("ControlOrMeta+z");
  await expect(main.locator("main>.standalone")).toHaveCount(2);
  await invoke("close");
  await expect(main.locator("main>.standalone")).toHaveCount(1);
  await invoke("undo");
  await expect(main.locator("main>.standalone")).toHaveCount(2);
  await invoke("reset");
  await expect(main.locator("main>.standalone")).toHaveCount(0);
  await main.locator("#quote").click({position:{x:6,y:6}});
  const empty=main.locator("main>.empty-area");
  const picker=main.getByRole("dialog",{name:"Choose widget"});
  await expect(picker).toBeHidden();
  await expect(empty).toBeVisible();
  const blank=await empty.boundingBox();
  await empty.getByRole("button",{name:"Choose widget"}).click();
  await expect(picker).toBeVisible();
  await picker.locator('[data-add="widget:example.world-clock"]').click();
  await expect(main.locator("main>.standalone .widget-time").first()).toBeVisible();
  await expect(empty).toHaveCount(0);
  await main.keyboard.press("ControlOrMeta+z");
  await expect(main.locator("main>.standalone")).toHaveCount(0);
  assert.deepEqual(await empty.boundingBox(),blank);
  await main.keyboard.press("ControlOrMeta+z");
  await expect(empty).toHaveCount(0);
  console.log("PASS. Native menu, settings, empty corner split, widget placement, duplicate, close, undo, reset.");
  await main.locator("#quote").click({button:"right",position:{x:12,y:8}});
  await main.getByRole("menuitem",{name:"Split right"}).click();
  await main.locator('[data-component="trades"]').click();
  await expect(main.locator("#trades-area #trade-panel")).toBeVisible();
  const draft="Unsent while moving";
  const composer=main.locator("#composer input");
  await composer.focus();
  await composer.evaluate((input,value)=>{
    input.value=value;
    input.setSelectionRange(value.length,value.length);
  },draft);
  await main.keyboard.type("!");
  await expect(composer).toHaveValue(draft+"!");
  await main.keyboard.press("ControlOrMeta+z");
  await expect(composer).toHaveValue(draft);
  await expect(main.locator("#trades-area #trade-panel")).toBeVisible();
  const child=await pop();
  await expect(child.locator("#composer input")).toHaveValue(draft);
  await login(child);
  await send(child,"From the other window");
  await child.locator("#composer input").fill(draft);
  await child.close();
  await expect(main.locator("#composer input")).toHaveValue(draft);
  await expect(main.locator("#feed article p")).toHaveText(["From the other window"]);
  const again=await pop();
  await again.locator("#pop-chat").click();
  await main.locator("#composer button").click();
  await expect(main.locator("#feed article p")).toHaveText(["From the other window",draft]);
  await app.close();
  await open();
  await expect(main.locator("#trades-area #trade-panel")).toBeVisible();
  await expect(main.locator("#room")).toBeVisible();
  await login(main,"unlock");
  await expect(main.locator("#feed article p")).toHaveText(["From the other window",draft]);
  await main.locator("#feed article .byline button").first().click();
  await expect(main.locator("#message-verification")).toHaveAttribute("data-state","verified");
  await main.keyboard.press("Escape");
  await expect(main.locator("#modal")).toBeHidden();
  await testTiling();
  console.log("PASS. Native chat window, draft, drag out and back, dock, signed history and workspace restoration.");
} finally {
  await app?.close().catch(()=>{});
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
