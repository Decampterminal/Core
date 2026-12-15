import {test,expect} from "@playwright/test";
import {choose,login,send,chatFile,stored,putStored,sqliteFile,expectMessageSides} from "./room-helpers.js";
import {openLocal,join,leave,publicFile,relayHub} from "./global-helpers.js";
import {verifyPublic,channel} from "../chat-core/public-events.js";

const draft="#composer input",feed="#feed article",button="#composer button";
const submit=page=>page.getByRole("button",{name:"Add to draft",exact:true}).click();
test("global chat requires explicit opt-in and keeps local history, new drafts and relays separate",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await send(page,"private notes $ETH");
  await page.locator(draft).fill("local draft");
  await page.locator("#global-chat").click();
  await expect(page.locator("#info")).toContainText("Anyone may read");
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  expect(mock.links).toHaveLength(0);
  await join(page);
  expect(mock.links.map(l=>l.filter["#t"])).toEqual([[channel],[channel]]);
  expect(mock.sent).toHaveLength(0);
  await expect(page.locator(draft)).toHaveValue("");
  await expect(page.locator(feed)).toHaveCount(0);
  await expect(page.locator("#history")).toBeHidden();
  await page.locator(draft).fill("public draft");
  await leave(page);
  await expect.poll(()=>mock.links.filter(l=>l.closed).length).toBe(2);
  await expect(page.locator(draft)).toHaveValue("local draft");
  await expect(page.locator(feed+" p")).toHaveText("private notes $ETH");
  await join(page);await expect(page.locator(draft)).toHaveValue("public draft");
  await page.reload();
  await expect(page.locator("#global-chat")).toHaveAttribute("aria-pressed","false");
  await expect(page.locator(draft)).toHaveValue("");
  expect(mock.links).toHaveLength(4);
  expect(mock.sent).toHaveLength(0);
});
test("a self-reported position reaches the draft first and confirmed public text is separate from peer journals",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  const file=await chatFile(page),before=await stored(page,file);
  await page.locator("#insert-position").click();
  await choose(page,"#position-side","Short");
  for(const invalid of ["","-300","0","1e8","300,00","not a number"]) {
    await page.locator("#position-entry").fill(invalid);
    await submit(page);
    await expect(page.locator("#error")).toContainText("positive price");
  }
  await page.locator("#position-entry").fill("45,250.50");
  await page.locator("#position-target").fill("43000");
  await page.locator("#position-stop").fill("46300");
  await submit(page);
  const text="$BTC Short · Entry 45250.50 · Target 43000 · Stop 46300";
  await expect(page.locator(draft)).toHaveValue(text);
  expect(mock.sent).toHaveLength(0);
  await page.locator(button).click();
  await expect(page.locator(feed+" p")).toHaveText(text);
  await expect(page.locator(feed+" .remove")).toHaveCount(0);
  await expect(page.locator(draft)).toHaveValue("");
  expect(mock.sent).toHaveLength(2);
  expect((await verifyPublic(mock.sent[0])).text).toBe(text);
  expect(mock.sent[0]).toEqual(mock.sent[1]);
  await expect.poll(async()=>Boolean(await stored(page,publicFile))).toBe(true);
  const db=await sqliteFile(page,publicFile);
  try {
    const records=db.exec("SELECT id,body FROM notes")[0].values;
    expect(records).toHaveLength(1);expect(records[0][0]).toEqual(mock.sent[0].id);
    expect(JSON.parse(records[0][1])).toEqual(mock.sent[0]);
  } finally {db.close();}
  expect(await stored(page,file)).toEqual(before);
  await leave(page);
  await expect(page.locator(feed)).toHaveCount(0);
  await expect(page.locator("#history")).toBeVisible();
});
test("two independent desktops verify a shared post once, open its ticker, and mute the sender without publishing",async({page,browser})=>{
  const recipient=await browser.newPage();
  try {
    const a=await openLocal(page),b=await openLocal(recipient);
    await login(page);await expect(page.locator("#modal")).toBeHidden();
    await join(page);await join(recipient);
    await page.clock.setFixedTime(new Date());
    const text="Watching $ETH, $AAPL and $VIX";
    await send(page,text);
    const note=a.sent[0];
    for(const link of b.links) link.deliver(note);
    await expect(recipient.locator(feed+" p")).toHaveText(text);
    await expect(recipient.locator(feed+" .byline small")).toHaveText("Public");
    await expect(recipient.locator(feed+" a.chart-tag")).toHaveAttribute("href","https://www.tradingview.com/chart/?symbol=CBOE%3AVIX");
    await recipient.locator('[data-symbol="series:ETH"]').click();
    await expect(recipient.locator("#area-series-ETH")).toBeVisible();
    await recipient.locator(feed+" .byline button").click();
    await expect(recipient.locator("#message-verification")).toHaveAttribute("data-state","verified");
    await expect(recipient.locator("#message-verification")).toContainText("Schnorr");
    await recipient.getByRole("button",{name:"Mute",exact:true}).click();
    await expect(recipient.locator(feed)).toHaveCount(0);
    await page.locator(draft).fill("second post");
    await page.locator(button).click();
    // Public posts with the same timestamp are ordered by event ID.
    await expect(page.locator(feed).getByText("second post",{exact:true})).toHaveCount(1);
    await expect.poll(()=>a.sent.length).toBe(4);
    b.links[0].deliver(a.sent[2]);
    expect(b.sent).toHaveLength(0);
    await recipient.locator("#global-chat").click();
    await expect(recipient.getByText("Unmute all",{exact:true})).toBeVisible();
    await expect(recipient.locator(feed)).toHaveCount(0);
  } finally {await recipient.close();}
});
test("tampered messages are rejected on receipt and again from offline SQLite",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);await send(page,"authentic $BTC");
  await expect.poll(async()=>Boolean(await stored(page,publicFile))).toBe(true);
  const db=await sqliteFile(page,publicFile);
  const broken={...mock.sent[0],content:"changed"};
  try {db.run("UPDATE notes SET body=?",[JSON.stringify(broken)]);await putStored(page,publicFile,db.export());}
  finally{db.close();}
  await page.reload();await join(page);
  mock.links.at(-1).deliver(broken);
  await page.locator("#global-chat").click();
  await expect(page.locator("#global-info")).toContainText("Rejected 1");
  await page.keyboard.press("Escape");
  await expect(page.locator(feed)).toHaveCount(0);
  mock.links.at(-1).deliver(mock.sent[0]);
  await expect(page.locator(feed+" p")).toHaveText("authentic $BTC");
  await expect(page.locator("#feed")).not.toContainText("changed");
});
test("rejected posts and connectivity changes retain the draft and never queue an automatic resend",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  mock.accept=false;
  await page.locator(draft).fill("keep on rejection");
  await page.locator(button).click();
  await expect(page.locator("#notice")).toContainText("No relay confirmed");
  await expect(page.locator(draft)).toHaveValue("keep on rejection");
  await expect(page.locator(feed)).toHaveCount(0);
  await page.context().setOffline(true);
  await expect(page.locator("#global-status")).toHaveText("Public · Offline");
  await page.locator(button).click();
  await expect(page.locator("#notice")).toContainText("Waiting for a public relay");
  await page.context().setOffline(false);
  await expect(page.locator("#global-status")).toHaveText("Public · 2/2");
  expect(mock.sent).toHaveLength(2);
  await expect(page.locator(draft)).toHaveValue("keep on rejection");
  await expect(page.locator(feed)).toHaveCount(0);
});
test("offline restart reads verified public cache without joining by default or unlocking a key",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);await send(page,"public cache");
  await expect.poll(async()=>Boolean(await stored(page,publicFile))).toBe(true);
  await page.context().setOffline(true);await page.reload();
  await expect(page.locator(feed)).toHaveCount(0);
  await join(page,true);
  await expect(page.locator(feed+" p")).toHaveText("public cache");
  await expect(page.locator("#login")).toHaveText("Sign in");
  expect(mock.links).toHaveLength(2);
});
test("detached global chat keeps the same signed identity and opens charts on its owner desk",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  await page.locator("#room").hover();
  const [child]=await Promise.all([page.waitForEvent("popup"),page.locator("#pop-chat").click()]);
  await child.locator("#insert-ticker").click();
  await child.locator("#browse-tickers").click();
  await child.locator("#symbol-search").fill("apple");
  await child.locator('[data-chart="tv:NASDAQ:AAPL"]').click();
  await expect(child.locator(draft)).toHaveValue("$NASDAQ:AAPL");
  await expect(page.locator("#chart-library")).toHaveCount(1);
  await child.locator(draft).clear();
  await child.locator("#insert-position").click();
  await choose(child,"#position-market","ETH / USDT");
  await child.locator("#position-entry").fill("2350");
  await submit(child);
  await expect(child.locator(draft)).toHaveValue("$ETH Long · Entry 2350");
  await child.locator(button).click();
  await child.locator('[data-symbol="series:ETH"]').click();
  await expect(page.locator("#area-series-ETH")).toBeVisible();
  await child.close();
  await expect(page.locator(feed+" p")).toHaveText("$ETH Long · Entry 2350");
  await expect(page.locator("#global-status")).toHaveText("Public · 2/2");
  expect(mock.links).toHaveLength(2);expect(mock.sent).toHaveLength(2);
});

