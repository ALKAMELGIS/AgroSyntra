import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

for (const ar of [false, true]) {
  test(`farm month (${ar ? "AR" : "EN"}): fields ranked with a reason, the month in figures, PDF`, async ({ page }) => {
    test.setTimeout(150_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    await page.goto(`${APP}/analytics`);
    await page.getByRole("button", { name: ar ? "شهر المزرعة" : "Farm month" }).click();
    const body = page.locator(".fmm-body");
    await expect(body).toBeVisible({ timeout: 60_000 });
    const rows = body.locator(".fmm-rows li");
    expect(await rows.count()).toBeGreaterThan(0);
    await expect(body.locator(".fmm-kpis > div")).toHaveCount(4);
    await expect(rows.first().locator(".fmm-why")).not.toBeEmpty();
    // the most urgent field first: a red or amber dot never sits under a green one
    const order = await rows.evaluateAll((ls) => ls.map((l) => (l.className.includes("alert") ? 2 : l.className.includes("watch") ? 1 : 0)));
    expect(order).toEqual([...order].sort((a, b) => b - a));
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), page.getByRole("button", { name: "PDF" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/farm-month-\d{4}-\d{2}\.pdf$/);
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/month-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
  });
}
