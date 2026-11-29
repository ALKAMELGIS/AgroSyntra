import { expect, test } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";

// the guide as a book: it opens, the contents jump to a chapter, chapter 2 shows the user's own field in the chosen
// index (a real image) with its classes, and the pages turn both ways; no sideways scroll
for (const lang of ["en", "ar"])
test(`guide book ${lang}`, async ({ page }, info) => {
  const errors = collectErrors(page);
  await login(page);
  await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
  await page.goto(`${APP}/guide`);
  const wide = info.project.name === "desktop";
  await page.locator(".bk-open").click();
  if (wide) {
    await page.locator(".bk-toc button").nth(1).click(); // Your field in colours
  } else {
    await page.locator(".bk-toc button").nth(1).click();
  }
  await expect(page.locator(".bk-real select")).toBeVisible();
  if (wide) await expect(page.locator(".bk-classes li").first()).toBeVisible(); // the classes face the image
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `test-results/guide-${lang}-${info.project.name}.png` });
  await page.locator(".bk-bar .is-next").click();
  await page.locator(".bk-bar button").first().click();
  await expect(page.locator(".bk-real select")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
