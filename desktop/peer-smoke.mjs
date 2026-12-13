import {_electron as electron} from "playwright";
import {expect} from "@playwright/test";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {login,send} from "../tests/room-helpers.js";
import {invite,approve} from "../tests/peer-helpers.js";

const executablePath=process.argv[2];
if (!executablePath) throw Error("Provide a packaged decapm executable.");
const dir=await mkdtemp(join(tmpdir(),"afterbell-pair-"));
const instances=[];
async function open(name) {
  const app=await electron.launch({executablePath,args:["--user-data-dir="+join(dir,name),"--disable-gpu"],timeout:25000});
  instances.push(app);
  const page=await app.firstWindow();
  page.setDefaultTimeout(18000);
  await expect(page.locator("#feed article")).toHaveCount(0);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  await expect(page.locator("#feed article,#credits,#count")).toHaveCount(0);
  return page;
}
try {
  const a=await open("sender"),b=await open("receiver");
  await send(a,"Signed before pairing");
  await invite(a,b);
  await expect(b.locator("#peer-panel")).not.toContainText(/demo|credits?|top-up/i);
  await expect(b.locator("#feed article")).toHaveCount(0);
  await approve(a,b);
  await expect(b.getByText("Signed before pairing")).toBeVisible();
  const fromB="I’m watching the JUP hourly close.";
  await send(b,fromB);
  await expect(a.getByText(fromB)).toBeVisible();
  await a.locator("#feed .remove").click();
  await expect(b.getByText("Signed before pairing")).toHaveCount(0);
  const c=await open("third");
  await invite(a,c);
  await approve(a,c);
  await expect(c.getByText(fromB)).toHaveCount(0);
  await expect(c.getByText("Signed before pairing")).toHaveCount(0);
  const fromA="Does the 4 hour chart show the same move?";
  await send(a,fromA);
  for (const page of [b,c]) await expect(page.getByText(fromA)).toBeVisible();
  const fromC="I’ll check the last few swaps in Trades.";
  await send(c,fromC);
  await expect(a.getByText(fromC)).toBeVisible();
  await expect(b.getByText(fromC)).toHaveCount(0);
  await expect(a.locator("#peer-status")).toHaveText("Synced · 2 peers");
  await a.mouse.move(0,0);
  if (process.env.SMOKE_SCREEN) await a.screenshot({path:process.env.SMOKE_SCREEN});
  await a.locator("#feed article").filter({hasText:fromC}).locator(".byline button").click();
  await expect(a.locator("#message-verification")).toHaveAttribute("data-state","verified");
  if (process.env.PROOF_SCREEN) await a.screenshot({path:process.env.PROOF_SCREEN});
  await a.locator("#done").click();
  await a.locator("#peer-button").click();
  await expect(a.locator("#peer-roster li")).toHaveCount(2);
  if (process.env.PEERS_SCREEN) await a.screenshot({path:process.env.PEERS_SCREEN});
  await a.locator("#peer-roster li button").last().click();
  await expect(a.locator("#peer-status")).toHaveText("Synced · 1 peer");
  await a.locator("#peer-done").click();
  await send(a,"Still connected?");
  await expect(b.getByText("Still connected?")).toBeVisible();
  await expect(c.getByText("Still connected?")).toHaveCount(0);
  console.log("Three packaged profiles verified consent, direct sync, signed deletion, message proof, no forwarding and individual disconnect.");
} finally {
  await Promise.allSettled(instances.map(app=>app.close()));
  await rm(dir,{recursive:true,force:true,maxRetries:5});
}
