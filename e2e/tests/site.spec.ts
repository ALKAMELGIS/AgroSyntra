import { expect, test } from "@playwright/test";
import { SITE, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll } from "./helpers";

test.describe("public site", () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); localStorage.setItem("ags.home.theme", "light"); }); });

  test("landing renders every section cleanly", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(SITE);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Every field");
    for (const id of ["devices", "orbit", "platform", "pricing"]) await expect(page.locator(`#${id}`)).toBeAttached();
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

  test("FAQ answers open and close", async ({ page }) => {
    await page.goto(SITE);
    const first = page.locator(".faq-item").first();
    await first.locator("summary").click();
    await expect(first).toHaveAttribute("open", "");
    await first.locator("summary").click();
    await expect(first).not.toHaveAttribute("open", "");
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
