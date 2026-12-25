import { expect, test } from "@playwright/test";
import { login } from "./helpers";

type M = { getStyle: () => { sources: Record<string, unknown> } };
const api = (page: import("@playwright/test").Page, path: string) => page.evaluate(async (path) => {
  const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
  return (await fetch(`/api/v1${path}`, { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
}, path);

test("each field keeps its own view: it opens with it and the farm map draws it that way, others unchanged", async ({ page }) => {
  await login(page);
  const fields = await api(page, "/fields");
  const list = Array.isArray(fields) ? fields : fields.items;
  const p1 = list.find((x: { name: string }) => x.name === "Pivot 1");
  const obs = await api(page, `/fields/${p1.id}/observations?indices=all`);
  const scene = obs.find((o: { scene_id: string }) => o.scene_id).scene_id;
  // the farm map shows every field in the farm index by default: no field drawn its own way
  await page.evaluate(([id, scene]) => localStorage.setItem("ags.fieldView.v1", JSON.stringify({ [id]: { index: "ndre", scene_id: scene, date: "2026-12-01", contrast: false } })), [p1.id, scene]);
  await page.reload();
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => Object.keys((window as unknown as { __agsMap?: M }).__agsMap?.getStyle().sources ?? {}).filter((k) => k.startsWith("fview-")).length)).toBe(0);
  // "Each field its own index": Pivot 1 is drawn with its own view
  await page.evaluate(() => { const f = JSON.parse(localStorage.getItem("ags.ws.fill.v6") ?? "{}"); localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false, ...f, mode: "own" })); });
  await page.reload();
  // the farm map draws Pivot 1 with its own view, over the farm fill, and says so on its label
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as { __agsMap?: M }).__agsMap?.getStyle().sources ?? {}).filter((k) => k.startsWith("fview-")).length), { timeout: 20000 }).toBe(1);
  await expect(page.getByText(/^NDRE · /).first()).toBeVisible();
  // opening Pivot 1 restores NDRE; another field opens on its own default (NDVI)
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("ags.fieldView.v1") ?? "{}")), { timeout: 10000 })
    .toMatchObject({ [p1.id]: { index: "ndre" } });
  await expect(page.locator(".fmc-chip, .lpt-pill, [data-index]").filter({ hasText: "NDRE" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByText("Pivot 2", { exact: true }).first().click();
  await page.waitForTimeout(1500);
  const views = await page.evaluate(() => JSON.parse(localStorage.getItem("ags.fieldView.v1") ?? "{}"));
  expect(views[p1.id].index).toBe("ndre");
  const p2 = list.find((x: { name: string }) => x.name === "Pivot 2");
  expect(views[p2.id]?.index ?? "ndvi").toBe("ndvi");
});
