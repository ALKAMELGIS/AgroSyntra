import { expect, test } from "@playwright/test";
import { login } from "./helpers";

type M = { getStyle: () => { sources: Record<string, { tiles?: string[] }> } };
const farmTiles = (page: import("@playwright/test").Page) => page.evaluate(() => {
  const s = (window as unknown as { __agsMap?: M }).__agsMap?.getStyle().sources ?? {};
  return Object.entries(s).filter(([k]) => k.startsWith("farm-overlay-")).map(([, v]) => v.tiles?.[0] ?? "");
});

// A tap on a colour of the farm legend shows only that class on the fields (the tiles go through the class filter);
// a second tap shows them all again.
test("a colour in the legend filters the fields to that class", async ({ page }) => {
  await login(page);
  await page.evaluate(() => { localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false, detail: 5 })); localStorage.setItem("ags.ws.listOpen.v2", "false"); });
  await page.reload();
  const band = page.locator(".ix-legend .ix-scale-band").first();
  await expect(band).toBeVisible({ timeout: 20000 });
  await expect.poll(() => farmTiles(page), { timeout: 20000 }).toContainEqual(expect.stringContaining("farm-tiles"));
  await band.click();
  await expect(band).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await farmTiles(page)).some((t) => t.startsWith("agsclass://")), { timeout: 10000 }).toBe(true);
  await band.click();
  await expect.poll(async () => (await farmTiles(page)).every((t) => !t.startsWith("agsclass://")), { timeout: 10000 }).toBe(true);
});
