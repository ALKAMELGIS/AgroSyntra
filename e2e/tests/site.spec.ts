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

  test("live demo: the devices run the real app", async ({ page }) => {
    await page.goto(SITE);
    await page.locator("#devices").scrollIntoViewIfNeeded();
    const frame = page.frameLocator(".live-phone iframe");
    await expect(frame.locator("body")).toContainText("Pivot 1", { timeout: 30_000 });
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
