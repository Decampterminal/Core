import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {login,send,chatFile,sqliteFile,choose,phrase,expectMessageSides} from "./room-helpers.js";
import {createProfile} from "../chat-core/identity.js";
import {createPreviewEvent,empty,extend,previewCounts} from "../chat-core/events.js";
import {sealTransfer} from "../chat-core/backup.js";
import {invite,approve} from "./peer-helpers.js";
import {examples} from "../previews/room-demo.js";

const file=new URL("../desktop/room.html",import.meta.url).href;
const password="testing-history-backups";
async function expectRealRoom(page) {
  await expect(page.locator("#credits,#count,#local-history")).toHaveCount(0);
  await expect(page.locator("#archive")).toContainText("Chat backup");
  await expect(page.locator("#app-version")).toHaveText(/^decapm \d+\.\d+\.\d+/);
  await expect(page.locator("#feed .byline small").filter({hasText:"Demo"})).toHaveCount(0);
}
async function open(page) {
  await page.context().route(/^https:/,r=>r.abort());
  await page.context().routeWebSocket(/^wss:/,()=>{});
  await page.goto(file);
  await expect(page.locator("#feed article")).toHaveCount(0);
  await expectRealRoom(page);
}
async function save(page,selector) {
  const sent=page.waitForEvent("download");
  await page.locator(selector).click();
  const download=await sent;
  return {name:download.suggestedFilename(),buffer:await readFile(await download.path()),mimeType:"application/octet-stream"};
}
async function backup(page) {
  await page.locator("#history").click();
  await page.getByRole("button",{name:"Export history"}).click();
  await page.locator("#history-password").fill(password);
  await page.locator("#history-repeat").fill(password);
  const data=await save(page,"#history-submit");
  expect(data.name).toMatch(/\.abchat$/);
  return data;
}
async function restore(page,data,pass=password) {
  await page.locator("#history").click();
  await page.getByRole("button",{name:"Restore history"}).click();
  await page.locator("#history-file").setInputFiles(data);
  await page.locator("#history-password").fill(pass);
  await page.locator("#history-submit").click();
}

test("release UI starts empty and keeps real chat actions usable at compact widths",{tag:"@acceptance"},async({page})=>{
  await open(page);
  await expect(page.locator("#feed .room-empty h3")).toHaveText("Your trading room");
  await login(page);
  await expect(page.locator("#history")).toBeVisible();
  await expectRealRoom(page);
  await expect(page.locator("#feed .room-empty h3")).toHaveText("Start a conversation");
  const fresh=await sqliteFile(page,await chatFile(page));
  expect(fresh.exec("select count(*) from events")[0].values).toEqual([[0]]);
  fresh.close();
  await page.locator("#history").click();
  await expect(page.locator("#info")).toContainText("0 verified messages");
  for (const width of [320,390,720,851,1024,1440]) {
    await page.setViewportSize({width,height:720});
    expect(await page.evaluate(()=>{
      const rect=[...document.querySelectorAll("#choices button")].map(b=>b.getBoundingClientRect());
      return rect.length===2 && rect.every(b=>b.height>=44 && b.right<=innerWidth && b.left>=0 && Math.abs(b.top-rect[0].top)<=1)
        && document.documentElement.scrollWidth===innerWidth;
    })).toBe(true);
  }
  await page.locator("#done").click();
  await send(page,"Unmetered message");
  await page.reload();
  await login(page,"unlock");
  await expect(page.getByText("Unmetered message")).toBeVisible();
  await page.locator("#feed .remove").click();
  await expect(page.locator("#feed article")).toHaveCount(0);
  await expectRealRoom(page);
  const db=await sqliteFile(page,await chatFile(page));
  expect(db.exec("select kind,body from events order by seq")[0].values).toEqual([["message",null],["delete",null]]);
  db.close();
  await page.locator("#login").click();
  await page.getByRole("button",{name:"Sign out"}).click();
  await expect(page.locator("#feed .room-empty h3")).toHaveText("Your trading room");
  await expectRealRoom(page);
});

