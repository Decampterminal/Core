import {test,expect} from "@playwright/test";
import {choose} from "./room-helpers.js";
import {readFile} from "node:fs/promises";

const room=new URL("../frontend/room.html",import.meta.url).href+"#markets";
const tour=new URL("../landing/preview.html",import.meta.url).href;
const site="http://127.0.0.1:5274/";
async function offline(page) {
  await page.context().setOffline(true);
  await page.goto(room);
  await expect(page.locator("#pair")).toHaveText("JUP / USDC");
}
async function trigger(page,section,button) {
  await page.locator(section).hover();
  await expect(page.locator(button)).toHaveCSS("opacity","1");
  await page.locator(button).click();
  await expect(page.getByRole("dialog",{name:"RPC settings"})).toBeVisible();
  await expect(page.locator("#rpc-provider")).toBeEnabled();
}

test("hover and keyboard expose RPC settings without shifting chart, list or trades",async({page})=>{
  await offline(page);
  for(const [region,control] of [["#quote","#chart-settings"],["#market","#market-settings"]]) {
    const button=page.locator(control);
    await page.mouse.move(0,0);
    await expect(button).toHaveCSS("opacity","0");
    const before=await button.boundingBox();
    await page.locator(region).hover();
    await expect(button).toHaveCSS("opacity","1");
    expect(await button.boundingBox()).toEqual(before);
    expect(before.width).toBeGreaterThanOrEqual(44);
    expect(before.height).toBeGreaterThanOrEqual(44);
    await page.mouse.move(0,0);
    await button.focus();
    await expect(button).toHaveCSS("opacity","1");
    await page.keyboard.press("Enter");
    await expect(page.locator("#rpc-dialog")).toBeVisible();
    await page.locator("#rpc-provider").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#rpc-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#rpc-dialog")).toBeHidden();
    await expect(button).toBeFocused();
    await page.locator("#pair").evaluate(()=>document.activeElement.blur());
  }
  await page.locator("#trades-toggle").click();
  await trigger(page,"#market","#market-settings");
  await page.keyboard.press("Escape");
  await expect(page.locator("#trade-panel")).toBeVisible();
});

test("public choices persist across cards and reload, cancel and reset keep existing layout",async({page})=>{
  await offline(page);
  await page.locator("#widget-switch").click();
  await page.locator("[data-starter=pulse]").click();
  await page.locator("#widget-save").click();
  const card="#widget-grid .widget-card";
  await trigger(page,card,card+" .rpc-trigger");
  await choose(page,"#rpc-provider","Solana public");
  await page.locator("#rpc-save").click();
  await expect(page.locator("#data-rpc")).toContainText("api.mainnet-beta.solana.com");
  await page.reload();
  await expect(page.locator(card)).toContainText("Market pulse");
  await trigger(page,"#quote","#chart-settings");
  await expect(page.locator("#rpc-provider")).toHaveText("Solana public");
  await choose(page,"#rpc-provider","PublicNode");
  await page.keyboard.press("Escape");
  await page.locator("#market-status").click();
  await page.locator("#data-settings").click();
  await expect(page.locator("#rpc-provider")).toHaveText("Solana public");
  await page.locator("#rpc-reset").click();
  await page.getByRole("alertdialog").getByText("Cancel").click();
  await expect(page.locator("#rpc-provider")).toHaveText("Solana public");
  await page.locator("#rpc-reset").click();
  await page.getByRole("alertdialog").getByText("Reset",{exact:true}).click();
  await expect(page.locator("#rpc-dialog")).toBeHidden();
  expect(await page.evaluate(()=>localStorage.getItem("afterbell-public-rpc"))).toBeNull();
  await expect(page.locator(card)).toContainText("Market pulse");
  await page.locator(card+" .widget-more").click();
  const download=page.waitForEvent("download");
  await page.locator("#widget-export").click();
  const data=JSON.parse(await readFile(await (await download).path(),"utf8"));
  expect(data).toEqual(JSON.parse(await readFile(new URL("../widget-starter/widget.json",import.meta.url),"utf8")));
});

