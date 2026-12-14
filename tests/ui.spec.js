import {choose,login,phrase,send,chatFile,sqliteFile,putStored} from "./room-helpers.js";
import {readFile} from "node:fs/promises";
import {generateKeyPairSync,sign} from "node:crypto";
import bs58 from "bs58";
import { expect, test } from "@playwright/test";

const apiOrigin = "http://127.0.0.1:8300";
const viewportWidths = [320, 390, 521, 641, 1050, 1440];

// Layout and chat tests run independently of third-party market services.
async function blockMarketTraffic(context) {
  await context.route("https://api.geckoterminal.com/**",route=>route.abort());
  await context.route("https://solana-rpc.publicnode.com/**",route=>route.abort());
  await context.routeWebSocket(/^wss:\/\/(api\.mainnet-beta\.solana\.com|solana-rpc\.publicnode\.com)\//,()=>{});
}
test.beforeEach(async({context})=>blockMarketTraffic(context));

async function openDesk(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.route("**/config.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `export const API_ORIGIN = "${apiOrigin}";`,
  }));
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeEnabled();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function expectNoPageOverflow(page) {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const parts = document.querySelectorAll(
      ".site-header, .workspace, .window-bar, .messages, .embed, .market-card, .split-row, .ui-panel, .ui-options, #dialog-content, .command-results, .ui-select, .ui-file, article .action-row"
    );
    return [root, document.body, ...parts]
      .filter(el => el.scrollWidth > el.clientWidth)
      .map(el => [el.id || el.className || el.tagName, el.scrollWidth - el.clientWidth]);
  });
  expect(overflow, "horizontal overflow by section in pixels").toEqual([]);
}

// A row can fit perfectly while a label paints over its padding or onto the next control.
async function expectCaptionsToFit(page) {
  const problems = await page.locator(".button, .server-action, .chip, .channel, .window-mode, .text-link")
    .evaluateAll(controls => controls.flatMap(control => {
      if (!control.getClientRects().length) return [];
      const style = getComputedStyle(control);
      const box = control.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(control);
      const text = range.getBoundingClientRect();
      const fits = text.left >= box.left + parseFloat(style.paddingLeft) - 1
        && text.right <= box.right - parseFloat(style.paddingRight) + 1
        && text.top >= box.top - 1 && text.bottom <= box.bottom + 1
        && text.height <= parseFloat(style.fontSize) * 1.8;
      return fits ? [] : [control.innerText || control.id];
    }));
  expect(problems, "captions must fit on one line within the control padding").toEqual([]);
}

async function expectPrimaryTouchTarget(control, name) {
  await expect(control, name).toBeVisible();
  const height = await control.evaluate(element => element.getBoundingClientRect().height);
  expect(height, name + " touch target height in pixels").toBeGreaterThanOrEqual(44);
}

async function expectActionRow(row, name, count, minimumHeight = 0) {
  await expect(row, name).toBeVisible();
  const controls = row.locator(":scope > :is(button, a):visible");
  await expect(controls, name + " visible controls").toHaveCount(count);
  const { bounds, buttons, overflow } = await row.evaluate(async element => {
    // Fractional translateY during the panel entrance can report 43.99997px for a 44px button.
    const animations = element.closest(".ui-panel")?.getAnimations() ?? [];
    await Promise.all(animations.filter(a => a.animationName === "ui-reveal").map(a => a.finished));
    const bounds = element.getBoundingClientRect();
    const buttons = Array.from(element.children)
      .filter(control => control.matches("button, a") && control.getClientRects().length)
      .map(control => {
        const { left, right, top, height } = control.getBoundingClientRect();
        return { left, right, top, height };
      });
    return {
      bounds: { left: bounds.left, right: bounds.right },
      buttons,
      overflow: element.scrollWidth - element.clientWidth,
    };
  });

  const tops = buttons.map(button => button.top);
  expect(Math.max(...tops) - Math.min(...tops), name + " alignment in pixels").toBeLessThanOrEqual(1);
  expect(overflow, name + " horizontal overflow in pixels").toBe(0);
  for (const button of buttons) {
    expect(button.left, name + " control left edge").toBeGreaterThanOrEqual(bounds.left);
    expect(button.right, name + " control right edge").toBeLessThanOrEqual(bounds.right);
    if (minimumHeight) {
      expect(button.height, name + " touch target height in pixels").toBeGreaterThanOrEqual(minimumHeight);
    }
  }
}

