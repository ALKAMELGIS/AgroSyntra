import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Irrigation tab: water to apply with a bar of where it goes, then one line for the schedule with its buttons.
for (const ar of [false, true]) {
  test(`irrigation summary (${ar ? "AR" : "EN"}): amount, where it goes, schedule line, log button`, async ({ page }) => {
    test.setTimeout(60_000);
    await login(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ags.view.waterbalance"); } catch { /* private mode */ } });
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    const fields = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return Array.isArray(j) ? j : j.items;
    });
    const f = fields.find((x: { name: string }) => x.name === "Pivot 1");
    await page.goto(`${APP}/fields/${f.id}`);
    const tab = page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/, includeHidden: true }).first();
    await tab.waitFor({ state: "attached", timeout: 20_000 });
    const handle = page.locator(".fdx-handle:visible");
    if (await handle.count()) await handle.first().click();
    await tab.evaluate((e: HTMLElement) => e.click());

    const sum = page.locator(".ir-sum");
    await expect(sum).toBeVisible({ timeout: 20_000 });
    await expect(sum.locator(".ir-big-n > b")).toHaveText(/^\d+$/);
    expect(await sum.locator(".ir-seg").count()).toBeGreaterThanOrEqual(2);
    await expect(sum.locator(".ir-bal-key > li")).toHaveCount(4); // rain, crop, refill, losses — same order and colours as the bar
    await expect(sum.locator(".ir-big p").first()).toBeVisible(); // the description sits under the number
    await expect(sum.locator(".ir-m:not(.ir-m--name):not(.ir-m--act)")).toHaveCount(4);
    // the line never runs off the side
    const box = (await sum.boundingBox())!;
    for (const m of await sum.locator(".ir-m").all()) {
      const b = (await m.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    // water balance: one column per day, bar over the day's numbers; today is in view and the card stays inside the page
    const wb = page.locator(".wb");
    await expect(wb.locator(".wb-h.is-today")).toContainText(ar ? "اليوم" : "Today");
    await expect(wb.locator(".wb-rl", { hasText: ar ? "ماء التربة" : "Soil water" })).toBeVisible();
    await expect(wb.locator(".wb-bar--crop").first()).toBeVisible();
    await wb.scrollIntoViewIfNeeded();
    await expect(wb.locator(".wb-h.is-today")).toBeInViewport();
    const wbox = (await wb.boundingBox())!;
    expect(wbox.x + wbox.width).toBeLessThanOrEqual((page.viewportSize()?.width ?? 2000) + 1);
    // the same card in line, heatmap, 3D strip and pivot views (soil water %), back to the day columns
    const tabs = wb.locator(".ixv-switch [role=tab]");
    await expect(tabs).toHaveCount(5);
    await tabs.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(wb.locator(".wb-line .recharts-area")).toBeAttached();
    await tabs.nth(2).evaluate((e: HTMLElement) => e.click());
    expect(await wb.locator(".ixv-cal-cell:not(.is-pad)").count()).toBeGreaterThanOrEqual(7);
    for (const i of [3, 4]) {
      await tabs.nth(i).evaluate((e: HTMLElement) => e.click());
      const svg = wb.locator(".ixv-sky3 > svg");
      await svg.scrollIntoViewIfNeeded();
      const r = (await svg.boundingBox())!;
      const b = await wb.locator(".ixv-p polygon").evaluateAll((ps) => ps.map((p) => (p as SVGGraphicsElement).getBoundingClientRect()).map((x) => [x.left, x.right]));
      expect(b.length).toBeGreaterThanOrEqual(7);
      expect(Math.min(...b.map((x) => x[0]))).toBeGreaterThanOrEqual(r.x - 1);
      expect(Math.max(...b.map((x) => x[1]))).toBeLessThanOrEqual(r.x + r.width + 1);
    }
    await tabs.nth(0).evaluate((e: HTMLElement) => e.click());
    await expect(wb.locator(".wb-grid")).toBeAttached();
    await sum.getByRole("button", { name: ar ? "تسجيل ري" : "Log irrigation" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}
