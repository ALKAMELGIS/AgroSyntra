import { expect, test } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";

const rect = (page: import("@playwright/test").Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, h: r.height }; });

// The index bar on small screens: a tidy card (controls on top, the colour scale on its own row) that stays inside its
// box and clear of the "Open details" pill, with a thin scale that is still easy to tap.
for (const lang of ["en", "ar"] as const) {
  test(`index bar on small screens (${lang})`, async ({ page }, info) => {
    test.skip(info.project.name === "desktop", "the desktop bar is one line");
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${APP}/fields`);
    await page.locator(".fl-item, .wx-field").first().waitFor({ timeout: 30000 }).catch(() => {});
    const id = await page.evaluate(async () => {
      const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
      const s = raw ? JSON.parse(raw) : null;
      const r = await fetch("/api/v1/fields", { headers: s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {} });
      const f = (await r.json()) as { id: string; latest_ndvi: number | null }[];
      return (f.find((x) => x.latest_ndvi != null) ?? f[0]).id;
    });
    await page.goto(`${APP}/fields/${id}`);
    await expect(page.locator(".fdx-title, .fs-head").first()).toBeVisible({ timeout: 30000 });
    await page.keyboard.press("Escape");
    const bar = page.locator(".ixd-bar");
    await expect(bar).toBeVisible();
    await expect(page.locator(".wx-reopen")).toBeVisible();
    const b = await rect(page, ".ixd-bar"), scale = await rect(page, ".ixd-legend .ix-scale"), pill = await rect(page, ".wx-reopen");
    expect(scale.t, "the scale stays inside the bar").toBeGreaterThanOrEqual(b.t - 0.5);
    expect(scale.b, "the scale stays inside the bar").toBeLessThanOrEqual(b.b + 0.5);
    expect(scale.h, "a thin scale with a tap area of 28px").toBeLessThanOrEqual(30);
    expect(b.b, "the bar ends above the Open details pill").toBeLessThanOrEqual(pill.t);
    expect(b.h, "a compact two-row card").toBeLessThanOrEqual(96);
    // the bands still work as a class filter
    await page.locator(".ixd-legend .ix-scale-band").nth(3).click();
    await expect(page.locator(".ixd-legend .ix-filter-chip")).toBeVisible();
    await page.screenshot({ path: `test-results/ixd-${lang}-${info.project.name}.png` });
    expect(errors).toEqual([]);
  });
}
