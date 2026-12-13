import {test,expect} from "@playwright/test";
import {login,send,stored,putStored,chatStore,chatFile,sqliteFile} from "./room-helpers.js";
import {invite,approve} from "./peer-helpers.js";
import {verifyMessage} from "../chat-core/events.js";

const file=new URL("../desktop/room.html",import.meta.url).href;
const address=async page=>(await stored(page,[...chatStore,"profile"])).address;
const state=(page,status)=>expect(page.locator("#peer-status")).toHaveAttribute("data-state",status,{timeout:15000});
async function open(page) {
  // No HTTP API, market data or WebSocket signalling available to these profiles.
  await page.route(/^https:/,route=>route.abort());
  await page.route("http://**",route=>route.abort());
  await page.routeWebSocket(/^wss?:/,()=>{});
  await page.goto(file);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
}
async function fits(page) {
  // Measure the final box. During ui-reveal a fractional translateY can
  // make Chromium report a 44px button as 43.999969px.
  await page.locator("#peer-panel:visible,#modal:visible").evaluateAll(panels=>
    Promise.all(panels.flatMap(panel=>panel.getAnimations().filter(a=>a.animationName==="ui-reveal").map(a=>a.finished))));
  expect(await page.locator("#peer-panel,#peer-actions,#peer-roster,#peer-roster li,#modal,#choices,#message-verification").evaluateAll(all=>
    all.filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.id||el.tagName))).toEqual([]);
  for (const id of ["peer-actions","choices"]) {
    const bounds=await page.locator("#"+id+" button:visible").evaluateAll(all=>all.map(el=>el.getBoundingClientRect().toJSON()));
    for (const b of bounds) {
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(Math.abs(b.top-bounds[0].top)).toBeLessThanOrEqual(1);
    }
  }
}

test("three offline profiles pair directly, never forward a third author's posts and can disconnect individually",{tag:"@acceptance"},async({page:a,browser})=>{
  test.setTimeout(135000);
  const b=await browser.newPage(),c=await browser.newPage();
  try {
    await a.setViewportSize({width:320,height:568});
    for (const page of [a,b,c]) await open(page);
    await invite(a,b);await approve(a,b);
    await send(b,"Only my approved peers");
    await expect(a.getByText("Only my approved peers")).toBeVisible();
    await a.locator("#peer-button").click();
    await a.locator("#peer-add").click();
    await fits(a);
    await a.locator("#peer-input").fill("unfinished code");
    await send(b,"Keep typing");
    await expect(a.getByText("Keep typing")).toHaveCount(1);
    await expect(a.locator("#peer-input")).toHaveValue("unfinished code");
    await a.locator("#peer-input").fill("AB1.old");
    await a.locator("#peer-join").click();
    await expect(a.locator("#peer-problem")).toContainText("Could not verify");
    await expect(a.locator("#peer-status")).toHaveText("Synced · 1 peer");
    await a.keyboard.press("Escape");
    await invite(a,c);
    await a.locator("#peer-share").click();
    await state(a,"waiting");
    await expect(c.locator("#feed article")).toHaveCount(0);
    await c.locator("#peer-share").click();
    for(const page of [a,c]) await state(page,"synced");
    await expect(a.locator("#peer-roster li")).toHaveCount(2);
    await expect(a.locator("#peer-status")).toHaveText("Synced · 2 peers");
    await fits(a);
    await a.locator("#peer-done").click();await c.locator("#peer-done").click();
    await send(a,"One room, two direct links");
    for (const page of [b,c]) await expect(page.getByText("One room, two direct links")).toBeVisible();
    await expect(c.getByText("Only my approved peers")).toHaveCount(0);
    await invite(b,c);await approve(b,c);
    await expect(c.getByText("Only my approved peers")).toBeVisible();
    await expect(c.getByText("One room, two direct links")).toHaveCount(1);
    await b.locator("#feed article").filter({hasText:"Only my approved peers"}).locator(".remove").click();
    for (const page of [a,c]) await expect(page.getByText("Only my approved peers")).toHaveCount(0);
    const cAddress=await address(c);
    await a.locator("#peer-button").click();
    await a.locator('#peer-roster [data-address="'+cAddress+'"] button').click();
    await expect(a.locator("#peer-status")).toHaveText("Synced · 1 peer");
    await expect(c.locator("#peer-status")).toHaveText("Synced · 1 peer");
    await a.locator("#peer-done").click();
    await send(a,"Direct to B only");
    await expect(b.getByText("Direct to B only")).toBeVisible();
    await send(b,"B is still connected");
    await expect(c.getByText("B is still connected")).toBeVisible();
    await expect(c.getByText("Direct to B only")).toHaveCount(0);
    await a.reload();await login(a,"unlock");
    await expect(a.getByText("B is still connected")).toBeVisible();
    await expect(a.getByText("Only my approved peers")).toHaveCount(0);
    const owner=await address(a);
    await putStored(a,[...chatStore,"contacts:"+owner],undefined);
    for (const other of [await address(b),cAddress]) {
      await putStored(a,[...chatStore,"head:peer:"+owner+":"+other],undefined);
    }
    await a.reload();await login(a,"unlock");
    await expect(a.locator("#error")).toContainText("Cannot verify local history");
    await expect(a.locator("#feed article")).toHaveCount(0);
    await expect(a.locator("#submit-login")).toHaveText("Restore verified copy");
    await a.locator("#submit-login").click();
    await expect(a.getByText("B is still connected")).toBeVisible();
    await expect(a.getByText("Only my approved peers")).toHaveCount(0);
    expect((await stored(a,[...chatStore,"contacts:"+owner])).sort()).toEqual([await address(b),cAddress].sort());
    await a.reload();await login(a,"unlock");
    await expect(a.getByText("B is still connected")).toBeVisible();
  } finally {await b.close();await c.close();}
});