for (const width of viewportWidths) {
  test(`headings and action rows fit at ${width}px`, async ({ page }) => {
    await openDesk(page, width, width === 320 ? 568 : 900);
    const touchHeight = width <= 640 ? 44 : 0;

    await expect(page.locator(".hero-copy > :first-child")).toHaveJSProperty("tagName", "H1");
    await expectNoPageOverflow(page);
    await expectActionRow(page.locator(".hero-actions"), "hero actions", 2, 44);
    await expectActionRow(page.locator(".server-actions"), "public server actions", 2, touchHeight);
    await expectCaptionsToFit(page);
    await expect(page.locator("#messages + #message-form")).toBeVisible();

    const embed = page.locator(".embed-actions").first();
    await expectActionRow(embed, "inline token actions", 3, touchHeight);
    if (touchHeight) {
      await expectPrimaryTouchTarget(page.locator("#command-trigger"), "search");
      await expectPrimaryTouchTarget(page.locator("#message-form .send"), "send message");
    }
    await embed.getByRole("button", { name: "Token details", exact: true }).click();
    const dialog = page.locator("#dialog");
    await expectActionRow(dialog.locator(".dialog-actions"), "token detail actions", 2, 44);
    await expect(dialog.locator(".dialog-actions")).toBeInViewport({ ratio: 1 });
    await expectCaptionsToFit(page);
    await expectNoPageOverflow(page);
    await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();

    await page.getByRole("button", { name: "Create server", exact: true }).click();
    await dialog.getByRole("textbox", { name: "server name", exact: true }).fill("W".repeat(48));
    await dialog.getByRole("button", { name: "create server", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Invite crew", exact: true })).toBeVisible();
    await expectActionRow(page.locator(".server-actions"), "private server actions", 3, touchHeight);
    await expectCaptionsToFit(page);
    await expectNoPageOverflow(page);
  });
}

test("small phone with system fonts, keyboard search and split controls", {tag:"@acceptance"}, async ({ page }) => {
  await page.route("**/roboto-latin.woff2", route => route.abort());
  await openDesk(page, 320, 568);
  await expectCaptionsToFit(page);
  await page.locator("#command-trigger").click();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[role="option"][aria-selected="true"]')).toBeInViewport({ ratio: 1 });
  await expectNoPageOverflow(page);
  await page.keyboard.press("Escape");
  await page.locator("[data-create-server]").click();
  await page.locator('input[name="name"]').fill("Night shift");
  await page.locator("[data-form=create-server] button").click();
  await expect(page.locator("[data-invite-server]")).toBeVisible();
  await page.locator(".crew-copy [data-split]").click();
  await expectCaptionsToFit(page);
  await page.locator("[data-form=split] button[type=submit]").click();
  await expect(page.locator("#split-board [data-join]")).toBeVisible();
  await expectCaptionsToFit(page);
  await expectNoPageOverflow(page);
});

const preview = new URL("../frontend/room.html", import.meta.url).href;


test("mobile navigation keeps chat drafts, the reading position and chart selection", {tag:"@acceptance"}, async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await page.goto(preview);
  const nav=page.getByRole("navigation");
  const chat=nav.getByRole("link",{name:"Chat"});
  const markets=nav.getByRole("link",{name:"Markets"});
  const draft=page.locator("#composer input");
  const feed=page.locator("#feed");
  await expect(chat).toHaveAttribute("aria-current","page");
  await expect(page.locator(".quote, #market").filter({visible:true})).toHaveCount(0);
  await draft.fill("Still writing");
  await feed.evaluate(el=>{ el.scrollTop=45; });
  await markets.click();
  await expect(markets).toHaveAttribute("aria-current","page");
  await expect(draft).toBeHidden();
  await expect(page.locator("#chart")).toBeVisible();
  await choose(page, "#range", "4 hours");
  await page.getByRole("button",{name:/BONK/}).click();
  await expect(page.locator("h1")).toHaveText("Bonk");
  await expect(page.locator("#chart")).toBeInViewport({ratio:1});
  await page.goBack();
  await expect(draft).toHaveValue("Still writing");
  await expect(chat).toHaveAttribute("aria-current","page");
  expect(await feed.evaluate(el=>el.scrollTop)).toBe(45);
  await feed.getByRole("button",{name:/PYTH/}).click();
  await expect(markets).toHaveAttribute("aria-current","page");
  await expect(page.locator("h1")).toHaveText("Pyth");
  await expect(page.locator("#range")).toHaveText("4 hours");
  await chat.click();
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue("Still writing");
});

test("room layout keeps navigation below mobile content and both panels open on desktop", {tag:"@acceptance"}, async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(preview+"#markets");
  await expect(page.locator("#chart")).toBeVisible();
  await expect(page.locator("aside")).toBeHidden();
  await expect(page.locator("header:visible, #tabs, #ranges, [role=tablist]")).toHaveCount(0);
  const nav=page.locator("nav");
  for(const [width,height] of [[390,844],[320,568],[568,320],[850,540]]) {
    await page.setViewportSize({width,height});
    await expect(page.locator("#desk-bar")).toBeHidden();
    await expectActionRow(nav,"mobile pages",2,44);
    await expect(nav).toBeInViewport({ratio:1});
    for(const name of ["Chat","Markets"]) {
      const link=nav.getByRole("link",{name});
      await link.click();
      await expect(link).toHaveAttribute("aria-current","page");
      await expect(page.locator(name==="Chat"?"#composer button":"#range")).toBeInViewport({ratio:1});
      await expectNoPageOverflow(page);
      const layout=await page.evaluate(()=>{
        const main=document.querySelector("main");
        return {
          overflow: main.scrollWidth-main.clientWidth,
          overlap:main.getBoundingClientRect().bottom>document.querySelector("nav").getBoundingClientRect().top,
        };
      });
      expect(layout).toEqual({overflow:0,overlap:false});
    }
  }
  for(const width of [851,1440]) {
    await page.setViewportSize({width,height:900});
    await expect(nav).toBeHidden();
    await expect(page.locator("#desk-bar")).toBeInViewport({ratio:1});
    await expectActionRow(page.locator("#desk-bar .desk-start"),"layout and widgets",2,44);
    await expect(page.locator('#desk-bar [data-desk="widget"]')).toBeVisible();
    await expect(page.locator('#desk-bar [data-desk="charts"]')).toHaveCount(0);
    for(const id of ["chart","market","composer","login"])await expect(page.locator("#"+id)).toBeVisible();
    await expectNoPageOverflow(page);
  }
});

