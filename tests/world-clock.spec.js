import {test,expect} from "@playwright/test";

const desktop=new URL("../desktop/room.html",import.meta.url).href;
const web=new URL("../frontend/room.html#markets",import.meta.url).href;
const id="widget:example.world-clock";
const library=page=>page.evaluate(()=>JSON.parse(localStorage.getItem("afterbell-widgets-v1")));
const add=card=>card.getByRole("button",{name:"Add clock",exact:true});
const search=page=>page.getByRole("searchbox",{name:"Search city or time zone"});

test("the built-in World clock adds a city locally, updates copies and survives restart",async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.context().setOffline(true);
  await page.clock.setFixedTime(new Date("2026-01-01T00:05:09Z"));
  await page.addInitScript(id=>{
    const key="afterbell-areas-v1";
    if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({desktop:{tree:{axis:"x",a:id,b:id+"~2"}}}));
  },id);
  await page.goto(desktop);
  const cards=page.locator("main>.widget-card");
  await expect(cards).toHaveCount(2);
  await add(cards.first()).click();
  await search(page).fill("Seoul");
  await expect(page.locator("#widget-zones button")).toBeDisabled();
  await search(page).fill("no such city");
  await expect(page.locator("#widget-zones")).toHaveText("No matching time zones");
  await page.keyboard.press("Escape");
  expect(await library(page)).toBeNull();
  await add(cards.last()).click();
  await search(page).fill("Asia/Tokyo");
  await search(page).press("Enter");
  for(const card of [cards.first(),cards.last()]) {
    await expect(card.locator(".widget-clock b")).toHaveText(["Seoul","London","New York","Tokyo"]);
    await expect(card.locator(".widget-time").last()).toHaveText("09:05:09");
  }
  const data=await library(page);
  expect(data.items).toHaveLength(1);
  expect(data.items[0].previous.blocks).toHaveLength(3);
  await page.reload();
  await expect(cards.first().locator(".widget-clock b").last()).toHaveText("Tokyo");
  await add(cards.first()).click();
  await search(page).fill("Tokyo");
  await expect(page.locator("#widget-zones button")).toBeDisabled();
  await search(page).fill("Los Angeles");
  await page.locator("#widget-zones button").click();
  await expect(cards.last().locator(".widget-time").last()).toHaveText("16:05:09");
  await add(cards.first()).click();
  await search(page).fill("UTC");
  await page.locator("#widget-zones button").click();
  await expect(cards.first().locator(".widget-clock")).toHaveCount(6);
  await expect(cards.first().locator(".widget-config")).toBeFocused();
  await expect(add(cards.first())).toHaveCount(0);
  await cards.first().locator(".widget-config").click();
  await page.locator("#widget-revert").click();
  await page.locator("#widget-save").click();
  await expect(cards.first().locator(".widget-clock")).toHaveCount(5);
  await expect(add(cards.first())).toBeVisible();
});

test("a locally installed starter adds clocks on a small screen without changing widget placement",async({page})=>{
  await page.context().setOffline(true);
  await page.setViewportSize({width:320,height:568});
  await page.goto(web);
  await page.locator("#widget-switch").click();
  await page.locator("[data-starter=clocks]").click();
  await page.locator("#widget-save").click();
  const card=page.locator("#widget-grid .widget-card");
  await add(card).click();
  for(const width of [320,390]) {
    await page.setViewportSize({width,height:600});
    await search(page).fill("America");
    const problems=await page.locator("#widget-dialog,#widget-clocks,#widget-zones,#widget-zones button")
      .evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth || el.matches("button") && el.offsetHeight<44).map(el=>el.tagName));
    expect(problems).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  }
  await search(page).fill("Singapore");
  await page.locator("#widget-zones button").click();
  await expect(card.locator(".widget-clock b").last()).toHaveText("Singapore");
  await expect(card.locator(".widget-clock b").last()).toBeInViewport();
  await expect(card).toHaveCount(1);
  await page.reload();
  await expect(card.locator(".widget-clock")).toHaveCount(4);
  await expect(card.locator(".widget-config")).toBeVisible();
});