test("selecting a byline rechecks the exact visible body and stored signature after a cold reload",{tag:"@acceptance"},async({page,context})=>{
  await page.setViewportSize({width:320,height:568});
  await open(page);
  await send(page,"검증 가능한 메시지 · $JUP");
  const owner=await address(page),key=await chatFile(page);
  const [row]=await stored(page,[...chatStore,"replica:"+owner]);
  await verifyMessage(owner,row,1,"start");
  await context.setOffline(true);
  await page.reload();await login(page,"unlock");
  const byline=page.locator("#feed .byline button").last();
  await byline.click();
  const proof=page.locator("#message-verification");
  await expect(proof).toHaveAttribute("data-state","verified");
  for (const text of [row.sig,row.id,row.value]) await expect(proof).toContainText(text);
  await fits(page);
  await page.locator("#done").click();
  const body=page.locator("#feed article p").first();
  await body.evaluate(p=>p.textContent="Different text");
  await byline.click();
  await expect(proof).toHaveAttribute("data-state","unverified");
  await expect(proof.locator("dd")).toHaveCount(0);
  await page.locator("#done").click();
  await body.evaluate((p,text)=>p.textContent=text,row.text);
  const db=await sqliteFile(page,key);
  db.run("UPDATE events SET signature=? WHERE seq=1",["invalid"]);
  await putStored(page,key,Buffer.from(db.export()));db.close();
  await byline.click();
  await expect(proof).toHaveAttribute("data-state","unverified");
});

for(const part of ["approval","message"]) test("a corrupted "+part+" signature prevents the affected transfer",async({page:a,browser})=>{
  test.setTimeout(90000);
  const b=await browser.newPage();
  try {
    // Fault injection is limited to this disposable test channel.
    await a.addInitScript(part=>{
      const send=RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send=function(data) {
        const frame=JSON.parse(data);
        if (part==="approval" && frame.op==="ready") frame.sig="invalid";
        if (part==="message" && frame.op==="page") frame.rows.at(-1).sig="invalid";
        return send.call(this,JSON.stringify(frame));
      };
    },part);
    await open(a);await open(b);
    await send(a,"valid prefix");await send(a,"refuse this page");
    await invite(a,b);
    await b.locator("#peer-share").click();
    await state(b,"waiting");
    await a.locator("#peer-share").click();
    await state(b,"failed");
    await expect(b.locator("#peer-problem")).toContainText("check failed");
    await expect(b.locator("#feed article")).toHaveCount(0);
    const author=await address(a),owner=await address(b);
    const key=[...chatStore,"chat:peer:"+owner+":"+author+".sqlite"];
    if (part==="approval") {
      expect(await stored(b,key)).toBeUndefined();
      expect(await stored(b,[...chatStore,"contacts:"+owner])).toBeUndefined();
    } else {
      const db=await sqliteFile(b,key);
      expect(db.exec("SELECT COUNT(*) FROM events")[0].values).toEqual([[0]]);
      db.close();
    }
    await b.reload();await login(b,"unlock");
    await expect(b.locator("#feed article")).toHaveCount(0);
  } finally {await b.close();}
});
