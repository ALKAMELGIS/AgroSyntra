import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

async function api(page: Page, path: string, init?: { method?: string }) {
  return page.evaluate(async ({ path, init }) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch(`/api/v1${path}`, { method: init?.method ?? "GET", headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } });
    return { status: r.status, json: await r.json().catch(() => null) };
  }, { path, init });
}

/** A yield-monitor CSV over the field: low in the west, high in the east, uploaded as `crop`. */
async function uploadYield(page: Page, fieldId: string, bbox: number[], crop: string, harvested: string) {
  return page.evaluate(async ({ fieldId, bbox, crop, harvested }) => {
    const [w, s, e, n] = bbox;
    const rows = ["Longitude,Latitude,Yield,Speed"];
    for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
      const x = w + ((e - w) * i) / 60, y = s + ((n - s) * j) / 60;
      const v = 4.6 + 3 * (i / 60) + 0.4 * Math.sin(j / 5) + ((i * 7 + j * 13) % 10) / 40;
      rows.push(`${x.toFixed(7)},${y.toFixed(7)},${v.toFixed(2)},6.5`);
    }
    const ses = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const form = new FormData();
    form.append("file", new Blob([rows.join("\n")], { type: "text/csv" }), "harvest.csv");
    form.append("yield_column", "Yield");
    form.append("unit", "t/ha");
    form.append("speed_column", "Speed");
    form.append("crop", crop);
    form.append("harvested_on", harvested);
    form.append("set_season_yield", "false");
    form.append("name", `${crop} ${harvested.slice(0, 4)}`);
    const r = await fetch(`/api/v1/fields/${fieldId}/yield-maps`, { method: "POST", headers: { Authorization: `Bearer ${ses.access_token}`, "X-Org-Id": ses.org_id }, body: form });
    return { status: r.status, text: r.ok ? "" : await r.text() };
  }, { fieldId, bbox, crop, harvested });
}

/** Pivot 1 with two harvests (a Rhodes grass cut, newest, and a wheat harvest), opened on Yield analysis. */
async function openYield(page: Page, ar = false) {
  await login(page);
  if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
  const list = (await api(page, "/fields")).json;
  const fields = Array.isArray(list) ? list : list.items;
  const f = fields.find((x: { name: string }) => x.name === "Pivot 1") ?? fields[0];
  for (const m of (await api(page, `/fields/${f.id}/yield-maps`)).json as { id: string }[]) await api(page, `/yield-maps/${m.id}`, { method: "DELETE" });
  for (const [crop, day] of [["Wheat", "2026-04-22"], ["Rhodes grass", "2026-10-12"]]) {
    const r = await uploadYield(page, f.id, f.bbox, crop, day);
    expect(r.status, r.text).toBe(201);
  }
  await page.goto(`${APP}/fields/${f.id}`);
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
  await page.getByRole("tab", { name: ar ? /^تحليل الإنتاج$/ : /^Yield analysis$/ }).click();
  await expect(page.locator(".ylo-harvest")).toBeVisible({ timeout: 20_000 });
}

/** No two boxes overlap (labels under the loads, chips, toolbar buttons). */
async function expectApart(page: Page, sel: string) {
  const boxes = (await page.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    const overlap = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
    expect(overlap, `${sel} #${i} overlaps #${j}`).toBe(false);
  }
}

for (const ar of [false, true]) {
  test(`yield card (${ar ? "AR" : "EN"}): drawings follow the crop; a class shows where and how much; Undo and Default; unit weight`, async ({ page }) => {
    await openYield(page, ar);
    // newest harvest is the Rhodes grass cut: grass plants and golden bales
    await expect(page.locator(".ylo-avg")).toHaveAttribute("data-plant", "grass");
    await expect(page.locator(".ylo-harvest")).toHaveAttribute("data-load", "grass");
    await expect(page.locator(".ylo-tons button")).toHaveCount(5);
    await expect(page.locator(".ylo-chips button")).toHaveCount(5);
    await expect(page.locator(".ylo-unit")).toContainText(ar ? "بالة 25 كغ" : "bales of 25 kg");
    // tonnes per class add up to the total
    const total = Number((await page.locator(".ylo-harvest .ylo-big b").innerText()).replace(/[^\d.]/g, ""));
    const parts = await page.locator(".ylo-art-labels b").allInnerTexts();
    expect(Math.abs(parts.reduce((s, x) => s + Number(x.replace(/[^\d.]/g, "")), 0) - total)).toBeLessThanOrEqual(3);

    const undo = page.locator(".ylo-map .zvb-btn").filter({ hasText: ar ? "تراجع" : "Undo" });
    const def = page.locator(".ylo-map .zvb-btn").filter({ hasText: ar ? "الافتراضي" : "Default" });
    await expect(undo).toBeDisabled();
    await expect(def).toBeDisabled();
    // the strongest class: highlighted on the map with its area and side; both cards switch to it
    await page.locator(".ylo-tons button").first().click();
    await expect(page.locator(".ylo-tons button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".ylo-chips button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".zv-info")).toBeVisible();
    await expect(page.locator(".ylo-harvest .ylo-label")).toHaveText(ar ? "حصاد هذه الفئة" : "Harvest of this class");
    await expect(page.locator(".ylo-avg .ylo-chip")).toContainText(ar ? "عن متوسط الحقل" : "vs field average");
    await expect(page.locator(".ylo-avg .ylo-chip")).toHaveClass(/is-up/);
    // a plant picks another class; Undo goes back to the first choice, Default to the whole field
    await page.locator(".ylo-hit").first().click();
    await expect(page.locator(".ylo-hit").first()).toHaveAttribute("aria-pressed", "true");
    await undo.click();
    await expect(page.locator(".ylo-tons button").first()).toHaveAttribute("aria-pressed", "true");
    await page.locator(".ylo-map .zvb-modes button").nth(1).click();
    await def.click();
    await expect(page.locator(".zv-info")).toHaveCount(0);
    await expect(page.locator(".ylo-map .zvb-modes button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(def).toBeDisabled();
    // Default itself can be undone
    await expect(undo).toBeEnabled();
    // the weight of one unit is the farmer's
    await page.locator("button.ylo-unit").click();
    await page.locator("label.ylo-unit input").fill("40");
    await page.locator("label.ylo-unit input").press("Enter");
    await expect(page.locator(".ylo-unit")).toContainText(ar ? "بالة 40 كغ" : "bales of 40 kg");
    // the wheat harvest: ears of wheat and sacks
    await page.locator(".yl-chips button").filter({ hasText: "Wheat" }).click();
    await expect(page.locator(".ylo-harvest")).toHaveAttribute("data-load", "grain");
    await expect(page.locator(".ylo-avg")).toHaveAttribute("data-plant", "grain");
    await expect(page.locator(".ylo-unit")).toContainText(ar ? "كيس 50 كغ" : "sacks of 50 kg");
    // nothing overlaps or spills
    await expectApart(page, ".ylo-art-labels span");
    await expectApart(page, ".ylo-map .zvb > *");
    await expectApart(page, ".ylo-head > *");
    for (const card of await page.locator(".ylo-card").all()) {
      expect(await card.evaluate((e) => e.scrollWidth - e.clientWidth), "card spills sideways").toBeLessThanOrEqual(1);
    }
    await expectNoHorizontalScroll(page);
  });
}
