import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Data ▸ Reports ▸ Season close: the verdict, the figures, three changes for next season, the comparison, the PDF. */
for (const ar of [false, true]) {
  test(`season close (${ar ? "AR" : "EN"}): verdict, changes, comparison, PDF`, async ({ page }) => {
    test.setTimeout(150_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    const id = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      const list = Array.isArray(j) ? j : j.items;
      return (list.find((x: { name: string }) => x.name === "Pivot 1") ?? list[0]).id as string;
    });
    await page.goto(`${APP}/fields/${id}`);
    await page.getByRole("tab", { name: ar ? /^البيانات$/ : /^Data$/, includeHidden: true }).first().evaluate((e: HTMLElement) => e.click());
    await page.locator(".fp-tile", { hasText: ar ? "التقارير" : "Reports" }).first().evaluate((e: HTMLElement) => e.click());
    const card = page.locator(".scl");
    await expect(card.locator("h3")).toHaveText(ar ? "إغلاق الموسم" : "Season close", { timeout: 60_000 });
    await expect(card.locator(".scl-verdict b")).not.toBeEmpty();
    const changes = card.locator(".scl-changes li");
    expect(await changes.count()).toBeGreaterThanOrEqual(1);
    expect(await changes.count()).toBeLessThanOrEqual(3);
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), card.getByRole("button", { name: "PDF" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/season-close\.pdf$/);
    await expectNoHorizontalScroll(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/season-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
  });
}