test("two signed-in desktops exchange global posts and catch up from relays after going offline",async({page,browser})=>{
  const second=await browser.newPage(),hub=relayHub();
  try {
    const host=await openLocal(page,hub),guest=await openLocal(second,hub);
    await login(page);await login(second);
    await send(page,"local only");
    await expect(second.locator("#modal")).toBeHidden();
    await join(page);await join(second);
    await send(page,"First $SOL");
    await expect(second.locator(feed+" p")).toHaveText("First $SOL");
    const publish=async(p,text)=>{
      await p.locator(draft).fill(text);
      await p.locator(button).click();
      await expect(p.locator(draft)).toHaveValue("");
    };
    await publish(second,"Reply $BTC");
    await expect(page.locator(feed)).toHaveCount(2);
    await expect(page.locator("#feed")).toContainText("Reply $BTC");
    await expect(second.locator(feed)).toHaveCount(2);
    await expectMessageSides(second,"Reply $BTC","First $SOL");
    for(const width of [320,390,1440]) {
      await page.setViewportSize({width,height:800});
      await expectMessageSides(page,"First $SOL","Reply $BTC");
    }
    expect((await verifyPublic(host.sent[0])).address).not.toBe((await verifyPublic(guest.sent[0])).address);
    await second.context().setOffline(true);
    await expect(second.locator("#global-status")).toHaveText("Public · Offline");
    await expect.poll(()=>guest.links.filter(s=>s.closed).length).toBe(2);
    await publish(page,"Missed while disconnected");
    await expect(second.locator(feed)).toHaveCount(2);
    await second.context().setOffline(false);
    await expect(second.locator("#global-status")).toHaveText("Public · 2/2");
    await expect(second.locator("#feed")).toContainText("Missed while disconnected");
    await expect(second.locator(feed)).toHaveCount(3);
    await expect(second.locator("#feed")).not.toContainText("local only");
    expect(guest.sent).toHaveLength(2);
    expect(host.sent).toHaveLength(4);
    for(const relay of hub.values()) expect(relay.events.size).toBe(3);
    await leave(page);
    await expect(page.locator(feed+" p")).toHaveText("local only");
  } finally {await second.close();}
});

