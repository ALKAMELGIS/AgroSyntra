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
      const b2 = body as { scene_id: string; index: string; resolution?: number };
      asked.push(`${b2.scene_id}:${b2.index}:${b2.resolution}`);
      await route.fulfill({ json: { image_url: "/api/v1/stub-5m.png", contrast_url: null, corners: [[36, 50.01], [36.01, 50.01], [36.01, 50], [36, 50]], stats: { mean: 0.6 }, resolution_m: 5, enhanced: true, model: "CARN", cached: false } });
    });
    await page.route("**/api/v1/stub-5m.png", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }));
    await page.goto(`${APP}/fields`);
    await page.locator(".wx-row").filter({ hasText: "Pivot 1" }).first().click();
    // the field page's preview (desktop, tablet) or the map's index bar (phone, map view)
    const pick = async () => { await page.locator(".ixd-res:visible").first().waitFor({ timeout: 30_000 }); return (await page.locator(".fp-prev-tools .ixd-res").isVisible()) ? page.locator(".fp-prev-tools .ixd-res") : page.locator(".ixd-bar .ixd-res"); };
    const res = await pick();
    await expect(res).toBeVisible({ timeout: 30_000 });
    // 2.5 m is the default: the enhanced image is asked for at once
    const unit = ar ? "م" : "m";
    await expect(res.locator(".ixd-res-btn")).toContainText(`2.5 ${unit}`);
    const choose = async (r: string) => {
      await res.locator(".ixd-res-btn").click();
      const menu = page.locator(".ixd-res-menu");
      await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
      await menu.getByRole("menuitemradio", { name: new RegExp(`^${r.replace(".", "\\.")} ${unit}`) }).click();
      await expect(menu).toHaveCount(0);
    };
    await expect.poll(() => asked.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(asked[0]).toMatch(/:2\.5$/);
    // nothing overlaps: the controls of each bar, and the three resolution buttons, are clear of each other
    for (const group of [".ixd-bar:visible", ".fp-prev-tools:visible"]) {
      const sets = await page.locator(group).evaluateAll((els) => els.map((el) => [...el.children].filter((c) => (c as HTMLElement).offsetParent !== null)
        .map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, n: (c as HTMLElement).className || c.tagName }; })));
      for (const boxes of sets) for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i], q = boxes[j];
        const hit = Math.min(p.r, q.r) - Math.max(p.l, q.l) > 1 && Math.min(p.b, q.b) - Math.max(p.t, q.t) > 1;
        expect(hit, `${group}: ${p.n} overlaps ${q.n}`).toBe(false);
      }
    }
    // the bar stays inside the screen
    const vw = page.viewportSize()!.width;
    for (const r of await page.locator(".ixd-bar:visible, .fp-prev-tools:visible").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) {
      expect(r.left).toBeGreaterThanOrEqual(-1); expect(r.right).toBeLessThanOrEqual(vw + 1);
    }
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/superres-${ar ? "ar" : "en"}-${info.project.name}.png` });
    // the choice is remembered on the next visit
    await choose("10");
    await expect(res.locator(".ixd-res-btn")).toContainText(`10 ${unit}`);
    await page.reload();
    const again = await pick();
    await expect(again.locator(".ixd-res-btn")).toContainText(`10 ${unit}`, { timeout: 30_000 });
    await again.locator(".ixd-res-btn").click();
    await page.locator(".ixd-res-menu").getByRole("menuitemradio", { name: new RegExp(`^2\\.5 ${unit}`) }).click();
    await expect(again.locator(".ixd-res-btn")).toContainText(`2.5 ${unit}`);
  });
}
