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
  test(`status gauges (${ar ? "AR" : "EN"}): four gauges with drawings, the field's own map in VRA, crop and actions beside; nothing overlaps`, async ({ page }) => {
    await openStatus(page, ar);
    const cards = page.locator(".sg-card");
    await expect(cards).toHaveCount(4);
    for (const label of ar ? ["ماء التربة", "NDVI", "المعدل المتغير", "الطقس الآن"] : ["Soil water", "NDVI", "VRA potential", "Weather now"]) {
      await expect(page.locator(".sg-label", { hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
    }
    // every gauge draws its arc, its end dot and a picture of its state
    for (const card of await cards.all()) expect(await card.locator(".sg-art path").count()).toBeGreaterThan(5);
    // the VRA gauge shows the field itself, from above
    await expect(page.locator(".sg-card").nth(2).locator("image")).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator(".sg-add, .sg-crop")).toHaveCount(1);
    await expect(page.locator(".fv")).toHaveCount(0); // the old sentence banner is gone
    await expectApart(page, ".sg-card");
    await expectApart(page, ".sg-side > button");
    for (const card of await page.locator(".sg-main").all()) expect(await card.evaluate((e) => e.scrollWidth - e.clientWidth), "gauge spills").toBeLessThanOrEqual(1);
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
