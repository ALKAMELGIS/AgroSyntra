import { expect, test, type Page } from "@playwright/test";
import { APP, login } from "./helpers";

// Soil sampling map as a report: numbered zones on an interactive map, the zone table with centre coordinates,
// sampling points with their coordinates, and "Add to map layers" for the main map.
async function call(page: Page, path: string, body?: unknown, method?: string) {
  return page.evaluate(async ([p, b, m]) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch(`/api/v1${p}`, { method: m ?? (b ? "POST" : "GET"), headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
    return r.status === 204 ? null : r.json();
  }, [path, body, method] as const);
}

for (const ar of [false, true]) {
  test(`soil sampling (${ar ? "AR" : "EN"}): zones numbered and selectable, points with coordinates, add to map layers`, async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    const fields = await call(page, "/fields");
    const f = (Array.isArray(fields) ? fields : fields.items).find((x: { name: string }) => x.name === "Pivot 1");
    const maps = await call(page, `/fields/${f.id}/zone-maps`);
    const prod = maps.find((z: { source: string }) => z.source !== "sampling");
    test.skip(!prod, "needs a productivity zone map on Pivot 1");
    // instant sampling zones copied from the productivity map, then 2 points per zone
    const zm = await call(page, `/fields/${f.id}/sampling-zones`, { name: "E2E soil zones", match_vra: true, source_zone_map_id: prod.id });
    const plan = await call(page, `/fields/${f.id}/sampling-plans`, { name: "E2E points", strategy: "zones", zone_map_id: zm.id, points_per_zone: 2, buffer_m: 8, start_number: 1 });
    expect(plan.point_count).toBeGreaterThan(0);

    await page.goto(`${APP}/fields/${f.id}`);
    const act = page.locator(".fdx-act", { hasText: ar ? "خريطة عينات التربة" : "Soil sampling map" }).first();
    await act.waitFor({ state: "attached", timeout: 20_000 });
    await act.evaluate((e: HTMLElement) => e.click());
    await page.locator(".sm-bar select").selectOption(zm.id);

    const rows = page.locator("button.sm-tr");
    await expect(rows).toHaveCount(zm.zones.length, { timeout: 20_000 });
    await expect(page.locator(".fd-zone-no")).toHaveCount(zm.zones.length);
    await rows.nth(0).click();
    await expect(rows.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(rows.nth(0).locator(".sm-ll")).toHaveText(/\d+\.\d{5},\s*\d+\.\d{5}/);

    await page.locator(".sm-tools .zvb-modes button").nth(1).click();
    await expect(page.locator(".fd-sample-pt")).toHaveCount(plan.point_count);
    await expect(page.locator(".sm-tr--pts:not(.sm-th)")).toHaveCount(plan.point_count);
    await expect(page.locator(".sm-tr--pts:not(.sm-th)").first().locator(".sm-ll")).toHaveText(/\d+\.\d{6}, \d+\.\d{6}/);

    // nothing spills sideways on a phone
    const box = (await page.locator(".sm").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);

    await page.getByRole("button", { name: ar ? "إضافة إلى طبقات الخريطة" : "Add to map layers" }).click();
    let layers: any = [];
    await expect.poll(async () => {
      layers = await call(page, "/gis/layers");
      return (Array.isArray(layers) ? layers : layers.items ?? []).map((l: { name: string }) => l.name);
    }, { timeout: 45_000 }).toEqual(expect.arrayContaining(["Pivot 1 · soil sampling zones", "Pivot 1 · sampling points"]));
    // tidy up: the layers and the sampling map this test made
    for (const l of (Array.isArray(layers) ? layers : layers.items ?? []).filter((x: { name: string }) => x.name.startsWith("Pivot 1 · s"))) await call(page, `/gis/layers/${l.id}`, undefined, "DELETE");
    await call(page, `/zone-maps/${zm.id}`, undefined, "DELETE");

  });
}