test("a public connection switch reconnects once and polls the selected pool on the new endpoint",async({page})=>{
  await page.addInitScript(()=>{
    window.opened=[];
    window.WebSocket=class {
      constructor(url) {
        this.record={url,closed:false,pools:[]};
        window.opened.push(this.record);
        queueMicrotask(()=>this.onopen?.());
      }
      send(value) {
        const {id,params}=JSON.parse(value);
        this.record.pools.push(params[0].mentions[0]);
        queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({jsonrpc:"2.0",id,result:id+100})}));
      }
      close() {this.record.closed=true;}
    };
  });
  const calls=[];
  await page.route("https://**/*",async route=>{
    const req=route.request();
    if(req.method()!=="POST") return route.abort();
    const packet=req.postDataJSON();
    calls.push({host:new URL(req.url()).hostname,packet});
    await route.fulfill({json:{id:packet.id,jsonrpc:"2.0",result:[]}});
  });
  await page.goto("/room.html#markets");
  await expect.poll(()=>calls.length).toBeGreaterThan(0);
  expect(calls[0].host).toBe("solana-rpc.publicnode.com");
  await page.locator("#rows [data-token='1']").click();
  await expect(page.locator("#pair")).toHaveText("BONK / USDC");
  await trigger(page,"#quote","#chart-settings");
  await choose(page,"#rpc-provider","Solana public");
  await page.locator("#rpc-save").click();
  await expect.poll(()=>calls.at(-1)?.host).toBe("api.mainnet-beta.solana.com");
  const records=await page.evaluate(()=>window.opened);
  expect(records).toHaveLength(2);
  expect(records[0].closed).toBe(true);
  expect(records[1].closed).toBe(false);
  expect(records[1].url).toBe("wss://api.mainnet-beta.solana.com/");
  expect(new Set(records[1].pools).size).toBe(3);
  expect(calls.at(-1).packet.params[0]).toBe(records[1].pools[1]);
  await expect(page.locator("#pair")).toHaveText("BONK / USDC");
});

test("the browser room never collects private keys and ignores injected provider values",async({page})=>{
  await page.addInitScript(()=>localStorage.setItem("afterbell-public-rpc","https://untrusted.example/"));
  await offline(page);
  await trigger(page,"#quote","#chart-settings");
  await expect(page.locator("#rpc-provider")).toHaveText("Automatic");
  for(const provider of ["Helius","Custom RPC"]) {
    await choose(page,"#rpc-provider",provider);
    await expect(page.locator("#rpc-dialog input")).toHaveCount(0);
    await expect(page.locator("#rpc-save")).toBeDisabled();
    await expect(page.locator("#rpc-hint")).toContainText("desktop app");
  }
  await choose(page,"#rpc-provider","PublicNode");
  await page.locator("#rpc-save").click();
  await expect(page.locator("#data-rpc")).toHaveText("Solana RPC · solana-rpc.publicnode.com");
  expect(await page.evaluate(()=>localStorage.getItem("afterbell-public-rpc"))).toBe("public");
});

