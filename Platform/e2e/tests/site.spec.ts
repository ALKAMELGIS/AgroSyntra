import { expect, test } from "@playwright/test";
import { SITE, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll } from "./helpers";

test.describe("public site", () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); localStorage.setItem("ags.theme", "light"); }); });

  test("landing renders every section cleanly", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("See what grows before it shows");
    // one branch, one story: the hero, three lamp pages, the moving cards, pricing and the closing page
    const order = await page.locator("body section").evaluateAll((els) => els.map((e) => e.id || e.className));
    expect(order).toEqual(["story story-hero", "platform", "pricing", "story story-end"]);
    await expectNoHorizontalScroll(page);
    await expectNamedControls(page);
    await expectImageAlts(page);
    expect(await page.locator("h1").count(), "one h1").toBe(1);
    expect(errors).toEqual([]);
  });

  test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });
  test("the lamp: it lights the branch on its own, follows the pointer, and turns the headline and the reading under it", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    const hero = page.locator(".story-hero .lamp");
    // the light grows out of nothing and wanders along the branch
    await expect.poll(async () => parseFloat(await hero.evaluate((e) => getComputedStyle(e).getPropertyValue("--r"))), { timeout: 8000 }).toBeGreaterThan(100);
    const box = (await hero.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3);
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.32, { steps: 4 });
    await expect.poll(async () => parseFloat(await hero.evaluate((e) => getComputedStyle(e).getPropertyValue("--sx"))), { timeout: 5000 }).toBeGreaterThan(70);
    // the headline's ending turns, and the branch under the lamp shows that reading
    await expect(page.locator(".story-hero .swap .on")).toHaveText(/^before (it weakens|it dries|harvest)\.$/, { timeout: 9000 });
    await expect(page.locator(".story-hero .lamp-scene.on .lamp-top")).toHaveAttribute("src", /(ndvi|ndmi|zones)(-l)?\.webp$/);
    await expect(page.locator(".story-stats li")).toHaveCount(3);
    // one reading at a time: six tabs with plain names; a tab changes the picture and its explanation
    const tabs = page.locator("#platform [role=tab]");
    await expect(tabs).toHaveCount(6);
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#platform .sc-cap h3")).toHaveText("How green and dense the crop is");
    await tabs.nth(4).click();
    await expect(page.locator("#platform .sc-cap h3")).toHaveText("How much water the plants hold");
    await expect(page.locator("#platform .sc-card.on image[href$='ndmi.webp']").first()).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Try the live demo" }).first()).toHaveAttribute("href", /demo=1/);
    expect(errors).toEqual([]);
  });
  });

  test("navigation links reach their sections", async ({ page }) => {
    await page.goto(SITE);
    const links = page.locator("header.nav nav a");
    await expect(links).toHaveText(["Satellite", "Irrigation", "Platform", "Pricing"]);
    for (const id of ["platform", "pricing"]) await expect(page.locator(`#${id}`)).toHaveCount(1);
    // Irrigation opens the platform on its Water reading (desktop: the links are in the bar)
    if (await links.nth(1).isVisible()) {
      await links.nth(1).click();
      await expect(page.locator("#platform .sc-cap h3")).toHaveText("How much water the plants hold");
    }
  });

  test("Arabic and black theme switch", async ({ page }) => {
    await page.goto(SITE);
    // the language is one round icon; its menu lists the four languages, each in itself
    await page.getByRole("button", { name: "Language" }).click();
    await expect(page.getByRole("menuitemradio")).toHaveText(["AR", "EN", "FR", "SR"]);
    await page.getByRole("menuitemradio", { name: "Français" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Voyez ce qui pousse");
    await page.getByRole("button", { name: "Langue" }).click();
    await page.getByRole("menuitemradio", { name: "Srpski" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Vidite šta raste");
    await page.getByRole("button", { name: "Jezik" }).click();
    await page.getByRole("menuitemradio", { name: "العربية" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expectNoHorizontalScroll(page);
  });
});
