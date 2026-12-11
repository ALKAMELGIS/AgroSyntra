import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Index over time: one series, three readings (line, cell heatmap, 3D skyline) picked from icon tabs in the card header.
for (const ar of [false, true]) {
  test(`index chart views (${ar ? "AR" : "EN"}): line, heatmap, 3D skyline on the same data`, async ({ page }) => {
    test.setTimeout(60_000);
    await login(page);
    await page.addInitScript((a) => { localStorage.setItem("ags.lang", a ? "ar" : "en"); if (!sessionStorage.getItem("ixv-t")) { localStorage.removeItem("ags.ixView"); sessionStorage.setItem("ixv-t", "1"); } }, ar);
    const fields = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return Array.isArray(j) ? j : j.items;
    });
    const f = fields.find((x: { name: string }) => x.name === "Pivot 1");
    await page.goto(`${APP}/fields/${f.id}`);
    const open = async () => {
      await page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/, includeHidden: true }).first().waitFor({ state: "attached", timeout: 20_000 });
      const h = page.locator(".fdx-handle:visible");
      if (await h.count()) await h.first().click();
    };
    await open();
    // Status ▸ Index trend (the inner tabs: Overview · Satellite maps · Index trend · Weather · Sensors)
    const sub = page.locator(".fp-sub .fp-sub-tab").nth(2);
    await sub.waitFor({ state: "attached", timeout: 20_000 });
    await sub.evaluate((e: HTMLElement) => e.click());

    const card = page.locator(".fc-card").filter({ has: page.locator(".ixv-switch") }).first();
    await expect(card).toBeAttached({ timeout: 30_000 });
    const tabs = card.locator(".ixv-switch [role=tab]");
    await expect(tabs).toHaveCount(4);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(card.locator(".fc-plot")).toBeAttached();
    // the same figures as the map's Time series panel
    await expect(card.locator(".ixc-kpis .ixc-kpi dt")).toHaveText(ar ? ["متوسط الفترة", "الذروة", "الأدنى", "الأحدث"] : ["Period average", "Peak", "Lowest", "Latest"]);
    const dates = Number((await card.locator(".ixc-kpi > span").first().innerText()).match(/\d+/)![0]);

    // heatmap: a calendar of days; every clear date is one full square, the days between them estimated
    await tabs.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    const clear = card.locator(".ixv-cal-cell:not(.is-pad):not(.is-nil):not(.is-est)");
    expect(await clear.count()).toBeLessThanOrEqual(dates);
    expect(await clear.count()).toBeGreaterThan(0);
    await expect(card.locator(".ixv-cal-cell.is-cur")).toHaveCount(1);
    await expect(card.locator(".ixc-legend")).toContainText(ar ? "تقديري" : "Estimated");
    await expect(card.locator(".ixc-legend")).toContainText(ar ? "التباين" : "contrast");

    // 3D skyline: the same days as prisms, turned by dragging
    await tabs.nth(2).evaluate((e: HTMLElement) => e.click());
    const sky = card.locator(".ixv-sky3 > svg");
    await sky.scrollIntoViewIfNeeded();
    expect(await card.locator(".ixv-p").count()).toBeGreaterThanOrEqual(await clear.count().catch(() => 0));
    const svg = (await sky.boundingBox())!;
    const box = (await card.boundingBox())!;
    expect(svg.width).toBeGreaterThan(box.width * 0.8); // fills the card on every screen
    // nothing floats over the chart: the day reads in a line under it, and the whole shape stays inside the card at any angle
    await expect(card.locator(".ixv-sky3-hint")).toBeVisible();
    // 3D: the figures sit in the corners (wide card) or in rows under the scene (narrow card) — never over the bars
    await expect(card.locator(".ixc-corner .ixc-kpi")).toHaveCount(4);
    const inside = async () => {
      const r = (await sky.boundingBox())!;
      const pts = await card.locator(".ixv-p polygon").evaluateAll((ps) => ps.flatMap((p) => { const b = (p as SVGGraphicsElement).getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }));
      expect(Math.min(...pts.filter((_, i) => i % 4 === 0))).toBeGreaterThanOrEqual(r.x - 1);
      expect(Math.max(...pts.filter((_, i) => i % 4 === 1))).toBeLessThanOrEqual(r.x + r.width + 1);
      expect(Math.min(...pts.filter((_, i) => i % 4 === 2))).toBeGreaterThanOrEqual(r.y - 1);
      expect(Math.max(...pts.filter((_, i) => i % 4 === 3))).toBeLessThanOrEqual(r.y + r.height + 1);
    };
    await inside();
    await sky.focus();
    for (let k = 0; k < 6; k++) await page.keyboard.press("ArrowRight");
    await inside(); // 90°
    const before = await card.locator(".ixv-p polygon").first().getAttribute("points");
    // the turn follows the hand: drag right and the nearest prism (drawn last) moves right on screen
    const near = await card.locator(".ixv-p").last().getAttribute("data-day");
    const nx = async () => { const b = (await card.locator(`.ixv-p[data-day="${near}"] polygon`).last().boundingBox())!; return b.x + b.width / 2; };
    const xBefore = await nx();
    {
      const cx = svg.x + svg.width / 2, cy = svg.y + svg.height / 2;
      await sky.dispatchEvent("pointerdown", { pointerId: 9, pointerType: "mouse", isPrimary: true, clientX: cx, clientY: cy, bubbles: true });
      await sky.dispatchEvent("pointermove", { pointerId: 9, pointerType: "mouse", isPrimary: true, clientX: cx + 25, clientY: cy, bubbles: true });
      await sky.dispatchEvent("pointerup", { pointerId: 9, pointerType: "mouse", isPrimary: true, clientX: cx + 25, clientY: cy, bubbles: true });
    }
    expect(await nx()).toBeGreaterThan(xBefore);
    // a finger (or mouse) drag across the chart turns it
    const x0 = svg.x + svg.width / 2, y0 = svg.y + svg.height / 2;
    await sky.dispatchEvent("pointerdown", { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x0, clientY: y0, bubbles: true });
    for (const dx of [30, 60, 90]) await sky.dispatchEvent("pointermove", { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x0 + dx, clientY: y0, bubbles: true });
    await sky.dispatchEvent("pointerup", { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x0 + 90, clientY: y0, bubbles: true });
    expect(await card.locator(".ixv-p polygon").first().getAttribute("points")).not.toBe(before);
    // pivot circle: the same days as rings, whole at any angle, turned by a drag
    await tabs.nth(3).evaluate((e: HTMLElement) => e.click());
    await expect(card.locator(".ixv-sky3.is-ring > svg .ixv-disc")).toBeAttached();
    expect(await card.locator(".ixv-sky3.is-ring .ixv-p").count()).toBeGreaterThan(0);
    await card.locator(".ixv-sky3.is-ring > svg").scrollIntoViewIfNeeded();
    await inside();
    await card.locator(".ixv-sky3.is-ring > svg").focus();
    for (let k = 0; k < 4; k++) await page.keyboard.press("ArrowRight");
    await inside();
    await tabs.nth(2).evaluate((e: HTMLElement) => e.click());

    // quick periods like the Time series tool: 3M sets the last three months
    await card.locator(".ixc-range button", { hasText: "3M" }).click();
    await expect(page.locator(".ixc-range button", { hasText: "3M" })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });

    // the choice is remembered
    await page.reload();
    await open();
    await expect(page.locator(".ixv-sky3 > svg")).toBeAttached({ timeout: 30_000 });
  });
}
