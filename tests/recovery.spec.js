import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {login,send,chatStore,chatFile,putStored,stored,sqliteFile} from "./room-helpers.js";
import {invite,approve} from "./peer-helpers.js";

const file=new URL("../desktop/room.html",import.meta.url).href;
const password="Separate export passphrase!";
const key=name=>[...chatStore,name];
const owner=async page=>(await stored(page,key("profile"))).address;
async function open(page) {
  await page.route(/^https?:/,r=>r.abort());
  await page.routeWebSocket(/^wss?:/,()=>{});
  await page.goto(file);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
}
async function backup(page) {
  await page.locator("#history").click();
  await page.getByRole("button",{name:"Export history"}).click();
  await page.locator("#history-password").fill(password);
  await page.locator("#history-repeat").fill(password);
  const event=page.waitForEvent("download");
  await page.locator("#history-submit").click();
  const download=await event;
  return {name:download.suggestedFilename(),buffer:await readFile(await download.path()),mimeType:"application/octet-stream"};
}
async function restart(page) {
  await page.reload();
  await login(page,"unlock");
}

test("offline sign-in restores an encrypted history when SQLite and the mirror are damaged",{tag:"@acceptance"},async({page,context})=>{
  test.setTimeout(100000);
  await context.setOffline(true);
  await open(page);
  await send(page,"redacted in the latest snapshot");
  const old=await backup(page);
  await page.locator("#feed .remove").click();
  await expect(page.locator("#feed article")).toHaveCount(0);
  await send(page,"Keep the last signed record");
  const latest=await backup(page);
  const address=await owner(page),fileKey=await chatFile(page),copyKey=key("replica:"+address);
  const broken=Buffer.from("corrupt file"),mirror=[{text:"bad signature"}];
  await putStored(page,fileKey,broken);
  await putStored(page,copyKey,mirror);
  await restart(page);
  const submit=page.locator("#submit-login");
  await expect(submit).toHaveText("Verify and restore");
  await expect(page.locator("#feed article")).toHaveCount(0);
  await page.locator("#recovery-file").setInputFiles(latest);
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:width===320?568:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth &&
      ["modal","signin","recovery-source","recovery-choose","submit-login"].every(id=>{
        const el=document.getElementById(id);
        return el.scrollWidth<=el.clientWidth && (el.tagName!=="BUTTON" || el.offsetHeight>=44);
      }))).toBe(true);
  }
  if (process.env.RECOVERY_SCREEN) await page.screenshot({path:process.env.RECOVERY_SCREEN});
  const damaged=Buffer.from(latest.buffer);
  damaged[damaged.length-1]^=1;
  for (const [data,pass] of [[old,password],[latest,"Wrong backup passphrase"],[{...latest,buffer:damaged},password]]) {
    await page.locator("#recovery-file").setInputFiles(data);
    await page.locator("#recovery-password").fill(pass);
    await submit.click();
    await expect(submit).toBeEnabled({timeout:15000});
    await expect(page.locator("#error")).toContainText("Cannot verify this backup");
    expect(await stored(page,fileKey)).toEqual(broken);
    expect(await stored(page,copyKey)).toEqual(mirror);
    await expect(page.locator("#feed article")).toHaveCount(0);
  }
  await page.locator("#recovery-file").setInputFiles(latest);
  await submit.click();
  await expect(page.getByText("Keep the last signed record")).toBeVisible({timeout:15000});
  await expect(page.getByText("redacted in the latest snapshot")).toHaveCount(0);
  const db=await sqliteFile(page,fileKey);
  expect(db.exec("SELECT seq,kind,body FROM events ORDER BY seq")[0].values)
    .toEqual([[1,"message",null],[2,"delete",null],[3,"message","Keep the last signed record"]]);
  db.close();
  expect((await stored(page,key("quarantine-copy:"+address))).copy).toEqual(mirror);
  expect((await stored(page,key("quarantine:"+address))).bytes).toEqual(new Uint8Array(broken));
  await send(page,"Written offline after repair");
  await restart(page);
  await expect(page.getByText("Written offline after repair")).toBeVisible();
  await expect(page.locator("#feed article")).toHaveCount(2);
});

test("a quota failure rolls back the entire multi-author repair before retry",{tag:"@acceptance"},async({page:a,browser})=>{
  test.setTimeout(100000);
  const b=await browser.newPage();
  try {
    await open(a);await open(b);
    await send(a,"My offline history");await send(b,"A verified reply");
    await invite(a,b);await approve(a,b);
    await expect(a.getByText("A verified reply")).toBeVisible();
    const address=await owner(a),author=await owner(b);
    const myKey=await chatFile(a),theirKey=key("chat:peer:"+address+":"+author+".sqlite");
    const badA=Buffer.from("broken local"),badB=Buffer.from("broken peer");
    await putStored(a,myKey,badA);
    await putStored(a,theirKey,badB);
    await a.context().setOffline(true);
    await restart(a);
    const submit=a.locator("#submit-login");
    await expect(submit).toHaveText("Restore verified copy");
    await expect(a.locator("#info")).toContainText("2 histories");
    if (process.env.REPAIR_SCREEN) await a.screenshot({path:process.env.REPAIR_SCREEN});
    await a.evaluate(key=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,name) {
        if(name===key) {
          IDBObjectStore.prototype.put=put;
          throw new DOMException("Full","QuotaExceededError");
        }
        return put.call(this,value,name);
      };
    },theirKey[2]);
    await submit.click();
    await expect(a.locator("#error")).toContainText("Storage is full");
    await expect(a.locator("#feed article")).toHaveCount(0);
    expect(await stored(a,myKey)).toEqual(badA);
    expect(await stored(a,theirKey)).toEqual(badB);
    expect(await stored(a,key("quarantine:"+address))).toBeUndefined();
    await submit.click();
    await expect(a.getByText("My offline history")).toBeVisible();
    await expect(a.getByText("A verified reply")).toBeVisible();
    for (const id of [myKey,theirKey]) (await sqliteFile(a,id)).close();
    await restart(a);
    await expect(a.locator("#feed article")).toHaveCount(2);
  } finally {await b.close();}
});
