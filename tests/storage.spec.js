import {test,expect} from "@playwright/test";
import {login,send,stored,putStored,chatStore,chatFile,sqliteFile,phrase} from "./room-helpers.js";

const preview=new URL("../frontend/room.html",import.meta.url).href;
test.beforeEach(async({context,page})=>{
  await context.setOffline(true);
  await page.goto(preview);
});

test("migrates only verified legacy entries, redacts deleted text and preserves the separate head", {tag:"@acceptance"}, async({page})=>{
  await login(page);
  await send(page,"첫 번째 기록 🎧");
  await send(page,"private-delete-fixture");
  await page.locator("#feed article").last().locator(".remove").click();
  await expect(page.locator("#count")).toContainText("998 / 1,000");
  const key=await chatFile(page);
  const {address}=await stored(page,[...chatStore,"profile"]);
  const log=[...chatStore,"log:"+address];
  const head=[...chatStore,"head:"+address];
  const tip=await stored(page,head);
  const bytes=await stored(page,key);
  expect(bytes.includes(Buffer.from("private-delete-fixture"))).toBe(false);
  expect(bytes.includes(Buffer.from(phrase))).toBe(false);
  const db=await sqliteFile(page,key);
  const rows=db.exec("SELECT kind,value,at,signature,body FROM events ORDER BY seq")[0].values;
  expect(rows.map(row=>row[4])).toEqual(["첫 번째 기록 🎧",null,null]);
  db.close();
  const entries=rows.map(([kind,value,at,sig,text])=>({kind,value,at,sig,...(kind==="post"?{text}:{})}));
  await putStored(page,key,undefined);
  const invalid=[{...entries[0],text:"changed"},...entries.slice(1)];
  await putStored(page,log,invalid);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#error")).toContainText("Cannot verify");
  expect(await stored(page,log)).toEqual(invalid);
  expect(await stored(page,key)).toBeUndefined();
  await putStored(page,log,entries);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#feed article").last().locator("p")).toHaveText("첫 번째 기록 🎧");
  await expect(page.locator("#count")).toContainText("998 / 1,000");
  await expect(page.locator("#credits")).toHaveText("126 credits");
  expect(await stored(page,log)).toBeUndefined();
  expect(await stored(page,head)).toBe(tip);
  const migrated=await sqliteFile(page,key);
  expect(migrated.exec("SELECT id FROM events WHERE seq=3")[0].values).toEqual([[tip]]);
  migrated.close();
  await send(page,"New post after migration");
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#count")).toContainText("999 / 1,000");
  await expect(page.getByText("New post after migration")).toBeVisible();
});

test("failed writes are atomic, keep the draft and do not spend a credit", {tag:"@acceptance"}, async({page})=>{
  await login(page);
  await send(page,"committed");
  const key=await chatFile(page);
  const before=await stored(page,key);
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key) {
      if (this.name==="room" && key.startsWith("head:")) throw new DOMException("Full","QuotaExceededError");
      return put.call(this,value,key);
    };
  });
  await page.locator("#composer input").fill("unsaved draft");
  await page.locator("#composer button").click();
  await expect(page.locator("#notice")).toContainText("not saved");
  await expect(page.locator("#composer input")).toHaveValue("unsaved draft");
  await expect(page.locator("#count")).toContainText("998 / 1,000");
  await expect(page.locator("#credits")).toHaveText("127 credits");
  expect((await stored(page,key)).equals(before)).toBe(true);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#feed article").last().locator("p")).toHaveText("committed");
});

test("a stale tab cannot overwrite another tab and damaged SQLite is not replaced", {tag:"@acceptance"}, async({page,context})=>{
  await login(page);
  await send(page,"original");
  const other=await context.newPage();
  await other.goto(preview);
  await login(other,"unlock");
  await expect(other.locator("#credits")).toHaveText("127 credits");
  await send(page,"newer record");
  await other.locator("#composer input").fill("stale record");
  await other.locator("#composer button").click();
  await expect(other.locator("#notice")).toContainText("not saved");
  await other.reload();
  await login(other,"unlock");
  await expect(other.getByText("newer record")).toBeVisible();
  await expect(other.locator("#count")).toContainText("999 / 1,000");
  const key=await chatFile(other);
  const bad=Buffer.from("damaged journal");
  await putStored(other,key,bad);
  await other.reload();
  await login(other,"unlock");
  await expect(other.locator("#error")).toContainText("Cannot verify");
  await expect(other.getByText("newer record")).toHaveCount(0);
  expect((await stored(other,key)).equals(bad)).toBe(true);
});

test("blocked IndexedDB never acknowledges a chat write or stops chart controls", {tag:"@acceptance"}, async({page})=>{
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>Object.defineProperty(window,"indexedDB",{get(){throw Error("Storage disabled");}}));
  await page.reload();
  await page.locator("#login").click();
  await expect(page.locator("#title")).toHaveText("Storage unavailable");
  await page.keyboard.press("Escape");
  await expect(page.locator("#count")).toContainText("997 / 1,000");
  await page.locator("#market-status").click();
  await expect(page.locator("#data-storage")).toContainText("Storage unavailable");
  expect(errors).toEqual([]);
});

test("switching local chat keys isolates posts, credits and counters on the same device", {tag:"@acceptance"}, async({page})=>{
  await login(page);
  await send(page,"First key only");
  const first=await chatFile(page);
  await page.locator("#credits").click();
  await page.getByRole("button",{name:"Add 100 credits"}).click();
  await expect(page.locator("#credits")).toHaveText("227 credits");
  await page.locator("#login").click();
  const download=page.waitForEvent("download");
  await page.getByText("Back up",{exact:true}).click();
  const file=await (await download).path();
  await page.getByText("Sign out",{exact:true}).click();

  await login(page);
  await page.getByRole("button",{name:"Replace key"}).click();
  await expect(page.locator("#credits")).toHaveText("128 credits");
  await expect(page.locator("#count")).toContainText("997 / 1,000");
  await expect(page.getByText("First key only")).toHaveCount(0);
  await send(page,"Second key only");
  const second=await chatFile(page);
  expect(second).not.toEqual(first);
  await page.locator("#login").click();
  await page.getByText("Sign out",{exact:true}).click();

  await login(page,"import",file);
  await page.getByRole("button",{name:"Replace key"}).click();
  await expect(page.getByText("First key only")).toBeVisible();
  await expect(page.getByText("Second key only")).toHaveCount(0);
  await expect(page.locator("#credits")).toHaveText("227 credits");
  await expect(page.locator("#count")).toContainText("998 / 1,000");
  for (const [key,text] of [[first,"First key only"],[second,"Second key only"]]) {
    const db=await sqliteFile(page,key);
    try {
      expect(db.exec("SELECT body FROM events WHERE kind='post'")[0].values).toEqual([[text]]);
    } finally {db.close();}
  }
});
