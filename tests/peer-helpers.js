import {expect} from "@playwright/test";

export async function invite(a,b) {
  for(const page of [a,b]) {
    await page.locator("#peer-button").click();
    if (await page.locator("#peer-add").isVisible()) await page.locator("#peer-add").click();
  }
  await a.locator("#peer-create").click();
  await expect(a.locator("#peer-status")).toHaveAttribute("data-state","invite",{timeout:16000});
  await b.locator("#peer-input").fill(await a.locator("#peer-output").inputValue());
  await b.locator("#peer-join").click();
  await expect(b.locator("#peer-status")).toHaveAttribute("data-state","reply",{timeout:16000});
  await a.locator("#peer-input").fill(await b.locator("#peer-output").inputValue());
  await a.locator("#peer-accept").click();
  for(const page of [a,b]) await expect(page.locator("#peer-share")).toBeVisible({timeout:15000});
}
export async function approve(a,b) {
  for(const page of [a,b]) await page.locator("#peer-share").click();
  for(const page of [a,b]) {
    await expect(page.locator("#peer-status")).toHaveAttribute("data-state","synced",{timeout:12000});
    await page.locator("#peer-done").click();
  }
}
