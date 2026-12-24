import { expect, test } from "@playwright/test";
import { login } from "./helpers";

type M = { queryRenderedFeatures: (o: unknown) => { properties: { kind: string; i?: number }; geometry: { coordinates: number[] } }[]; project: (c: number[]) => { x: number; y: number } };

test("a circle edits with four radius handles and its centre", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse editing on desktop");
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Edit boundary on map/ }).click();
  const bar = page.locator(".gis-drawbar");
  await expect(bar).toHaveAttribute("data-editing", "Editing Pivot 1");
  await expect(bar).not.toContainText("drag vertices");
  const at = (layer: string) => page.evaluate((layer) => {
    const m = (window as unknown as { __agsMap: M }).__agsMap;
    return m.queryRenderedFeatures({ layers: [layer] }).map((f) => ({ i: f.properties.i, ...m.project(f.geometry.coordinates) }));
  }, layer);
  await expect.poll(async () => (await at("edit-chandle")).length).toBe(4);
  expect(await at("edit-vertex")).toHaveLength(0);
  const box = (await page.locator(".gis-canvas canvas").boundingBox())!;
  const area = async () => Number(await bar.getAttribute("data-area"));
  const a0 = await area();
  // drag the east handle outwards: the radius grows, it stays a circle
  const east = (await at("edit-chandle")).find((h) => h.i === 0)!;
  const c0 = (await at("edit-ccenter"))[0];
  const r0 = east.x - c0.x;
  await page.mouse.move(box.x + east.x, box.y + east.y);
  await page.mouse.down();
  await page.mouse.move(box.x + east.x + r0 * 0.25, box.y + east.y, { steps: 6 });
  await expect(page.getByText(/^r [\d.,]+ (m|km) · [\d.,]+ ha$/)).toBeVisible();
  await page.mouse.up();
  await expect.poll(area).toBeGreaterThan(a0 * 1.4);
  expect(await at("edit-chandle")).toHaveLength(4);
  // drag the centre: the circle moves, its area stays
  const a1 = await area();
  const c1 = (await at("edit-ccenter"))[0];
  await page.mouse.move(box.x + c1.x, box.y + c1.y);
  await page.mouse.down();
  await page.mouse.move(box.x + c1.x + 60, box.y + c1.y + 30, { steps: 6 });
  await page.mouse.up();
  const c2 = (await at("edit-ccenter"))[0];
  expect(Math.abs(c2.x - c1.x - 60)).toBeLessThan(4);
  expect(await area()).toBeCloseTo(a1, 1);
  // one undo brings the centre back
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.abs((await at("edit-ccenter"))[0].x - c1.x)).toBeLessThan(4);
  await bar.getByRole("button", { name: "Cancel" }).click();
});
