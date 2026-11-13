import { expect, test } from "@playwright/test";
import { SITE, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll } from "./helpers";

test.describe("public site", () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); localStorage.setItem("ags.home.theme", "light"); }); });

  test("landing renders every section cleanly", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Every field");
    // four parts only: the hero, the platform, the devices and pricing, in the navigation's order
    const order = await page.locator("body section").evaluateAll((els) => els.map((e) => e.id || e.className));
    expect(order).toEqual(["hero", "platform", "devices", "pricing"]);
    await expect(page.locator("#orbit, .faq, .final")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await expectNamedControls(page);
    await expectImageAlts(page);
    expect(await page.locator("h1").count(), "one h1").toBe(1);
    expect(errors).toEqual([]);
  });

  test("devices: a 3D laptop and phone show screens captured from the app, and the tour changes them", async ({ page }) => {
    const errors = collectErrors(page);
    const shots: string[] = [];
    page.on("response", (r) => { if (r.url().includes("/showcase/") && r.ok()) shots.push(r.url().split("/showcase/")[1]); });
    await page.goto(SITE);
    await page.locator("#devices .dv-stage").scrollIntoViewIfNeeded();
    await expect(page.locator("#devices .dv-3d canvas")).toBeAttached();
    await expect(page.locator("#devices .dv-3d.ready")).toBeAttached({ timeout: 20_000 });
    await expect(page.locator("#devices .dv-chip").first()).toHaveText("Farm at a glance", { timeout: 15_000 });
    await page.getByRole("tab", { name: "Productivity zones" }).click();
    await expect(page.locator("#devices .dv-chip").first()).toHaveText("4 seasons · 98% stable", { timeout: 15_000 });
    expect(shots).toContain("laptop-en-report.webp");
    expect(shots).toContain("phone-en-map.webp");
    await expect(page.getByRole("link", { name: /Try the live demo/ })).toHaveAttribute("href", /demo=1/);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("navigation links reach their sections, all on one page frame", async ({ page }) => {
    await page.goto(SITE);
    const links = page.locator("header.nav nav a");
    await expect(links).toHaveText(["Platform", "Devices", "Pricing"]);
    const lefts = await page.locator("section.hero .hero-in, #platform .sec-head, #devices .sec-head, #pricing .sec-head").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(lefts).size, `section edges ${lefts}`).toBe(1);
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
