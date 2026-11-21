import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Rainfall and Heat units cards: the same four views as the index card (line, calendar heatmap, 3D skyline, 3D pivot),
// each with its own colours; the 3D views turn and stay inside the card.
for (const ar of [false, true]) {
  test(`weather card views (${ar ? "AR" : "EN"}): rain and heat units in line, heatmap, skyline, pivot`, async ({ page }) => {
    test.setTimeout(90_000);
    await login(page);
    await page.addInitScript((a) => {
      localStorage.setItem("ags.lang", a ? "ar" : "en");
      if (!sessionStorage.getItem("wxv-t")) { localStorage.removeItem("ags.view.rain"); localStorage.removeItem("ags.view.heatunits"); sessionStorage.setItem("wxv-t", "1"); }
    }, ar);
    const fields = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return Array.isArray(j) ? j : j.items;
    });
    const f = fields.find((x: { name: string }) => x.name === "Pivot 1");
    await page.goto(`${APP}/fields/${f.id}`);
    await page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/, includeHidden: true }).first().waitFor({ state: "attached", timeout: 20_000 });
    const h = page.locator(".fdx-handle:visible");
    if (await h.count()) await h.first().click();

    const cards = page.locator(".fc-card").filter({ has: page.locator(".ixv-switch") });
    await expect(cards).toHaveCount(3, { timeout: 30_000 }); // index, rain, heat units
    for (const k of [1, 2]) {
      const card = cards.nth(k);
      const tabs = card.locator(".ixv-switch [role=tab]");
      await expect(tabs).toHaveCount(4);
      await tabs.nth(0).evaluate((e: HTMLElement) => e.click());
      await expect(card.locator(".fc-plot")).toBeAttached();
      // season total: this season against the average and range of the same days in earlier years
      const tot = card.getByRole("button", { name: ar ? "مجموع الموسم" : "Season total" });
      if (await tot.count()) {
        await tot.click();
        await expect(card.locator(".ixc-verdict")).toBeVisible();
        await expect(card.locator(".fc-plot .recharts-line")).toHaveCount(2); // this season + the average
        // heat units of a crop with a published stage table (Pivot 1: winter wheat): its stages, or how to see them
        if (k === 2) await expect(card.locator(".ixc-stages, .ixc-stage-note")).toHaveCount(1);
        await card.getByRole("button", { name: ar ? "لكل فترة" : "Per period" }).click();
      }
      await tabs.nth(1).evaluate((e: HTMLElement) => e.click());
      expect(await card.locator(".ixv-cal-cell:not(.is-pad)").count()).toBeGreaterThan(20);
      for (const [i, sel] of [[2, ".ixv-sky3:not(.is-ring) > svg"], [3, ".ixv-sky3.is-ring > svg"]] as const) {
        await tabs.nth(i).evaluate((e: HTMLElement) => e.click());
        const svg = card.locator(sel);
        await svg.scrollIntoViewIfNeeded();
        await svg.focus();
        for (let n = 0; n < 4; n++) await page.keyboard.press("ArrowRight");
        const r = (await svg.boundingBox())!;
        const b = await card.locator(".ixv-p polygon").evaluateAll((ps) => ps.map((p) => (p as SVGGraphicsElement).getBoundingClientRect()).map((x) => [x.left, x.right]));
        expect(Math.min(...b.map((x) => x[0]))).toBeGreaterThanOrEqual(r.x - 1);
        expect(Math.max(...b.map((x) => x[1]))).toBeLessThanOrEqual(r.x + r.width + 1);
      }
    }
  });
}
