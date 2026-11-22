import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Crop rotation stays inside the page: the seasons share its width while they fit; past that only the table scrolls
    (a thin bar) and the current season is in view. */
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
      // too many seasons: the current one (the newest) is scrolled into view
      const last = page.locator(".cr-crop-h").last();
      const r = await last.boundingBox();
      expect(r!.x).toBeGreaterThanOrEqual(box!.x - 1);
      expect(r!.x + r!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
    }
    await page.screenshot({ path: `test-results/rotation-${ar ? "ar" : "en"}-${info.project.name}.png` });
  });
}
