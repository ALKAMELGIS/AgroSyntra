import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** 10 m | ✦ 5 m on the map's index bar: 5 m asks the server for the super-resolution image of the shown date and
 *  index (answered here by a stub: the sandbox has no satellite access) and draws it; the choice is remembered. */
for (const ar of [false, true]) {
  test(`5 m super-resolution toggle (${ar ? "AR" : "EN"})`, async ({ page }, info) => {
    test.setTimeout(150_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    const asked: string[] = [];
    await page.route("**/api/v1/fields/*/superres", async (route) => {
      const body = route.request().postDataJSON() as { scene_id: string; index: string };
      asked.push(`${body.scene_id}:${body.index}`);
      await route.fulfill({ json: { image_url: "/api/v1/stub-5m.png", contrast_url: null, corners: [[36, 50.01], [36.01, 50.01], [36.01, 50], [36, 50]], stats: { mean: 0.6 }, resolution_m: 5, enhanced: true, model: "CARN", cached: false } });
    });
    await page.route("**/api/v1/stub-5m.png", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }));
    await page.goto(`${APP}/fields`);
    await page.locator(".wx-row").filter({ hasText: "Pivot 1" }).first().click();
    // the field page's preview (desktop, tablet) or the map's index bar (phone, map view)
    const pick = async () => { await page.locator(".ixd-res:visible").first().waitFor({ timeout: 30_000 }); return (await page.locator(".fp-prev-tools .ixd-res").isVisible()) ? page.locator(".fp-prev-tools .ixd-res") : page.locator(".ixd-bar .ixd-res"); };
    const res = await pick();
    await expect(res).toBeVisible({ timeout: 30_000 });
    const five = res.getByRole("button", { name: ar ? /^5 م/ : /^5 m/ });
    await expect(res.getByRole("button", { name: ar ? "10 م" : "10 m" })).toHaveAttribute("aria-pressed", "true");
    await five.click();
    await expect(five).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => asked.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(asked[0]).toMatch(/:(ndvi|[a-z]+)$/);
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/superres-${ar ? "ar" : "en"}-${info.project.name}.png` });
    // remembered on the next visit
    await page.reload();
    const again = await pick();
    await expect(again.getByRole("button", { name: ar ? /^5 م/ : /^5 m/ })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await again.getByRole("button", { name: ar ? "10 م" : "10 m" }).click();
  });
}