test("offline signed chat verifies local history and keeps the login separate from the backup", {tag:"@acceptance"}, async ({context,page,browser})=>{
  await context.setOffline(true);
  await page.setViewportSize({width:390,height:844});
  await page.goto(preview);
  await expect(page.locator("#composer button")).toBeInViewport({ratio:1});
  await expectNoPageOverflow(page);
  expect(await page.locator(".byline button").evaluateAll(elements =>
    elements.every(el=>el.scrollWidth===el.clientWidth))).toBe(true);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  const address=await page.locator("#login").innerText();
  expect(address).toMatch(/^.{4}….{4}$/);
  await send(page,"Watching $PYTH");
  await expectActionRow(page.locator("#feed .action-row").last(), "chat token and delete", 2, 44);
  await page.locator("#login").click();
  const download=page.waitForEvent("download");
  await page.getByText("Back up",{exact:true}).click();
  const backup=await (await download).path();
  await page.close();
  const reopened=await context.newPage();
  await reopened.goto(preview);
  await login(reopened,"unlock");
  await expect(reopened.locator("#count")).toContainText("998 / 1,000");
  await expect(reopened.locator("#credits")).toHaveText("127 credits");
  const post=reopened.locator("#feed article").last();
  await expect(post.locator(".byline button")).toHaveText(address);
  await post.getByRole("button",{name:/PYTH/}).click();
  await expect(reopened.locator("h1")).toHaveText("Pyth");
  await post.getByText("Delete").click();
  await expect(reopened.locator("#count")).toContainText("997 / 1,000");
  await expect(reopened.locator("#credits")).toHaveText("127 credits");
  for(const text of ["One","Two","Three"])await send(reopened,text);
  await reopened.reload();
  await login(reopened,"unlock");
  await expect(reopened.locator("#count")).toContainText("0 / 1,000");
  await expect(reopened.locator("#feed .remove")).toHaveCount(0);
  await expect(reopened.locator("#credits")).toHaveText("124 credits");
  const other=await browser.newPage({offline:true});
  try {
    await other.goto(preview);
    await login(other,"import",backup);
    await expect(other.locator("#login")).toHaveText(address);
    await expect(other.locator("#count")).toContainText("997 / 1,000");
    await expect(other.getByText("Watching $PYTH")).toHaveCount(0);
    await expect(other.getByText("Three",{exact:true})).toHaveCount(0);
  } finally {await other.close();}
});

