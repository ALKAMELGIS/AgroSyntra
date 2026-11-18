import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Pivot 1's Data page, Reports view, where the weather report card lives. */
async function openReports(page: Page, ar: boolean) {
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
  await page.getByRole("tab", { name: ar ? /^البيانات$/ : /^Data$/ }).first().evaluate((e: HTMLElement) => e.click());
  await page.locator(".fp-tile", { hasText: ar ? "التقارير" : "Reports" }).first().evaluate((e: HTMLElement) => e.click());
  await expect(page.locator(".wr")).toBeVisible({ timeout: 20_000 });
}

for (const ar of [false, true]) {
  for (const phone of [false, true]) {
    test(`weather report (${ar ? "AR" : "EN"}${phone ? ", phone" : ""}): period, elements, format, download`, async ({ page }) => {
      test.setTimeout(120_000);
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      await openReports(page, ar);
      const card = page.locator(".wr");
      await expect(card.locator("h3")).toHaveText(ar ? "تقرير الطقس" : "Weather report");
      // the essentials are picked; one more and none
      const els = card.locator(".wr-el");
      expect(await els.count()).toBeGreaterThanOrEqual(12);
      await expect(card.locator(".wr-el.is-on")).toHaveCount(7);
      await card.locator(".wr-el", { hasText: ar ? "رطوبة التربة" : "Soil moisture" }).click();
      await expect(card.locator(".wr-el.is-on")).toHaveCount(8);
      await card.locator(".wr-quick button").nth(2).click();
      await expect(card.locator(".wr-actions button").first()).toBeDisabled();
      await card.locator(".wr-quick button").first().click();
      await expect(card.locator(".wr-actions button").first()).toBeEnabled();
      await expectNoHorizontalScroll(page);
      // Word in the other language, downloaded
      await card.locator(".sr-fmt").nth(1).click();
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), card.locator(".wr-actions button").first().click()]);
      expect(dl.suggestedFilename()).toMatch(/weather-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.docx$/);
    });
  }
}
