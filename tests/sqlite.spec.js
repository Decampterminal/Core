import {test,expect,chromium} from "@playwright/test";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join as path} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {login,send,chatFile,stored,putStored,sqliteFile} from "./room-helpers.js";
import {openLocal,join,leave,publicFile,roomFile} from "./global-helpers.js";

const mirror=[...publicFile.slice(0,2),"recent.mirror.sqlite"];
const articles="#feed article p";
async function enter(page) {
  const mock=await openLocal(page);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  return mock;
}
async function offline(page) {
  await page.context().setOffline(true);
  await page.reload();
  await join(page,true);
}
async function synced(page) {
  const a=await stored(page,publicFile),b=await stored(page,mirror);
  return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b);
}

test("desktop local and public SQLite files reopen after a full browser restart without a network",async()=>{
  test.setTimeout(90000);
  const dir=await mkdtemp(path(tmpdir(),"afterbell-sqlite-test-"));
  const profile=path(dir,"profile");
  let context;
  try {
    context=await chromium.launchPersistentContext(profile);
    const page=context.pages()[0];
    const mock=await openLocal(page);
    await login(page);
    await send(page,"delete this before closing");
    await page.locator("#feed .remove").click();
    await expect(page.locator(articles)).toHaveCount(0);
    const text="내 기기의 글 🎧 · 123";
    await send(page,text);
    const key=await chatFile(page),journal=await stored(page,key);
    await join(page);
    await send(page,"shared and cached");
    expect(mock.sent.map(e=>e.content)).toEqual(["shared and cached","shared and cached"]);
    await context.close();

    context=await chromium.launchPersistentContext(profile,{offline:true});
    const fresh=context.pages()[0],network=await openLocal(fresh);
    await expect(fresh.locator(articles)).toHaveCount(0);
    await join(fresh,true);
    await expect(fresh.locator(articles)).toHaveText("shared and cached");
    expect(network.links).toHaveLength(0);
    expect(await synced(fresh)).toBe(true);
    expect(await stored(fresh,key)).toEqual(journal);
    // Cross-check the browser's SQLite bytes using an independent native reader.
    const disk=path(dir,"journal.sqlite");
    await writeFile(disk,journal);
    const db=new DatabaseSync(disk,{readOnly:true});
    try {
      expect(db.prepare("PRAGMA integrity_check").get().integrity_check).toBe("ok");
      expect(db.prepare("SELECT seq,kind,body FROM events ORDER BY seq").all()).toEqual([
        {seq:1,kind:"message",body:null},{seq:2,kind:"delete",body:null},{seq:3,kind:"message",body:text}
      ]);
      expect(journal.includes(Buffer.from("delete this before closing"))).toBe(false);
    } finally {db.close();}
    await leave(fresh);
    await login(fresh,"unlock");
    await expect(fresh.locator(articles)).toHaveText(text);
    await send(fresh,"offline after restart");
    await expect(fresh.locator(articles)).toHaveCount(2);
    expect(network.sent).toHaveLength(0);
  } finally {
    await context?.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test("a failed mirror write rolls back both files and retry saves locally without publishing again",async({page})=>{
  const mock=await enter(page);
  await send(page,"first committed");
  const before=await stored(page,publicFile);
  expect(before).toEqual(await stored(page,mirror));
  await page.evaluate(key=>{
    const put=IDBObjectStore.prototype.put;
    window.blockMirror=true;
    IDBObjectStore.prototype.put=function(value,id) {
      if(id===key && window.blockMirror) throw new DOMException("Full","QuotaExceededError");
      return put.call(this,value,id);
    };
  },mirror[2]);
  await page.locator("#composer input").fill("second committed");
  await page.locator("#composer button").click();
  await expect(page.locator("#notice")).toContainText("Offline copy pending");
  await expect(page.locator(articles)).toHaveCount(2);
  await expect(page.locator("#composer input")).toHaveValue("");
  for(const key of [publicFile,mirror]) expect(await stored(page,key)).toEqual(before);
  await page.context().setOffline(true);
  await expect(page.locator("#global-status")).toHaveText("Public · Offline");
  await page.setViewportSize({width:320,height:630});
  await page.locator("#global-chat").click();
  await expect(page.locator("#global-info")).toContainText("Offline copy pending");
  const retry=page.getByRole("button",{name:"Retry save",exact:true});
  await expect(retry).toBeVisible();
  expect(await retry.evaluate(el=>el.clientHeight>=44 && el.scrollWidth<=el.clientWidth &&
    document.documentElement.scrollWidth===innerWidth)).toBe(true);
  await page.evaluate(()=>{window.blockMirror=false;});
  await retry.click();
  await expect(page.locator("#notice")).toBeHidden();
  expect(await synced(page)).toBe(true);
  expect(await stored(page,publicFile)).not.toEqual(before);
  await offline(page);
  await expect(page.locator(articles)).toHaveCount(2);
  expect(mock.sent).toHaveLength(4);
});

test("offline recovery restores a truncated or missing primary from the latest verified SQLite mirror",async({page})=>{
  const mock=await enter(page);
  await send(page,"first");
  await page.locator("#composer input").fill("latest");
  await page.locator("#composer button").click();
  await expect(page.locator(articles)).toHaveCount(2);
  const last=await stored(page,mirror);
  for(const bad of [last.subarray(0,last.length-17),undefined]) {
    await putStored(page,publicFile,bad);
    await offline(page);
    await expect(page.locator(articles)).toHaveCount(2);
    await expect.poll(()=>synced(page)).toBe(true);
    const db=await sqliteFile(page,publicFile);
    try {expect(db.exec("SELECT count(*) FROM notes")[0].values).toEqual([[2]]);}
    finally {db.close();}
  }
  expect(mock.sent).toHaveLength(4);
});

test("a legacy single file migrates offline and removes unsigned or expired rows from both copies",async({page})=>{
  await enter(page);await send(page,"legacy public post");
  const legacy=await sqliteFile(page,publicFile);
  try {
    legacy.run("PRAGMA user_version=0");
    legacy.run("INSERT INTO notes VALUES(?,?,?)",["a".repeat(64),Date.now(),"{}"]);
    await putStored(page,publicFile,legacy.export());
    await putStored(page,mirror,undefined);
  } finally {legacy.close();}
  await offline(page);
  await expect(page.locator(articles)).toHaveText("legacy public post");
  await expect.poll(()=>synced(page)).toBe(true);
  const db=await sqliteFile(page,mirror);
  try {
    expect(db.exec("PRAGMA user_version")[0].values).toEqual([[1]]);
    expect(db.exec("SELECT count(*) FROM notes")[0].values).toEqual([[1]]);
  } finally {db.close();}
  await leave(page);
  await page.clock.setFixedTime(new Date(Date.now()+8*86400*1000));
  await join(page,true);
  await expect.poll(async()=>{
    const pruned=await sqliteFile(page,publicFile);
    try {return pruned.exec("SELECT count(*) FROM notes")[0].values[0][0];}
    finally {pruned.close();}
  }).toBe(0);
  expect(await synced(page)).toBe(true);
  await expect(page.locator(articles)).toHaveCount(0);
});

test("two windows sharing the same SQLite cache merge independently received posts by ID",async({page,context,browser})=>{
  const source=await browser.newPage();
  try {
    const events=await enter(source);
    await send(source,"from one");
    await source.locator("#composer input").fill("from two");
    await source.locator("#composer button").click();
    await expect.poll(()=>events.sent.length).toBe(4);
    const mock=await openLocal(page);
    await join(page);
    const other=await context.newPage();
    await other.goto(roomFile);await join(other);
    mock.links[0].deliver(events.sent[0]);
    mock.links[2].deliver(events.sent[2]);
    await expect(page.locator(articles)).toHaveText("from one");
    await expect(other.locator(articles)).toHaveText("from two");
    expect(await synced(page)).toBe(true);
    await offline(page);
    await expect(page.locator(articles)).toHaveCount(2);
    expect((await page.locator(articles).allTextContents()).sort()).toEqual(["from one","from two"]);
    expect(mock.sent).toEqual([]);
  } finally {await source.close();}
});