test("modified posts, copied signatures and stale history are blocked before display", {tag:"@acceptance"}, async({page})=>{
  await page.goto("/room.html");
  await login(page);
  await send(page,"first message");
  await send(page,"second message");
  const key=await chatFile(page);
  const db=await sqliteFile(page,key);
  const original=db.export();
  db.close();
  for(const sql of [
    "UPDATE events SET body='forged post' WHERE seq=1",
    "UPDATE events SET signature=(SELECT signature FROM events WHERE seq=1) WHERE seq=2",
    "DELETE FROM events WHERE seq=2"
  ]) {
    await putStored(page,key,original);
    const changed=await sqliteFile(page,key);
    changed.run(sql);
    await putStored(page,key,changed.export());
    changed.close();
    await page.reload();
    await login(page,"unlock");
    await expect(page.locator("#error")).toHaveText(/Cannot verify/);
    await expect(page.locator("#login")).toHaveText("Sign in");
    await expect(page.getByText("forged post")).toHaveCount(0);
  }
});

test("Solana Wallet Standard login rejects stale signatures and signs out on account changes", {tag:"@acceptance"}, async({page})=>{
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const raw=publicKey.export({type:"spki",format:"der"}).subarray(-32);
  const address=bs58.encode(raw);
  const requests=[];
  let firstProof;
  await page.exposeFunction("testSignature",message=>{
    requests.push(Buffer.from(message).toString());
    const proof=Array.from(sign(null,Buffer.from(message),privateKey));
    firstProof??=proof;
    return requests.length===2?firstProof:proof;
  });
  await page.addInitScript(({address,bytes})=>{
    const account={address,publicKey:Uint8Array.from(bytes),chains:["solana:mainnet"],features:["solana:signMessage"]};
    const features={
      "standard:connect":{connect:async()=>({accounts:[account]})},
      "standard:events":{on:(_,listener)=>{window.accountChanged=listener;return ()=>{};}},
      "solana:signMessage":{signMessage:async({message})=>[{
        signature:Uint8Array.from(await window.testSignature(Array.from(message))),signedMessage:message
      }]}
    };
    window.addEventListener("wallet-standard:app-ready",event=>{
      event.detail.register({name:"Test wallet",features,accounts:[account]});
    });
  },{address,bytes:Array.from(raw)});
  await page.goto("/room.html");
  const signIn=async()=>{
    await page.locator("#login").click();
    await choose(page,"#method","Connect Test wallet");
    await page.locator("#submit-login").click();
  };
  await signIn();
  await expect(page.locator("#modal")).toBeHidden();
  await page.locator("#login").click();
  await expect(page.locator(".address")).toHaveText(address);
  await page.getByText("Sign out",{exact:true}).click();
  await signIn();
  await expect(page.locator("#error")).toContainText("invalid");
  expect(requests[0]).not.toEqual(requests[1]);
  expect(requests[0]).toContain(new URL(page.url()).origin);
  await page.locator("#submit-login").click();
  await send(page,"Signed by a wallet");
  await expect(page.locator(".byline button").last()).toHaveAttribute("data-tip",address);
  await page.locator("#history").click();
  await expect(page.locator("#info")).toContainText("same wallet");
  await page.getByRole("button",{name:"Export history"}).click();
  await expect(page.locator("#history-format-field")).toBeHidden();
  await page.locator("#done").click();
  await page.evaluate(()=>window.accountChanged({accounts:[]}));
  await expect(page.locator("#login")).toHaveText("Sign in");
  await expect(page.getByText("Signed by a wallet")).toHaveCount(0);
});

test("the exported key rejects a different passphrase and never includes the chat", async ({page,browser})=>{
  await page.goto("/room.html");
  await login(page);
  await send(page,"Test message excluded from the key file");
  await page.locator("#login").click();
  const result=page.waitForEvent("download");
  await page.getByText("Back up",{exact:true}).click();
  const path=await (await result).path();
  const file=await readFile(path,"utf8");
  expect(JSON.parse(file)).toMatchObject({format:"afterbell-chat-key-v1"});
  expect(file).not.toContain(phrase);
  expect(file).not.toContain("Test message");
  const other=await browser.newPage();
  try {
    await blockMarketTraffic(other.context());
    await other.goto(page.url());
    await other.locator("#login").click();
    await choose(other,"#method","Import a key backup");
    await other.locator("#key-file").setInputFiles(path);
    await other.locator("#password").fill("Wrong passphrase on import");
    await other.locator("#submit-login").click();
    await expect(other.locator("#error")).toHaveText(/Check the key file/);
    await expect(other.locator("#login")).toHaveText("Sign in");
  } finally {await other.close();}
});

