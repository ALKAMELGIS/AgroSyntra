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

    const card = page.locator(".fc-card").filter({ has: page.locator(".ixv-switch") }).first();
    await expect(card).toBeAttached({ timeout: 30_000 });
    const tabs = card.locator(".ixv-switch [role=tab]");
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(card.locator(".fc-plot")).toBeAttached();
    // the same figures as the map's Time series panel
    await expect(card.locator(".fc-kpi dt")).toHaveText(ar ? ["متوسط الفترة", "الذروة", "الأدنى", "الأحدث"] : ["Period average", "Peak", "Lowest", "Latest"]);
    const dates = Number((await card.locator(".fc-kpi").first().locator(".fc-kpi-hint").innerText()).match(/\d+/)![0]);

    // heatmap: a calendar of days; every clear date is one full square, the days between them estimated
    await tabs.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    const clear = card.locator(".ixv-cal-cell:not(.is-pad):not(.is-nil):not(.is-est)");
    expect(await clear.count()).toBeLessThanOrEqual(dates);
    expect(await clear.count()).toBeGreaterThan(0);
    await expect(card.locator(".ixv-cal-cell.is-cur")).toHaveCount(1);
    await expect(card.locator(".fc-legend")).toContainText(ar ? "تقديري" : "Estimated");
    await expect(card.locator(".fc-legend")).toContainText(ar ? "التباين" : "contrast");

    // 3D skyline: the same days as prisms, turned by dragging
    await tabs.nth(2).evaluate((e: HTMLElement) => e.click());
    const sky = card.locator(".ixv-sky3 svg");
    await sky.scrollIntoViewIfNeeded();
    expect(await card.locator(".ixv-p").count()).toBeGreaterThanOrEqual(await clear.count().catch(() => 0));
    const svg = (await sky.boundingBox())!;
    const box = (await card.boundingBox())!;
    expect(svg.width).toBeGreaterThan(box.width * 0.8); // fills the card on every screen
    const before = await card.locator(".ixv-p polygon").first().getAttribute("points");
    await page.mouse.move(svg.x + svg.width / 2, svg.y + svg.height / 2);
    await page.mouse.down(); await page.mouse.move(svg.x + svg.width / 2 + 120, svg.y + svg.height / 2, { steps: 4 }); await page.mouse.up();
    expect(await card.locator(".ixv-p polygon").first().getAttribute("points")).not.toBe(before);
    // the choice is remembered
    await page.reload();
    await open();
    await expect(page.locator(".ixv-sky3 svg")).toBeAttached({ timeout: 30_000 });
  });
}