test("retry keeps the original signed envelope, but an edited draft is a new request",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  mock.accept=false;
  const text="do not duplicate this";
  await page.locator(draft).fill(text);
  await page.locator(button).click();
  await expect(page.locator("#notice")).toContainText("No relay confirmed");
  mock.accept=true;
  await page.locator(button).click();
  await expect(page.locator(draft)).toHaveValue("");
  await expect(page.locator(feed+" p")).toHaveText(text);
  await expect.poll(()=>mock.sent.length).toBe(4);
  expect(mock.sent.every(event=>event.id===mock.sent[0].id)).toBe(true);
  mock.accept=false;
  await page.locator(draft).fill(text);
  await page.locator(button).click();
  await expect(page.locator("#notice")).toContainText("No relay confirmed");
  expect(mock.sent[4].id).not.toBe(mock.sent[0].id);
  await page.locator(draft).fill(text+" edited");
  await page.locator(draft).fill(text);
  mock.accept=true;
  await page.locator(button).click();
  await expect(page.locator(draft)).toHaveValue("");
  await expect(page.locator(feed)).toHaveCount(2);
  expect(mock.sent[6].id).not.toBe(mock.sent[4].id);
});

test("offline cache requires SQL row identifiers and timestamps to match each signed note",async({page})=>{
  const mock=await openLocal(page);
  await login(page);await expect(page.locator("#modal")).toBeHidden();
  await join(page);
  for(const text of ["altered time","altered id","intact"]) {
    await page.locator(draft).fill(text);
    await page.locator(button).click();
    await expect(page.locator(draft)).toHaveValue("");
  }
  await expect.poll(async()=>{
    if(!await stored(page,publicFile)) return 0;
    const db=await sqliteFile(page,publicFile);
    try {return db.exec("SELECT count(*) FROM notes")[0].values[0][0];}
    finally {db.close();}
  }).toBe(3);
  const db=await sqliteFile(page,publicFile);
  try {
    db.run("UPDATE notes SET at=at+1000 WHERE id=?",[mock.sent[0].id]);
    db.run("UPDATE notes SET id=? WHERE id=?",["0".repeat(64),mock.sent[2].id]);
    await putStored(page,publicFile,db.export());
  } finally {db.close();}
  await page.context().setOffline(true);
  await page.reload();await join(page,true);
  await expect(page.locator(feed+" p")).toHaveText("intact");
  expect(mock.sent).toHaveLength(6);
});
