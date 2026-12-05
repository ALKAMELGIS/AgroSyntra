import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

async function openStatus(page: Page, ar = false) {
  await login(page);
  if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } });
    const j = await r.json();
    return Array.isArray(j) ? j : j.items;
  });
  const f = fields.find((x: { name: string }) => x.name === "Pivot 1") ?? fields[0];
  await page.goto(`${APP}/fields/${f.id}`);
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
  await expect(page.locator(".sg")).toBeVisible({ timeout: 20_000 });
}

async function expectApart(page: Page, sel: string) {
  const boxes = await page.locator(sel).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null)
    .map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    const overlap = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
    expect(overlap, `${sel} #${i} overlaps #${j}`).toBe(false);
  }
}

for (const ar of [false, true]) {
  test(`status gauges (${ar ? "AR" : "EN"}): four readings, each a figure on a bar that says why, the actions at the end; nothing overlaps`, async ({ page }) => {
    await openStatus(page, ar);
    const cards = page.locator(".sg-card");
    await expect(cards).toHaveCount(4);
    for (const label of ar ? ["ماء التربة", "NDVI", "المعدل المتغير", "الطقس الآن"] : ["Soil water", "NDVI", "VRA potential", "Weather now"]) {
      await expect(page.locator(".sg-label", { hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
    }
    // each reading has its icon and its bar
    for (const kind of ["soil", "ndvi", "vra", "sky"]) await expect(page.locator(`.sg-icon[data-kind="${kind}"]`)).toHaveCount(1);
    await expect(page.locator('.sg-icon[data-kind="vra"]')).toHaveAttribute("data-zones", /^[1-3]$/, { timeout: 20_000 });
    await expect(page.locator('.sg-icon[data-kind="sky"]')).toHaveAttribute("data-sky", /^(sun|cloud|rain|wind)$/);
    await expect(page.locator(".sg-card .sg-bar")).toHaveCount(4);
    await expect(page.locator(".sg-bar--hours i")).toHaveCount(14);
    await expect(page.locator(".sg-add, .sg-crop")).toHaveCount(1);
    await expect(page.locator(".fv")).toHaveCount(0); // the old sentence banner is gone
    await expectApart(page, ".sg-card");
    await expectApart(page, ".sg-side button");
    for (const card of await page.locator(".sg-main").all()) expect(await card.evaluate((e) => e.scrollWidth - e.clientWidth), "reading spills").toBeLessThanOrEqual(1);
    // compact: the readings in one row on a wide screen, never taller than the readings two by two plus the actions
    const h = await page.locator(".sg").evaluate((e) => e.getBoundingClientRect().height);
    expect(h).toBeLessThanOrEqual(page.viewportSize()!.width >= 1100 ? 170 : 280);
    // the actions answer by name even when only their icon shows
    await expect(page.getByRole("button", { name: ar ? "اسأل عن هذا الحقل" : "Ask about this field" })).toBeVisible();
    await expectNoHorizontalScroll(page);
    if (process.env.SHOT) await page.locator(".sg").screenshot({ path: `${process.env.SHOT}/${test.info().project.name}-${ar ? "ar" : "en"}.png` });
    // VRA opens its explanation; soil water opens the Irrigation page
    await page.locator(".sg-main").nth(2).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator(".sg-main").first().click();
    await expect(page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/ })).toHaveAttribute("aria-selected", "true");
  });
}
