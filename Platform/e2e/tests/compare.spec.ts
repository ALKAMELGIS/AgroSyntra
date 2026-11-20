import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

/** Tablets and phones: the field opens as a sheet peeking at the bottom; open it fully. */
async function openSheet(page: import("@playwright/test").Page) {
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(600); // the sheet settles
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) {
    await handle.click(); await page.waitForTimeout(500);
  }
}

async function openCompare(page: import("@playwright/test").Page, ar = false) {
  await login(page);
  if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
  const id = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } });
    const j = await r.json();
    return ((Array.isArray(j) ? j : j.items).find((x: { name: string }) => x.name === "Olive block A") ?? (Array.isArray(j) ? j : j.items)[0]).id as string;
  });
  await page.goto(`${APP}/fields/${id}`);
  // tablets and phones: the field opens as a sheet peeking at the bottom; open it fully
  await openSheet(page);
  await page.getByRole("tab", { name: ar ? "تحليل الإنتاج" : "Yield analysis" }).click();
  await page.getByRole("button", { name: ar ? "المقارنة والاتجاهات" : "Compare & trends" }).click();
}

test("compare: each side picks its own index and date; linked by default, two indices when unlinked; change view needs one index", async ({ page }, info) => {
  const errors = collectErrors(page);
  await openCompare(page);
  const sides = page.locator(".cmp-side");
  await expect(sides).toHaveCount(2);
  await expect(page.locator(".swipe")).toBeVisible();
  // linked: picking NDMI on one side changes both
  await sides.first().locator(".cmp-pill").first().click();
  await page.locator(".cmp-pop").getByRole("menuitemradio", { name: /NDMI/ }).click();
  await expect(sides.nth(0).locator(".cmp-pill").first()).toContainText("NDMI");
  await expect(sides.nth(1).locator(".cmp-pill").first()).toContainText("NDMI");
  // unlinked: two indices, the change view is disabled
  await page.locator(".cmp-link").click();
  await expect(page.locator(".cmp-link")).toHaveAttribute("aria-pressed", "false");
  await sides.nth(1).locator(".cmp-pill").first().click();
  await page.locator(".cmp-pop").getByRole("menuitemradio", { name: /^NDVI/ }).click();
  await expect(sides.nth(0).locator(".cmp-pill").first()).toContainText("NDMI");
  await expect(sides.nth(1).locator(".cmp-pill").first()).toContainText("NDVI");
  await expect(page.getByRole("button", { name: "Change" })).toBeDisabled();
  // a date from the list
  await sides.nth(0).locator(".cmp-pill").nth(1).click();
  const dates = page.locator(".cmp-pop .cmp-dates button");
  expect(await dates.count()).toBeGreaterThan(0);
  await dates.last().click();
  await expect(page.locator(".cmp-pop")).toHaveCount(0);
  await page.getByRole("button", { name: "Side by side" }).click();
  await expect(page.locator(".swipe--side")).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `test-results/compare-${info.project.name}.png`, fullPage: false });
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
});

test("compare in Arabic: the right side's controls are on the right; change map with one index", async ({ page }, info) => {
  await openCompare(page, true);
  const sides = page.locator(".cmp-side");
  await expect(sides.first()).toContainText("الجانب الأيمن");
  const [a, b] = [await sides.nth(0).boundingBox(), await sides.nth(1).boundingBox()];
  if (info.project.name === "desktop") expect(a!.x).toBeGreaterThan(b!.x);
  await page.getByRole("button", { name: "الفرق" }).click();
  await expect(page.locator(".swipe--single")).toBeVisible();
  await expect(page.locator(".swipe-label")).toContainText("التغيّر في NDVI");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `test-results/compare-ar-${info.project.name}.png`, fullPage: false });
  await expectNoHorizontalScroll(page);
});

test("satellite date: the calendar sits inside the window above everything, says today / latest / next pass, and Back to latest returns", async ({ page }) => {
  await login(page);
  await page.locator(".wx-row").filter({ hasText: "Olive block A" }).first().click();
  await openSheet(page);
  const date = page.locator(".dd-date");
  await date.scrollIntoViewIfNeeded();
  await date.click();
  const pop = page.locator(".dp-pop");
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("Today");
  await expect(pop).toContainText("Latest image");
  await expect(pop).toContainText("Next pass expected");
  const box = (await pop.boundingBox())!, vp = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1); expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
  // nothing covers the calendar's middle
  const top = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return !!el?.closest(".dp-pop"); }, [box.x + box.width / 2, box.y + box.height / 2]);
  expect(top).toBe(true);
  // an older marked day → historical, then back
  const days = pop.locator(".cal-day.mark:not(.sel):not(.mark--soft)");
  if (await days.count()) {
    await days.first().click();
    await expect(page.locator(".dd-back")).toBeVisible();
    await page.locator(".dd-back").click();
    await expect(page.locator(".dd-back")).toHaveCount(0);
    await expect(page.locator(".dd-live")).toBeVisible();
  }
});
