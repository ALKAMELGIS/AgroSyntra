import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

// The map's own search button: coordinates need no network, so the test does not depend on the place service.
for (const ar of [false, true]) {
  test(`map search (${ar ? "AR" : "EN"}): the button opens a search, coordinates fly the map there with a pin`, async ({ page }) => {
    await login(page);
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    await page.goto(`${APP}/fields`);
    // phones open on the field list: hide it to reach the map
    const hide = page.getByRole("button", { name: ar ? "إخفاء قائمة الحقول" : "Hide field list" }).first();
    if (test.info().project.name === "phone") { await hide.waitFor({ timeout: 20_000 }); await hide.click(); }
    const btn = page.getByRole("button", { name: ar ? "ابحث عن مكان" : "Search a place" }).first();
    await btn.waitFor({ timeout: 20_000 });
    await btn.click();
    const box = page.getByRole("combobox", { name: ar ? "ابحث عن مكان أو إحداثيات" : "Search a place or coordinates" });
    await expect(box).toBeFocused();
    // the panel sits inside the window
    const r = await page.locator(".gis-search-panel").boundingBox();
    const vw = page.viewportSize()!.width;
    expect(r!.x).toBeGreaterThanOrEqual(0);
    expect(r!.x + r!.width).toBeLessThanOrEqual(vw);
    await box.fill("24.45, 54.38");
    await expect(page.getByRole("option")).toHaveCount(1);
    await box.press("Enter");
    await expect(page.locator(".gis-search-panel")).toHaveCount(0);
    await expect(page.locator(".gis-search-pin")).toHaveCount(1);
    // Esc closes it again
    await btn.click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".gis-search-panel")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
}
