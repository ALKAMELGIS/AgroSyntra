import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// Yield ▸ Compare & trends: one view switch for the NDVI / NDMI / NDWI charts (line, calendar heatmap, 3D skyline,
// 3D pivot); each index keeps its own colour scale; the 3D views turn and stay inside their chart.
for (const ar of [false, true]) {
  test(`index trends views (${ar ? "AR" : "EN"}): line, heatmap, skyline, pivot for each index`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript((a) => {
      localStorage.setItem("ags.lang", a ? "ar" : "en");
      if (!sessionStorage.getItem("tv-t")) { localStorage.removeItem("ags.view.trends"); sessionStorage.setItem("tv-t", "1"); }
    }, ar);
    const id = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return (Array.isArray(j) ? j : j.items).find((x: { name: string }) => x.name === "Pivot 1").id as string;
    });
    await page.goto(`${APP}/fields/${id}`);
    const tab = page.getByRole("tab", { name: ar ? "تحليل الإنتاج" : "Yield analysis", includeHidden: true }).first();
    await tab.waitFor({ state: "attached", timeout: 20_000 });
    const h = page.locator(".fdx-handle:visible");
    if (await h.count()) await h.first().click();
    await tab.evaluate((e: HTMLElement) => e.click());
    await page.getByRole("button", { name: ar ? "المقارنة والاتجاهات" : "Compare & trends" }).first().evaluate((e: HTMLElement) => e.click());

    const trends = page.locator(".ixt-trends");
    const charts = trends.locator(".ixt-chart");
    await expect(charts.first()).toBeAttached({ timeout: 30_000 });
    await expect(charts).toHaveCount(3, { timeout: 30_000 }); // NDVI, NDMI and NDWI
    const n = 3;
    const tabs = trends.locator(".ixt-head .ixv-switch [role=tab]");
    await expect(tabs).toHaveCount(4);

    await tabs.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(trends.locator(".ixv-cal")).toHaveCount(n);
    await expect(trends.locator(".ixt-scale")).toHaveCount(n);
    // each index has its own scale: NDVI and NDMI ramps differ
    if (n > 1) expect(await trends.locator(".ixt-scale > i").nth(0).getAttribute("style")).not.toBe(await trends.locator(".ixt-scale > i").nth(1).getAttribute("style"));

    for (const [i, sel] of [[2, ".ixv-sky3:not(.is-ring) > svg"], [3, ".ixv-sky3.is-ring > svg"]] as const) {
      await tabs.nth(i).evaluate((e: HTMLElement) => e.click());
      await expect(trends.locator(sel)).toHaveCount(n);
      const svg = trends.locator(sel).first();
      await svg.scrollIntoViewIfNeeded();
      await svg.focus();
      for (let k = 0; k < 4; k++) await page.keyboard.press("ArrowRight");
      const r = (await svg.boundingBox())!;
      const b = await charts.first().locator(".ixv-p polygon").evaluateAll((ps) => ps.map((p) => (p as SVGGraphicsElement).getBoundingClientRect()).map((x) => [x.left, x.right]));
      expect(Math.min(...b.map((x) => x[0]))).toBeGreaterThanOrEqual(r.x - 1);
      expect(Math.max(...b.map((x) => x[1]))).toBeLessThanOrEqual(r.x + r.width + 1);
    }
    await expectNoHorizontalScroll(page);
    await tabs.nth(0).evaluate((e: HTMLElement) => e.click());
    await expect(trends.locator(".ixt-chart .recharts-wrapper, .ixt-chart .recharts-responsive-container").first()).toBeAttached();
    expect(errors).toEqual([]);
  });
}
