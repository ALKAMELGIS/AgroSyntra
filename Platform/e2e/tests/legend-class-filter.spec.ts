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
  await page.evaluate(() => { localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false, detail: 5 })); localStorage.setItem("ags.ws.listOpen.v2", "false"); localStorage.setItem("ags.ws.legend.v1", "true"); });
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

// The legend is an icon in the index's colours until asked for (phones too); a click opens it above the icon, a second closes it.
test("the farm legend opens from its icon and closes again", async ({ page }) => {
  await login(page);
  await page.evaluate(() => { localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false, detail: 5 })); localStorage.removeItem("ags.ws.legend.v1"); });
  await page.reload();
  const hide = page.getByRole("button", { name: "Hide field list" }); // phones open on the field list
  if (test.info().project.name === "phone") await hide.click({ timeout: 15000 }).catch(() => {});
  const btn = page.locator(".wx-legend-btn");
  await expect(btn).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".ix-legend")).toBeHidden();
  await btn.click();
  await expect(page.locator(".ix-legend")).toBeVisible();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await btn.click();
  await expect(page.locator(".ix-legend")).toBeHidden();
});
