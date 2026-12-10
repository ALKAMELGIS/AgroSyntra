import { expect, test } from "@playwright/test";
import { SITE, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll } from "./helpers";

test.describe("public site", () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); localStorage.setItem("ags.home.theme", "light"); }); });

  test("landing renders every section cleanly", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("See what grows before it shows");
    // one branch, one story: the hero, three lamp pages, the moving cards, pricing and the closing page
    const order = await page.locator("body section").evaluateAll((els) => els.map((e) => e.id || e.className));
    expect(order).toEqual(["story story-hero", "satellite", "water", "harvest", "platform", "pricing", "story story-end"]);
    await expectNoHorizontalScroll(page);
    await expectNamedControls(page);
    await expectImageAlts(page);
    expect(await page.locator("h1").count(), "one h1").toBe(1);
    expect(errors).toEqual([]);
  });

  test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });
  test("the lamp: it lights the branch on its own, follows the pointer, and reads NDVI under it", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    const hero = page.locator(".story-hero .lamp");
    // the light grows out of nothing and wanders along the branch
    await expect.poll(async () => parseFloat(await hero.evaluate((e) => getComputedStyle(e).getPropertyValue("--r"))), { timeout: 8000 }).toBeGreaterThan(100);
    const box = (await hero.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3);
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.32, { steps: 4 });
    await expect.poll(async () => parseFloat(await hero.evaluate((e) => getComputedStyle(e).getPropertyValue("--sx"))), { timeout: 5000 }).toBeGreaterThan(70);
    // the NDVI page: a reading follows the light
    await page.locator("#satellite").scrollIntoViewIfNeeded();
    await expect(page.locator("#satellite .lamp-chip")).toHaveText(/^NDVI -?\d\.\d\d$/, { timeout: 12_000 });
    // six moving cards, one reading each
    await expect(page.locator("#platform .sc-card")).toHaveCount(6);
    await expect(page.locator("#platform .sc-lock").nth(1)).toContainText("NDVI");
    await expect(page.getByRole("link", { name: "Try the live demo" }).first()).toHaveAttribute("href", /demo=1/);
    expect(errors).toEqual([]);
  });
  });

  test("navigation links reach their sections", async ({ page }) => {
    await page.goto(SITE);
    const links = page.locator("header.nav nav a");
    await expect(links).toHaveText(["Satellite", "Irrigation", "Platform", "Pricing"]);
    for (const id of ["satellite", "water", "platform", "pricing"]) await expect(page.locator(`#${id}`)).toHaveCount(1);
  });

  test("Arabic and black theme switch", async ({ page }) => {
    await page.goto(SITE);
    await page.getByRole("button", { name: "العربية" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectNoHorizontalScroll(page);
  });
});
