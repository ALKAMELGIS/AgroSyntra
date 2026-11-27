import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

/** In the Google Play / App Store app (user agent "AgroSyntraAndroid/…"), plans and credits are not sold and nothing
 *  links out to buy them (store payment rules); on the web they are. */
test("store app shows no purchases", async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 AgroSyntraAndroid/1" });
  const page = await ctx.newPage();
  await login(page);
  await page.goto(`${APP}/billing`);
  await expect(page.getByText("Credit balance").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Plans and credits can't be bought in this app.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Plans" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Credit packs" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Choose / })).toHaveCount(0);
  await ctx.close();
});

test("web shows plans and packs", async ({ page }) => {
  await login(page);
  await page.goto(`${APP}/billing`);
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Credit packs" })).toBeVisible();
});
