import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** The Advisor acts: a report asked for in words comes back ready to download, and a record asked for in words waits
    for the user's Confirm before it is saved (built-in advisor, no AI service needed). */
for (const ar of [false, true]) {
  test(`advisor actions (${ar ? "AR" : "EN"}): a report to download, a record to confirm`, async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    await page.goto(`${APP}/assistant`);
    const input = page.locator(".asst-input textarea");
    await expect(input).toBeVisible({ timeout: 20_000 });

    await input.fill(ar ? "تقرير المزرعة لهذا الشهر pdf" : "This month's farm report as pdf");
    await input.press("Enter");
    const rep = page.locator(".adv-card").last().locator(".adv-files li");
    await expect(rep).toHaveCount(1, { timeout: 40_000 });
    await expect(rep.locator("b")).toHaveText(ar ? "تقرير المزرعة الشهري" : "Farm month");
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), rep.getByRole("button", { name: /PDF/ }).click()]);
    expect(dl.suggestedFilename()).toMatch(/\.pdf$/);

    const day = new Date().toISOString().slice(0, 10);
    await input.fill(ar ? "سجّل ري 7 مم لـ Pivot 1" : "Record 7 mm irrigation on Pivot 1");
    await input.press("Enter");
    const cmd = page.locator(".adv-card").last().locator(".adv-cmds li");
    await expect(cmd).toHaveCount(1, { timeout: 40_000 });
    await expect(cmd.locator(".adv-cmd-t")).toContainText("Pivot 1");
    await expect(cmd.locator(".adv-cmd-t")).toContainText(day);
    await cmd.getByRole("button", { name: ar ? "تأكيد" : "Confirm" }).click();
    await expect(cmd.locator(".adv-cmd-s.is-done")).toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalScroll(page);
    await page.locator(".adv-card").last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/advisor-actions-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
  });
}
