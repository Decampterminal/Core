import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {login,send,choose,chatStore,chatFile,stored,putStored,sqliteFile,phrase} from "./room-helpers.js";
import {invite,approve} from "./peer-helpers.js";
import {verifyMessage} from "../chat-core/events.js";

const room=new URL("../desktop/room.html",import.meta.url).href;
const pass="Only for the transfer file!";
const key=name=>[...chatStore,name];
const profile=page=>stored(page,key("profile"));
async function open(page,create=true,file=room) {
  await page.route(/^https?:/,r=>r.abort());
  await page.routeWebSocket(/^wss?:/,()=>{});
  await page.goto(file);
  if (create) {
    await login(page);
    await expect(page.locator("#modal")).toBeHidden();
  }
}
async function fits(page,selector) {
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:width===320?568:844});
    const ok=await page.locator(selector).evaluate(panel=>{
      const buttons=[...panel.querySelectorAll("button")].filter(b=>b.offsetHeight);
      const actions=buttons.filter(b=>b.closest(".action-row"));
      return document.documentElement.scrollWidth===innerWidth && panel.scrollWidth<=panel.clientWidth &&
        buttons.every(b=>b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth) &&
        actions.every(b=>Math.abs(b.getBoundingClientRect().top-actions[0].getBoundingClientRect().top)<=1);
    });
    expect(ok,"Layout at "+width).toBe(true);
  }
}
async function exportForm(page) {
  await page.locator("#history").click();
  await page.getByRole("button",{name:"Export history"}).click();
  await choose(page,"#history-format","Move to a new device");
  await page.locator("#history-password").fill(pass);
  await page.locator("#history-repeat").fill(pass);
}
async function save(page,capture=false) {
  await exportForm(page);
  if (capture) {
    await fits(page,"#history-form");
    if (process.env.MOVE_SCREEN) await page.screenshot({path:process.env.MOVE_SCREEN});
  }
  const event=page.waitForEvent("download");
  await page.locator("#history-submit").click();
  const download=await event;
  expect(download.suggestedFilename()).toMatch(/^decapm-transfer-\d{4}-\d{2}-\d{2}\.abmove$/);
  return {name:download.suggestedFilename(),buffer:await readFile(await download.path()),mimeType:"application/octet-stream"};
}
async function selectMove(page) {
  await page.locator("#login").click();
  await choose(page,"#method","Move from another device");
}
async function review(page,data,outer=pass,inner=phrase) {
  await page.locator("#move-file").setInputFiles(data);
  await page.locator("#transfer-password").fill(outer);
  await page.locator("#password").fill(inner);
  await page.locator("#submit-login").click();
}
const approveTransfer=page=>page.locator(".ui-confirm .primary").click();

test("one encrypted file moves signed posts, redactions and a received stream to a fresh offline device",{tag:"@acceptance"},async({page:a,browser})=>{
  test.setTimeout(125000);
  const b=await browser.newPage(),c=await browser.newPage();
  try {
    await c.context().setOffline(true);
    await open(a);await open(b);await open(c,false);
    await send(a,"Removed before the transfer");
    await a.locator("#feed .remove").click();
    await expect(a.locator("#feed article")).toHaveCount(0);
    await send(a,"Watching the hourly close.");
    await invite(a,b);await approve(a,b);
    await send(b,"I’ll check the volume.");
    await expect(a.getByText("I’ll check the volume.")).toBeVisible();
    const data=await save(a,true);
    const original=await profile(a),peer=(await profile(b)).address;
    for (const text of [original.address,original.wrapped,peer,"Watching","Removed","volume",pass,phrase]) {
      expect(data.buffer.includes(text)).toBe(false);
    }
    await selectMove(c);
    await c.locator("#move-file").setInputFiles(data);
    await fits(c,"#signin");
    if (process.env.MOBILE_SCREEN) {
      await c.setViewportSize({width:390,height:844});
      await c.screenshot({path:process.env.MOBILE_SCREEN});
    }
    await review(c,data);
    const confirm=c.locator(".ui-confirm");
    await expect(confirm).toContainText(original.address);
    await expect(confirm).toContainText("2 messages · 2 authors");
    await fits(c,".ui-confirm");
    if (process.env.REVIEW_SCREEN) await c.screenshot({path:process.env.REVIEW_SCREEN});
    const fileKey=await chatFile(a);
    expect(await profile(c)).toBeUndefined();
    expect(await stored(c,fileKey)).toBeUndefined();
    await c.keyboard.press("Escape");
    await expect(c.locator("#notice")).toContainText("cancelled");
    expect(await profile(c)).toBeUndefined();
    expect(await stored(c,key("contacts:"+original.address))).toBeUndefined();
    await selectMove(c);
    await expect(c.locator("#password")).toHaveValue("");
    await expect(c.locator("#transfer-password")).toHaveValue("");
    await review(c,data);
    await approveTransfer(c);
    await expect(c.locator("#notice")).toContainText("Chat imported");
    expect(await profile(c)).toEqual(original);
    expect(await stored(c,key("contacts:"+original.address))).toEqual([peer]);
    const db=await sqliteFile(c,fileKey);
    expect(db.exec("select kind,body from events order by seq")[0].values)
      .toEqual([["message",null],["delete",null],["message","Watching the hourly close."]]);
    db.close();
    await c.reload();
    await login(c,"unlock");
    await expect(c.locator("#feed article p")).toHaveText(["Watching the hourly close.","I’ll check the volume."]);
    await send(c,"Continued offline");
    const rows=await stored(c,key("replica:"+original.address));
    await verifyMessage(original.address,rows[3],4,rows[2].id);
    const bytes=await stored(c,fileKey);
    await c.reload();
    await selectMove(c);
    await review(c,data);
    await expect(c.locator("#error")).toContainText("Cannot verify");
    expect(await stored(c,fileKey)).toEqual(bytes);
    expect(await stored(a,key("replica:"+original.address))).toHaveLength(3);
  } finally {await b.close();await c.close();}
});