test("encrypted migration restores two verified streams, preserves redactions and rejects conflicts",async({page:a,browser})=>{
  test.setTimeout(110000);
  const b=await browser.newPage(),c=await browser.newPage();
  try {
    for (const page of [a,b,c]) await open(page);
    for (const page of [a,b]) {
      await login(page);
      await expect(page.locator("#modal")).toBeHidden();
    }
    await a.locator("#login").click();
    const key=await save(a,"#choices button:nth-child(2)");
    await a.locator("#done").click();
    await send(a,"removed before backup");
    await a.locator("#feed .remove").click();
    await expect(a.locator("#feed article")).toHaveCount(0);
    await send(a,"retained by owner");
    await invite(a,b);
    await approve(a,b);
    await send(b,"retained by peer");
    await expect(a.getByText("retained by peer")).toBeVisible();
    const data=await backup(a);
    expect(data.buffer.includes("retained")).toBe(false);
    for (const [page,pass,corrupt] of [[b,password,false],[a,password+"-wrong",false],[a,password,true]]) {
      const buffer=Buffer.from(data.buffer);
      if (corrupt) buffer[buffer.length-1]^=1;
      await restore(page,{...data,buffer},pass);
      await expect(page.locator("#error")).toContainText("Cannot verify");
      await page.locator("#done").click();
      await expect(page.getByText("retained by peer")).toBeVisible();
    }
    await login(c,"import",key);
    await expect(c.locator("#history")).toBeVisible();
    await expect(c.locator("#feed article")).toHaveCount(0);
    await restore(c,data);
    await expect(c.locator("#notice")).toContainText("History restored");
    await login(c,"unlock");
    await expect(c.locator("#feed article p")).toHaveText(["retained by owner","retained by peer"]);
    await restore(c,data);
    await expect(c.locator("#error")).toContainText("already on this device");
    await c.locator("#done").click();
    await send(c,"after migration");
    await restore(c,data);
    await expect(c.locator("#error")).toContainText("older or conflicts");
    await c.locator("#done").click();
    await send(a,"diverging branch");
    await restore(c,await backup(a));
    await expect(c.locator("#error")).toContainText("older or conflicts");
    await c.reload();
    await login(c,"unlock");
    await expect(c.locator("#feed article p")).toHaveText(["retained by owner","retained by peer","after migration"]);
  } finally {await b.close();await c.close();}
});

test("upgrade keeps signed preview records and writes only messages and deletions",{tag:"@acceptance"},async({page})=>{
  let release=false;
  await page.context().routeWebSocket(/^wss:/,()=>{});
  await page.context().route(/^https:/,route=>route.abort());
  await page.context().route("https://room.test/",route=>route.fulfill({
    path:release?"desktop/room.html":"frontend/room.html",contentType:"text/html"
  }));
  await page.goto("https://room.test/");
  await login(page);
  await page.locator("#credits").click();
  await page.getByRole("button",{name:"Add 100 credits"}).click();
  await expect(page.locator("#credits")).toHaveText("228 credits");
  await send(page,"from earlier preview");
  await expect(page.locator("#count")).toContainText("998 / 1,000");
  const before=await sqliteFile(page,await chatFile(page));
  const prefix=before.exec("select seq,id,previous,kind,value,signature from events order by seq")[0].values;
  before.close();
  release=true;
  await page.reload();
  await expect(page.locator("#feed article")).toHaveCount(0);
  await login(page,"unlock");
  await expect(page.locator("#feed article p")).toHaveText(["from earlier preview"]);
  await expectRealRoom(page);
  await page.locator("#room .layout-button").click();
  await page.locator("#archive").click();
  await expect(page.locator("#info")).toContainText("1 verified message on this device");
  await page.locator("#done").click();
  if (await page.locator("#layout-dialog").isVisible()) await page.locator("#layout-dialog [data-close]").first().click();
  await send(page,"new desktop post");
  await page.locator("#feed .remove").first().click();
  await expect(page.locator("#feed article p")).toHaveText(["new desktop post"]);
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#feed article p")).toHaveText(["new desktop post"]);
  const db=await sqliteFile(page,await chatFile(page));
  expect(db.exec("select seq,id,previous,kind,value,signature from events order by seq limit 2")[0].values).toEqual(prefix);
  expect(db.exec("select kind,body from events order by seq")[0].values)
    .toEqual([["demo-top-up",null],["post",null],["message","new desktop post"],["delete",null]]);
  db.close();
});

