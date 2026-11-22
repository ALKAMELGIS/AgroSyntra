import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Crop rotation stays inside the page: the seasons share its width while they fit; past that only the table scrolls
    with a thin bar, nothing frozen. */
for (const ar of [false, true]) {
  test(`crop rotation fits the page (${ar ? "AR" : "EN"})`, async ({ page }, info) => {
    test.skip(info.project.name === "phone", "phones show one season at a time");
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    await page.goto(`${APP}/rotation`);
    const scroll = page.locator(".cr-scroll");
    await expect(scroll.locator(".cr-cell").first()).toBeVisible({ timeout: 30_000 });
    await expectNoHorizontalScroll(page);
    // the table never pushes past the main column
    const main = await page.locator(".shell-main").boundingBox();
    const box = await scroll.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(main!.x - 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(main!.x + main!.width + 1);
    const m = await scroll.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, n: el.querySelectorAll(".cr-crop-h").length }));
    if (m.sw > m.cw + 1) {
      // too many seasons: the page opens at the field names (nothing is frozen), the rest is a thin-bar scroll away
      const name = await page.locator(".cr-name").first().boundingBox();
      expect(name!.x).toBeGreaterThanOrEqual(box!.x - 1);
      expect(name!.x + name!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
    }
    // nothing is frozen: no sticky header rows or columns
    expect(await page.locator(".cr-table th, .cr-table td").evaluateAll((els) => els.filter((e) => getComputedStyle(e).position === "sticky").length)).toBe(0);
    await page.screenshot({ path: `test-results/rotation-${ar ? "ar" : "en"}-${info.project.name}.png` });
  });
}
