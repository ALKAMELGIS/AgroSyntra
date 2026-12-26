import { expect, test } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";

// the farm map's images button: its count, the strip of the dates the map is calculated from (farm mean, change, how
// many fields), a date drawn on the map, and the colour mode under it; closing gives the legend back
for (const lang of ["en", "ar"])
test(`farm images strip (${lang})`, async ({ page }, info) => {
  const errors = collectErrors(page);
  await login(page);
  await page.addInitScript((l) => { localStorage.setItem("ags.lang", l); localStorage.removeItem("ags.ws.dates.v1"); }, lang);
  await page.goto(`${APP}/fields`);
  // phones open on the field list: put it away to see the map
  if (info.project.name === "phone") await page.getByRole("button", { name: lang === "ar" ? "إخفاء قائمة الحقول" : "Hide field list" }).click();
  const btn = page.locator(".fmc-images");
  await expect(btn).toBeVisible({ timeout: 30000 });
  await expect(btn.locator(".fmc-badge")).toHaveText(/^\d+$/);
  const n = Number(await btn.locator(".fmc-badge").innerText());
  await btn.click();
  const strip = page.locator(".fds");
  await expect(strip).toBeVisible();
  await expect(strip.locator(".fds-card")).toHaveCount(n);
  await expect(strip.locator(".fds-card.is-on")).toHaveCount(1); // the latest image by default
  const tiles = page.waitForRequest((r) => r.url().includes("/farm-tiles/") && r.url().includes("date="), { timeout: 15000 }).catch(() => null);
  await strip.locator(".fds-card").first().click();
  await expect(strip.locator(".fds-card").first()).toHaveClass(/is-on/);
  if (info.project.name === "desktop") expect(await tiles, "the map is drawn from the chosen date").not.toBeNull();
  await page.screenshot({ path: `test-results/farm-images-${lang}-${info.project.name}.png` });
  await btn.click();
  await expect(strip).toHaveCount(0);
  await expect(page.locator(info.project.name === "phone" ? ".vramp-v" : ".wx-legend-btn")).toBeVisible(); // phones: the vertical scale; elsewhere the legend icon
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
