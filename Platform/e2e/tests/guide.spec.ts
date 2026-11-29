import { expect, test } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";
for (const lang of ["en", "ar"])
// the guide: reading the map, each index family with its five classes, the season steps; no sideways scroll
test(`guide ${lang}`, async ({ page }, info) => {
  const errors = collectErrors(page);
  await login(page);
  await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
  await page.goto(`${APP}/guide`);
  await page.waitForTimeout(2500);
  await expect(page.locator(".gd-hero h1")).toBeVisible();
  await page.locator(".gd-parts-grid button").nth(6).click(); // Operations
  await expect(page.locator(".gd-part h3")).toHaveText(lang === "ar" ? "العمليات" : "Operations");
  await expect(page.locator(".gd-part li")).toHaveCount(3);
  await page.locator(".gd-tabs button").nth(3).click();
  await page.locator(".gd-steps button").nth(2).click();
  await page.waitForTimeout(500);
  await expect(page.locator(".gd-ix h3")).toHaveText("NDMI"); // the canopy-water family opens on NDMI
  await expect(page.locator(".gd-classes li")).toHaveCount(5);
  await expect(page.locator(".gd-steps button").nth(2)).toHaveAttribute("aria-current", "step");
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(sw).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