test("touch controls fit the smallest chart, list, widget and modal without title overlap",async({browser})=>{
  const page=await browser.newPage({hasTouch:true,isMobile:true});
  try {
    await offline(page);
    for(const [width,height] of [[320,568],[390,844],[568,320],[851,720],[1440,900]]) {
      await page.setViewportSize({width,height});
      if(width===568) await page.locator("#list-split").press("End");
      for(const selector of ["#chart-settings","#market-settings"]) {
        const gear=page.locator(selector);
        await expect(gear).toHaveCSS("opacity","1");
        expect((await gear.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      const problems=await page.evaluate(()=>{
        const range=document.createRange();
        range.selectNodeContents(document.querySelector("#market-heading"));
        const issues=[];
        if(range.getBoundingClientRect().right>document.querySelector(".widget-actions").getBoundingClientRect().left) issues.push("title");
        for(const n of document.querySelectorAll("body,#quote>.bar,#market,.market-heading,.widget-actions")) {
          if(n.scrollWidth>n.clientWidth) issues.push(n.id||n.className);
        }
        return issues;
      });
      expect(problems,"at "+width).toEqual([]);
      await page.locator("#chart-settings").tap();
      await expect(page.locator("#rpc-dialog")).toBeVisible();
      await page.locator("#rpc-provider").tap();
      await page.getByRole("option",{name:"PublicNode"}).tap();
      const modal=page.locator("#rpc-dialog");
      expect(await modal.evaluate(n=>n.scrollWidth-n.clientWidth)).toBe(0);
      await page.locator("#rpc-save").tap();
      await expect(modal).toBeHidden();
    }
    await page.setViewportSize({width:320,height:568});
    await page.locator("#widget-switch").tap();
    await page.locator("[data-starter=clocks]").tap();
    await page.locator("#widget-save").tap();
    await expect(page.locator("#widget-grid .rpc-trigger")).toHaveCount(0);
    await page.locator("#widget-grid .widget-config").tap();
    await expect(page.locator("#widget-dialog")).toBeVisible();
    await expect(page.locator("#rpc-dialog")).toBeHidden();
  } finally {await page.close();}
});

test("landing preview gears show provider instructions and open the searchable guide without collecting keys",async({page})=>{
  for(const url of [site,tour]) {
    await page.goto(url);
    await page.locator(".plot").hover();
    const gear=page.locator(".plot .rpc-trigger");
    await expect(gear).toHaveCSS("opacity","1");
    await gear.click();
    const dialog=page.getByRole("dialog",{name:"RPC settings"});
    await expect(dialog).toContainText("sample data");
    await choose(page,"#tour-provider","Helius");
    await expect(dialog).toContainText("Helius mainnet key");
    await expect(dialog.locator("input,textarea")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(gear).toBeFocused();
    const pulse=page.locator(".home-widgets [data-view=pulse]");
    await pulse.hover();
    await pulse.locator(".rpc-trigger").click();
    await choose(page,"#tour-provider","Custom RPC");
    await expect(dialog).toContainText("{key}");
    await dialog.getByText("Setup guide").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#rpc")).toBeInViewport();
    await page.locator("#open-search").click();
    await page.locator("#search-input").fill("RPC settings API keys");
    await expect(page.locator("#search-results [role=option]").first()).toContainText("RPC settings");
    await page.keyboard.press("Enter");
    await expect(page.locator("#rpc")).toBeInViewport();
  }
});

test("landing RPC tour works at phone widths, with aligned actions and no overflow",async({browser})=>{
  const page=await browser.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true});
  try {
    await page.goto(tour);
    await page.locator(".plot .rpc-trigger").tap();
    for(const [width,height] of [[320,568],[390,844],[1440,900]]) {
      await page.setViewportSize({width,height});
      for(const provider of ["PublicNode","Helius","Custom RPC"]) {
        await choose(page,"#tour-provider",provider);
        const issues=await page.locator("#rpc-tour").evaluate(panel=>{
          const buttons=[...panel.querySelectorAll(".action-row a")].map(n=>n.getBoundingClientRect());
          const issues=[];
          if(panel.scrollWidth>panel.clientWidth || document.documentElement.scrollWidth>innerWidth) issues.push("overflow");
          if(Math.abs(buttons[0].top-buttons[1].top)>1 || buttons.some(b=>b.height<44)) issues.push("alignment");
          return issues;
        });
        expect(issues).toEqual([]);
      }
    }
    await page.locator("#rpc-tour [data-close]").tap();
    await page.locator("#show-tour").tap();
    await page.locator("#rpc-tour .primary").tap();
    await expect(page.locator(".downloads")).toBeVisible();
  } finally {await page.close();}
});