test("paired preview sends only verified posts, even when the signed text matches a sample",{tag:"@acceptance"},async({page,browser})=>{
  test.setTimeout(65000);
  const peer=await browser.newPage();
  try {
    await open(page);
    await login(page);
    await expect(page.locator("#modal")).toBeHidden();
    await peer.context().route(/^https:/,r=>r.abort());
    await peer.context().routeWebSocket(/^wss:/,()=>{});
    await peer.goto(new URL("../frontend/room.html",import.meta.url).href);
    await login(peer);
    await expect(peer.locator("#feed article")).toHaveCount(examples.length);
    await peer.locator("#credits").click();
    await peer.getByRole("button",{name:"Add 100 credits"}).click();
    await expect(peer.locator("#credits")).toHaveText("228 credits");
    await invite(peer,page);
    await expect(page.locator("#peer-panel")).not.toContainText(/credits?|top-up/i);
    await approve(peer,page);
    await expect(page.locator("#feed article")).toHaveCount(0);
    await expectRealRoom(page);
    const text=examples[0][1];
    await send(peer,text);
    await expect(page.locator("#feed article p")).toHaveText([text]);
    await expect(page.locator("#feed .byline small")).toHaveText("Peer");
    await page.locator("#feed .byline button").click();
    await expect(page.locator("#message-verification")).toHaveAttribute("data-state","verified");
    await page.locator("#done").click();
    await send(page,"From desktop");
    await expect(peer.locator("#feed article p").last()).toHaveText("From desktop");
    await expect(peer.locator("#credits")).toHaveText("227 credits");
    await page.reload();
    await login(page,"unlock");
    await expect(page.locator("#feed article p")).toHaveText([text,"From desktop"]);
    await expectMessageSides(page,"From desktop",text);
    await expectRealRoom(page);
  } finally {await peer.close();}
});

test("an exhausted preview transfer opens without payment and continues its signed chain",{tag:"@acceptance"},async({page})=>{
  test.setTimeout(65000);
  const prior=globalThis.location;
  let identity;
  try {
    globalThis.location=new URL(file);
    identity=await createProfile(phrase);
  } finally {
    if (prior===undefined) delete globalThis.location;
    else globalThis.location=prior;
  }
  let history=empty();
  for (let i=1;i<=128;i++) {
    const row=await createPreviewEvent(identity,history,"post","Previous "+i);
    history=await extend(identity.address,history,[row]);
  }
  expect(previewCounts(history.state).balance).toBe(0);
  const transfer=await sealTransfer(identity,new Map([[identity.address,history.rows]]),password);
  await open(page);
  await page.locator("#login").click();
  await choose(page,"#method","Move from another device");
  await page.locator("#move-file").setInputFiles({
    name:"old.abmove",buffer:Buffer.from(await transfer.arrayBuffer()),mimeType:"application/octet-stream"
  });
  await page.locator("#transfer-password").fill(password);
  await page.locator("#password").fill(phrase);
  await page.locator("#submit-login").click();
  await expect(page.locator(".ui-confirm")).toContainText("128 messages · 1 author",{timeout:15000});
  await page.locator(".ui-confirm .primary").click();
  await expect(page.locator("#feed article")).toHaveCount(100);
  await page.locator("#earlier").click();
  await expect(page.locator("#feed article p")).toHaveText(history.state.own.map(m=>m.text));
  await expectRealRoom(page);
  await send(page,"First desktop message");
  await page.reload();
  await login(page,"unlock");
  await expect(page.locator("#feed article p").last()).toHaveText("First desktop message");
  await expectRealRoom(page);
  const db=await sqliteFile(page,await chatFile(page));
  expect(db.exec("select kind,count(*) from events group by kind order by kind")[0].values)
    .toEqual([["message",1],["post",128]]);
  expect(db.exec("select previous from events where seq=129")[0].values).toEqual([[history.head]]);
  db.close();
});