test("custom desk menus switch servers and tokens, with inline errors and numeric controls",async({page})=>{
  await openDesk(page,320,568);
  const original=await page.locator("#server-select").innerText();
  await page.locator("[data-create-server]").click();
  await page.locator("[data-form=create-server] [type=submit]").click();
  await expect(page.locator("#dialog .form-feedback")).toContainText("required");
  await page.locator('input[name="name"]').fill("Night desk");
  await page.locator("[data-form=create-server] [type=submit]").click();
  await expect(page.locator("#dialog")).toBeHidden();
  await expect(page.locator("#server-select")).toHaveText("Night desk");
  await choose(page,"#server-select",original);
  await expect(page.locator("#server-name")).toHaveText(original);
  await choose(page,"#server-select","Night desk");
  await expect(page.locator("#server-name")).toHaveText("Night desk");
  await page.locator(".crew-copy [data-split]").click();
  await choose(page,"#split-token",/BONK/);
  await expect(page.locator("#split-token .ui-ticker")).toHaveAttribute("src","./tickers/bonk.jpg");
  await page.getByRole("button",{name:"Increase Seats"}).click();
  const seats=page.getByLabel("Seats",{exact:true});
  await expect(seats).toHaveValue("5");
  await seats.fill("18");
  await page.locator("[data-form=split] [type=submit]").click();
  await expect(page.locator("#dialog .form-feedback")).toContainText("between 2 and 12");
  await seats.fill("5");
  await page.locator("[data-form=split] [type=submit]").click();
  await expect(page.locator("#split-board")).toContainText("BONK");
  await expect(page.locator("#split-board .ui-meter").first()).toHaveAttribute("aria-valuemax","5");
  await expect(page.locator("select,dialog,progress,[title],form:not([novalidate])")).toHaveCount(0);
  await expectNoPageOverflow(page);
});

test("custom pickers keep focus, close independently and are usable without a mouse", {tag:"@acceptance"}, async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await page.goto(preview);
  await page.locator("#login").click();
  const method=page.locator("#method");
  await expect(method).toBeVisible();
  await method.press("Enter");
  await expect(page.getByRole("listbox")).toBeInViewport({ratio:1});
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.locator("#modal")).toBeVisible();
  await expect(method).toHaveText("Create a chat key");
  await expect(method).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(method).toHaveText("Import a key backup");
  await expect(page.locator("#choose-key")).toBeVisible();
  const longName="file".repeat(40)+".json";
  await page.locator("#key-file").setInputFiles({name:longName,mimeType:"application/json",buffer:Buffer.from("{}")});
  await expect(page.locator("#choose-key")).toContainText(longName);
  await expectNoPageOverflow(page);
  await page.locator("#submit-login").click();
  await expect(page.locator("#error")).toContainText("required");
  await expect(page.locator("#password")).toBeFocused();
  await page.locator("#password").fill("short");
  await page.locator("#submit-login").click();
  await expect(page.locator("#error")).toContainText("12 characters");
  await page.keyboard.press("Escape");
  await expect(page.locator("#login")).toBeFocused();
  await page.locator("nav a").last().click();
  await page.locator("#range").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.locator("#range")).toHaveText("1 week");
  await page.locator("#range").click();
  await page.mouse.click(3,3);
  await expect(page.locator(".ui-options")).toHaveCount(0);
  await expect(page.locator("select,dialog,[title],form:not([novalidate])")).toHaveCount(0);
  for(const img of await page.locator(".ui-ticker").all()) {
    expect(await img.evaluate(el=>el.complete && el.naturalWidth>0 && el.src.startsWith("data:image/"))).toBe(true);
  }
});

test("custom replacement confirmation can be dismissed without changing the saved key",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(preview);
  await login(page);
  await expect(page.locator("#modal")).toBeHidden();
  const address=await page.locator("#login").innerText();
  await page.locator("#login").click();
  await page.getByText("Sign out",{exact:true}).click();
  await login(page);
  const confirm=page.getByRole("alertdialog");
  await expectActionRow(confirm.locator(".action-row"),"replace or cancel",2,44);
  const accept=confirm.getByRole("button",{name:"Replace key"});
  await expect(accept).toBeVisible();
  await expect(confirm.getByRole("button",{name:"Cancel"})).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(accept).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(page.locator("#password")).toHaveValue(phrase);
  await page.locator("#submit-login").click();
  await confirm.getByText("Cancel").click();
  await page.keyboard.press("Escape");
  await login(page,"unlock");
  await expect(page.locator("#login")).toHaveText(address);
});

