import { expect, test } from "@playwright/test";
import { login } from "./helpers";

type M = { getStyle: () => { sources: Record<string, { type: string; coordinates?: number[][] }> }; queryRenderedFeatures: (o: unknown) => { properties: { i?: number }; geometry: { coordinates: number[] } }[]; project: (c: number[]) => { x: number; y: number } };

test("after a boundary edit the index picture is cut to the new shape, not the old one", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse editing on desktop");
  test.setTimeout(120000);
  await page.addInitScript(() => { localStorage.setItem("ags.ix.contrast.v5", "false"); });
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Edit boundary on map/ }).click();
  const handle = () => page.evaluate(() => { const m = (window as unknown as { __agsMap: M }).__agsMap; const f = m.queryRenderedFeatures({ layers: ["edit-chandle"] }).find((x) => x.properties.i === 0); return f ? m.project(f.geometry.coordinates) : null; });
  await expect.poll(handle).not.toBeNull();
  const p = (await handle())!;
  const b = (await page.locator(".gis-canvas canvas").boundingBox())!;
  await page.mouse.move(b.x + p.x, b.y + p.y); await page.mouse.down(); await page.mouse.move(b.x + p.x - 20, b.y + p.y, { steps: 5 }); await page.mouse.up();
  await page.getByRole("button", { name: "Save boundary" }).click();
  await page.waitForTimeout(2000);
  const field = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return (Array.isArray(j) ? j : j.items).find((x: { name: string }) => x.name === "Pivot 1");
  });
  const [w, , e] = field.bbox as number[];
  // the field's picture on the map spans the new boundary (a pixel or two of margin), never the old, larger one
  await expect.poll(async () => page.evaluate(() => {
    const src = Object.values((window as unknown as { __agsMap: M }).__agsMap.getStyle().sources).find((s) => s.type === "image" && s.coordinates);
    return src ? [Math.min(...src.coordinates!.map((c) => c[0])), Math.max(...src.coordinates!.map((c) => c[0]))] : null;
  }), { timeout: 30000 }).not.toBeNull();
  const [x0, x1] = (await page.evaluate(() => {
    const src = Object.values((window as unknown as { __agsMap: M }).__agsMap.getStyle().sources).find((s) => s.type === "image" && s.coordinates)!;
    return [Math.min(...src.coordinates!.map((c) => c[0])), Math.max(...src.coordinates!.map((c) => c[0]))];
  })) as number[];
  const pad = (e - w) * 0.08;
  expect(x0).toBeGreaterThan(w - pad);
  expect(x1).toBeLessThan(e + pad);
});