test("failed verification, changed destination and interrupted replacement cannot partially import a key or chat",{tag:"@acceptance"},async({page:source,browser})=>{
  test.setTimeout(120000);
  const page=await browser.newPage();
  try {
    await open(source);await open(page);
    await send(source,"Transfer candidate");
    await send(page,"Keep this record");
    const data=await save(source),before=await profile(page),incoming=await profile(source);
    const destKey=await chatFile(page),dest=await stored(page,destKey),incomingKey=await chatFile(source);
    const unchanged=async()=>{
      expect(await profile(page)).toEqual(before);
      expect(await stored(page,destKey)).toEqual(dest);
      expect(await stored(page,incomingKey)).toBeUndefined();
      expect(await stored(page,key("replica:"+incoming.address))).toBeUndefined();
      expect(await stored(page,key("head:"+incoming.address))).toBeUndefined();
      expect(await page.evaluate(k=>localStorage.getItem(k),"afterbell-checkpoint:"+incoming.address)).toBeNull();
    };
    await page.reload();
    await selectMove(page);
    const flipped=Buffer.from(data.buffer);
    flipped[flipped.length-1]^=1;
    for(const args of [[data,pass+"!"],[data,pass,phrase+"!"],[{...data,buffer:flipped}]]) {
      await review(page,...args);
      await expect(page.locator("#error")).toContainText("Cannot verify");
      await expect(page.locator(".ui-confirm")).toHaveCount(0);
      await unchanged();
    }
    await review(page,data);
    await expect(page.locator(".ui-confirm")).toContainText("replaces the saved key");
    await page.locator(".ui-confirm [data-close]").click();
    await expect(page.locator("#notice")).toContainText("cancelled");
    await unchanged();
    await selectMove(page);
    await review(page,data);
    await expect(page.locator(".ui-confirm")).toBeVisible();
    await putStored(page,key("profile"),incoming);
    await approveTransfer(page);
    await expect(page.locator("#error")).toContainText("Cannot verify");
    expect(await profile(page)).toEqual(incoming);
    await putStored(page,key("profile"),before);
    await unchanged();
    await page.evaluate(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,key) {
        if (key==="profile") {
          IDBObjectStore.prototype.put=put;
          throw new DOMException("Simulated full disk","QuotaExceededError");
        }
        return put.apply(this,arguments);
      };
    });
    await review(page,data);
    await approveTransfer(page);
    await expect(page.locator("#error")).toContainText("Storage is full");
    await unchanged();
    await review(page,data);
    await approveTransfer(page);
    await expect(page.getByText("Transfer candidate")).toBeVisible();
    expect(await profile(page)).toEqual(incoming);
    expect(await stored(page,destKey)).toEqual(dest);
  } finally {await page.close();}
});

test("web room can move to desktop and refuses stale exports even without a new checkpoint",{tag:"@acceptance"},async({page,browser})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:320,height:568});
  await open(page,true,new URL("../frontend/room.html",import.meta.url).href);
  await send(page,"Browser record");
  const address=(await profile(page)).address;
  const data=await save(page);
  const other=await browser.newPage();
  try {
    await open(other,false);
    await selectMove(other);
    await review(other,data);
    await approveTransfer(other);
    await expect(other.getByText("Browser record")).toBeVisible();
    await send(other,"Desktop record");
    await putStored(page,key("contacts:"+address),[(await stored(other,key("head:"+address)))]);
    await exportForm(page);
    await page.locator("#history-submit").click();
    await expect(page.locator("#error")).toContainText("Export failed");
    await putStored(page,key("contacts:"+address),[]);
    await putStored(page,key("head:"+address),await stored(other,key("head:"+address)));
    await page.locator("#history-submit").click();
    await expect(page.locator("#error")).toContainText("Export failed");
  } finally {await other.close();}
});