async function dragSplitter(page, selector, dx, dy) {
  const b=await page.locator(selector).boundingBox();
  const x=b.x+b.width/2, y=b.y+b.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+dx,y+dy,{steps:6});
  await page.mouse.up();
}

async function roomSizes(page) {
  return page.evaluate(()=>{
    const dim=(id)=>document.getElementById(id).getBoundingClientRect();
    return [dim("room").width,dim("quote").width,dim("quote").height,dim("market").height];
  });
}

test("desktop panels resize by mouse and keyboard, persist, and reset without clearing the draft", {tag:"@acceptance"}, async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.goto(preview);
  const draft=page.locator("#composer input");
  await draft.fill("Unsent");
  const [chat,width,chart,list]=await roomSizes(page);
  await dragSplitter(page,"#chat-split",-96,0);
  await dragSplitter(page,"#list-split",0,-68);
  const resized=[chat+96,width-96,chart-68,list+68];
  expect(await roomSizes(page)).toEqual(resized);
  await expect(draft).toHaveValue("Unsent");
  await expect(page.locator("#layout-dialog")).toBeHidden();
  await page.reload();
  expect(await roomSizes(page)).toEqual(resized);
  await page.locator("#chat-split").press("ArrowRight");
  expect((await roomSizes(page))[0]).toEqual(chat+88);
  await page.locator("#list-split").press("End");
  await expect(page.locator("#rows button").first()).toBeInViewport({ratio:1});
  await page.locator("#rows button").last().click();
  await expect(page.locator("h1")).toHaveText("Pyth");
  await page.locator("#chat-split").press("Enter");
  await expect(page.getByRole("slider",{name:"Chat width"})).toHaveValue(String(chat+88));
  await page.locator("#layout-reset").click();
  await page.locator("#layout-dialog").getByRole("button",{name:"Done",exact:true}).click();
  expect(await roomSizes(page)).toEqual([chat,width,chart,list]);
  await page.reload();
  expect(await roomSizes(page)).toEqual([chat,width,chart,list]);
  await expect(page.locator("footer, .vote, #room #archive")).toHaveCount(0);
  await expect(page.locator("#count")).toBeHidden();
});

test("touch resizing and text settings are independent for portrait, landscape and desktop",async({browser})=>{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  try {
    await blockMarketTraffic(page.context());
    await page.goto(preview+"#markets");
    const bar=page.locator("#list-split");
    const original=await roomSizes(page);
    const b=await bar.boundingBox();
    const cdp=await page.context().newCDPSession(page);
    const finger={x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)};
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[finger]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...finger,y:finger.y-60}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await expect.poll(async()=>(await roomSizes(page))[2]).toBe(original[2]-60);
    await page.locator("nav a").first().tap();
    await page.locator("#room .layout-button").tap();
    await expect(page.getByRole("slider",{name:"Chat width"})).toBeHidden();
    await page.getByRole("slider",{name:"Message text size"}).press("End");
    await page.locator("#layout-dialog").getByRole("button",{name:"Done",exact:true}).tap();
    await expect(page.locator("article p").first()).toHaveCSS("font-size","20px");
    await page.reload();
    await expect(page.locator("article p").first()).toHaveCSS("font-size","20px");
    await page.locator("nav a").last().tap();
    await expect(bar).toBeVisible();
    await page.setViewportSize({width:568,height:320});
    await expect(bar).toHaveAttribute("aria-orientation","vertical");
    const side=(await roomSizes(page))[1];
    await bar.press("ArrowRight");
    expect((await roomSizes(page))[1]).toBe(side+8);
    await expectNoPageOverflow(page);
    await page.setViewportSize({width:1120,height:900});
    await expect(page.locator("article p").first()).toHaveCSS("font-size","14px");
    await page.setViewportSize({width:390,height:844});
    await expect(bar).toHaveAttribute("aria-orientation","horizontal");
    // Desktop and portrait both use a horizontal splitter. Wait for the resized panel itself.
    await expect.poll(async()=>(await roomSizes(page))[2]).toBe(original[2]-60);
    await bar.tap();
    await page.locator("#layout-reset").tap();
    await page.locator("#layout-dialog").getByRole("button",{name:"Done",exact:true}).tap();
    expect(await roomSizes(page)).toEqual(original);
  } finally {await page.close();}
});

