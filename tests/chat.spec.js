import {invite,approve} from "./peer-helpers.js";
import {test,expect} from "@playwright/test";
import {login,send,stored,putStored,chatStore,chatFile,sqliteFile} from "./room-helpers.js";

const file=new URL("../frontend/room.html",import.meta.url).href;
async function open(page) {
  await page.context().route(/^https:/,r=>r.abort());
  await page.context().routeWebSocket(/^wss:/,()=>{});
  await page.goto(file);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
}
test("two independent profiles sync only after consent, resume missing events and retain signed deletions offline",async({page:a,browser})=>{
  test.setTimeout(100000);
  const b=await browser.newPage({viewport:{width:320,height:568}});
  try {
    await open(a);
    await open(b);
    await send(a,"before pairing");
    await invite(a,b);
    await a.locator("#peer-share").click();
    await expect(a.locator("#peer-status")).toHaveAttribute("data-state","waiting");
    await expect(b.getByText("before pairing")).toHaveCount(0);
    await b.locator("#peer-share").click();
    for (const page of [a,b]) {
      await expect(page.locator("#peer-status")).toHaveAttribute("data-state","synced",{timeout:10000});
      await page.locator("#peer-done").click();
    }
    await expect(b.getByText("before pairing")).toHaveCount(1);
    await expect(b.locator("#feed .remove")).toHaveCount(0);
    await expect(b.locator("#credits")).toHaveText("128 credits");
    await send(b,"reply");
    await expect(a.getByText("reply",{exact:true})).toHaveCount(1);
    await a.locator("#feed .remove").click();
    await expect(b.getByText("before pairing")).toHaveCount(0);
    await a.locator("#peer-button").click();
    await a.locator("#peer-disconnect").click();
    await a.keyboard.press("Escape");
    await expect(b.locator("#peer-status")).toHaveAttribute("data-state","failed");
    await send(a,"while disconnected");
    await expect(b.getByText("while disconnected")).toHaveCount(0);
    await invite(a,b);
    await approve(a,b);
    await expect(b.getByText("while disconnected")).toHaveCount(1);
    await expect(a.getByText("reply",{exact:true})).toHaveCount(1);
    const {address}=await stored(b,[...chatStore,"profile"]);
    const {address:from}=await stored(a,[...chatStore,"profile"]);
    const db=await sqliteFile(b,[...chatStore,"chat:peer:"+address+":"+from+".sqlite"]);
    expect(db.exec("SELECT seq,kind,body FROM events ORDER BY seq")[0].values)
      .toEqual([[1,"post",null],[2,"delete",null],[3,"post","while disconnected"]]);
    db.close();
    await b.context().setOffline(true);
    await b.reload();
    await login(b,"unlock");
    await expect(b.getByText("while disconnected")).toHaveCount(1);
    await expect(b.getByText("before pairing")).toHaveCount(0);
    await expect(b.locator("#count")).toContainText("998 / 1,000");
    await expect(b.locator("#credits")).toHaveText("127 credits");
  } finally {await b.close();}
});

test("corrupted storage needs explicit verified recovery and keeps the damaged file",async({page})=>{
  await open(page);
  await send(page,"keep this record");
  const file=await chatFile(page);
  const {address}=await stored(page,[...chatStore,"profile"]);
  const bad=Buffer.from("damaged SQLite");
  await putStored(page,file,bad);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#submit-login")).toHaveText("Restore verified copy");
  await expect(page.getByText("keep this record")).toHaveCount(0);
  expect(await stored(page,file)).toEqual(bad);
  await page.locator("#submit-login").click();
  await expect(page.getByText("keep this record")).toBeVisible();
  await expect(page.locator("#credits")).toHaveText("127 credits");
  const saved=await page.evaluate(async key=>new Promise(resolve=>{
    const req=indexedDB.open("afterbell-room-v2");
    req.onsuccess=()=>{
      const result=req.result.transaction("room").objectStore("room").get(key);
      result.onsuccess=()=>resolve(Array.from(result.result.bytes));
    };
  }),"quarantine:"+address);
  expect(Buffer.from(saved)).toEqual(bad);
});

test("a joint rollback of SQLite, mirror and head is rejected by the separate checkpoint",async({page})=>{
  await open(page);
  await send(page,"first");
  const {address}=await stored(page,[...chatStore,"profile"]);
  const keys=[await chatFile(page),[...chatStore,"head:"+address],[...chatStore,"replica:"+address]];
  const old=await Promise.all(keys.map(key=>stored(page,key)));
  await send(page,"second");
  for (let i=0;i<keys.length;i++) await putStored(page,keys[i],old[i]);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#error")).toContainText("Cannot verify");
  await expect(page.locator("#login")).toHaveText("Sign in");
  await expect(page.locator("#feed").getByText("first",{exact:true})).toHaveCount(0);
  await expect(page.locator("#submit-login")).not.toHaveText("Restore verified copy");
});

test("a corrupted replay copy can be rebuilt only after approval from pinned SQLite",async({page})=>{
  await open(page);
  await send(page,"primary valid");
  const {address}=await stored(page,[...chatStore,"profile"]);
  const key=[...chatStore,"replica:"+address];
  const clean=await stored(page,key);
  const damaged=[{...clean[0],text:"untrusted text"}];
  await putStored(page,key,damaged);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#submit-login")).toHaveText("Restore verified copy");
  expect(await stored(page,key)).toEqual(damaged);
  await expect(page.getByText("untrusted text")).toHaveCount(0);
  await page.locator("#submit-login").click();
  await expect(page.getByText("primary valid")).toBeVisible();
  expect(await stored(page,key)).toEqual(clean);
  expect((await stored(page,[...chatStore,"quarantine-copy:"+address])).copy).toEqual(damaged);
});