test("room remains usable at size limits, with blocked storage and without reaction controls",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,"localStorage",{get(){throw Error("blocked");}}));
  await page.setViewportSize({width:320,height:568});
  await page.goto(preview+"#markets");
  await page.locator("#list-split").press("Home");
  await expect(page.locator("#range")).toBeInViewport({ratio:1});
  await page.locator("#market .layout-button").click();
  await expect(page.locator("#layout-status")).toBeVisible();
  await expectActionRow(page.locator("#desk-options"),"desk presets",3,44);
  await expectActionRow(page.locator("#layout-dialog .action-row:has(#layout-reset)"),"layout actions",2,44);
  await page.locator("#archive").click();
  await expect(page.locator("#info")).toContainText("997 pending");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator("nav a").first().click();
  await expect(page.locator("#composer button")).toBeInViewport({ratio:1});
  await expect(page.locator("#room")).not.toContainText("backup preview");
  await expect(page.getByRole("button",{name:/^(Up|Down)$/})).toHaveCount(0);
  await expect(page.locator("#feed .ui-ticker").last()).toBeVisible();
  for (const width of [851,1440]) {
    await page.setViewportSize({width,height:720});
    for (const key of ["Home","End"]) {
      await page.locator("#chat-split").press(key);
      await page.locator("#list-split").press(key);
      await expectNoPageOverflow(page);
      const issues=await page.locator("main, #market, #rows, .quote, aside, .stats, .bar, .market-row")
        .evaluateAll(els=>els.filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.className||el.id));
      expect(issues).toEqual([]);
    }
  }
});

test("message tools insert at the selection, respect the limit and leave sending to the user", {tag:"@acceptance"}, async({page})=>{
  await page.goto(preview);
  const draft=page.locator("#composer input");
  const emoji=page.locator("#insert-emoji");
  const ticker=page.locator("#insert-ticker");
  for(const [width,height] of [[1440,900],[390,844],[320,568],[568,320]]){
    await page.setViewportSize({width,height});
    const row=page.locator(".room-tools");
    await expectActionRow(row,"message tools",5,44);
    const tools=await row.boundingBox(), compose=await page.locator("#composer").boundingBox();
    expect(tools.y+tools.height).toBeLessThanOrEqual(compose.y);
    expect(compose.width).toBeCloseTo(tools.width);
    await expect(page.locator("#composer button")).toBeInViewport({ratio:1});
    await draft.fill("WatchJUPtoday");
    await draft.evaluate(field=>field.setSelectionRange(5,8));
    await ticker.click();
    await expect(page.locator("#ticker-panel")).toBeInViewport({ratio:1});
    await expect(page.locator("#ticker-panel button").last()).toBeInViewport({ratio:1});
    await page.locator("#ticker-panel").getByRole("button",{name:/PYTH/}).click();
    await expect(draft).toHaveValue("Watch $PYTH today");
    await expect(draft).toBeFocused();
    await emoji.click();
    await expect(page.locator("#emoji-panel")).toBeInViewport({ratio:1});
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(draft).toHaveValue("Watch $PYTH 😂today");
    await expect(draft).toBeFocused();
    await expectNoPageOverflow(page);
  }
  await emoji.click();
  await ticker.click();
  await expect(page.locator("#emoji-panel")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(ticker).toBeFocused();
  await expect(page.locator("#ticker-panel")).toBeHidden();
  await draft.fill("Watching $");
  await ticker.click();
  await page.locator("#ticker-panel").getByRole("button",{name:/JUP/}).click();
  await expect(draft).toHaveValue("Watching $JUP");
  await draft.fill("X".repeat(499));
  await emoji.click();
  await page.locator("#emoji-panel button").first().click();
  await expect(draft).toHaveValue("X".repeat(499));
  await expect(page.locator("#notice")).toContainText("Shorten");
  await draft.fill("Hi");
  await expect(page.locator("#notice")).toBeHidden();
  await expect(page.locator("#modal")).toBeHidden();
  await expect(page.locator("#count")).toContainText("997 / 1,000");
});

test("Lightweight Charts renders on the desk and releases chart surfaces after navigation", async ({page})=>{
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await openDesk(page,1440,900);
  await expect(page.getByRole("link",{name:"Charts by TradingView"})).toHaveAttribute("href","https://www.tradingview.com/");
  const messageChart=page.locator("#messages .spark").last();
  await messageChart.scrollIntoViewIfNeeded();
  await expect(messageChart.locator(".tv-lightweight-charts")).toHaveCount(1);
  const oldChart=await messageChart.elementHandle();
  await page.locator('[data-channel="desk"]').click();
  expect(await oldChart.evaluate(el=>el.querySelectorAll("canvas").length)).toBe(0);
  await page.locator('[data-channel="calls"]').click();
  await page.locator("#market-list").scrollIntoViewIfNeeded();
  await expect(page.locator("#market-list .tv-lightweight-charts")).toHaveCount(3);
  for (const width of [1440,320]) {
    await page.setViewportSize({width,height:width===320?568:900});
    await page.locator("#market-list .chip").nth(1).click();
    const plot=page.locator("#dialog .spark");
    const detail=page.locator("#dialog .chart-value");
    await expect(plot.locator(".tv-lightweight-charts canvas").first()).toBeVisible();
    await plot.press("Home");
    await expect(detail).toHaveText(/sample 1 of 12$/);
    await plot.press("ArrowRight");
    await expect(detail).toHaveText(/sample 2 of 12$/);
    await plot.press("End");
    await expect(detail).toHaveText("$0.00002381 · sample 12 of 12");
    await plot.hover({position:{x:5,y:18}});
    await expect(detail).toHaveText(/sample 1 of 12$/);
    await expectNoPageOverflow(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("#dialog canvas")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("an invited user joins, replies and sees only messages for the selected server and channel", {tag:"@acceptance"}, async({page,browser,baseURL})=>{
  await openDesk(page,1440,900);
  const guest=await browser.newPage({baseURL});
  try {
    await openDesk(guest,390,844);
    await page.locator("[data-create-server]").click();
    await page.locator('[data-form="create-server"] input').fill("Opening bell");
    await page.locator('[data-form="create-server"] button').click();
    await expect(page.locator("#server-name")).toHaveText("Opening bell");
    const first="오늘의 첫 메시지 🟢";
    await page.locator("#message-input").fill(first);
    await page.locator(".send").click();
    await expect(page.locator("#messages .message-text")).toHaveText([first]);
    await page.locator("[data-invite-server]").click();
    const invite=await page.locator("#server-invite-link").inputValue();
    await page.keyboard.press("Escape");

    await guest.goto(invite);
    const join=guest.locator('[data-form="join-server"]');
    await expect(join.locator("input")).toHaveValue(new URL(invite).searchParams.get("invite"));
    await expect(guest.locator("#server-name")).toHaveText("decapm");
    await expect(guest.locator("#messages")).not.toContainText(first);
    await join.locator("button").click();
    await expect(guest.locator("#server-name")).toHaveText("Opening bell");
    await expect(guest).not.toHaveURL(/invite=/);
    await expect(guest.locator("#messages .message-text")).toHaveText([first]);
    const reply="Watching the close.";
    await guest.locator("#message-input").fill(reply);
    await guest.locator("#message-input").press("Enter");
    await expect(guest.locator("#messages .message-text")).toHaveText([first,reply]);
    await guest.locator('[data-channel="desk"]').click();
    await expect(guest.locator("#channel-title")).toHaveText("# desk");
    await expect(guest.locator("#messages .message-text")).toHaveCount(0);
    await guest.reload();
    await expect(guest.locator("#server-name")).toHaveText("Opening bell");
    await expect(guest.locator("#messages .message-text")).toHaveText([first,reply]);
    await choose(guest,"#server-select","decapm");
    await expect(guest.locator("#server-name")).toHaveText("decapm");
    await expect(guest.locator("#messages")).not.toContainText(reply);
    await page.reload();
    await expect(page.locator("#messages .message-text")).toHaveText([first,reply]);
  } finally {await guest.close();}
});

test("a rejected desk message keeps its draft and a manual retry persists exactly once", {tag:"@acceptance"}, async({page})=>{
  await openDesk(page,390,844);
  await page.locator("[data-create-server]").click();
  await page.locator('[data-form="create-server"] input').fill("Retry desk");
  await page.locator('[data-form="create-server"] button').click();
  await expect(page.locator("#server-name")).toHaveText("Retry desk");
  const text="Retry after interruption";
  const input=page.locator("#message-input");
  await page.route(apiOrigin+"/api/messages",route=>route.fulfill({
    status:503,json:{error:"Temporarily unavailable"}
  }),{times:1});
  await input.fill(text);
  await page.locator(".send").click();
  await expect(page.locator("#message-feedback")).toHaveText("Temporarily unavailable");
  await expect(input).toHaveValue(text);
  await expect(page.locator("#messages .message-text")).toHaveCount(0);
  await page.locator(".send").click();
  await expect(input).toHaveValue("");
  await expect(page.locator("#message-feedback")).toBeHidden();
  await expect(page.locator("#messages .message-text")).toHaveText([text]);
  await page.reload();
  await expect(page.locator("#messages .message-text")).toHaveText([text]);
});
