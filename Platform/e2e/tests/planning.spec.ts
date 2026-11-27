import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Planning: the season plan and the schedule (Gantt) share tabs with the crop rotation, in English and Arabic. */
for (const ar of [false, true]) {
  test(`season plan and schedule (${ar ? "AR" : "EN"})`, async ({ page }, info) => {
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    await page.goto(`${APP}/planning`);
    const tabs = page.locator(".pl-tabs");
    await expect(tabs.getByRole("link")).toHaveCount(3, { timeout: 30_000 });
    await expect(page.locator(".pl-kpis > div")).toHaveCount(4);
    await expect(page.locator(".pl-tr:not(.pl-th)").first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/plan-${ar ? "ar" : "en"}-${info.project.name}.png`, fullPage: true, animations: "disabled" });

    await page.locator(".pl-fields").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/plan-fields-${ar ? "ar" : "en"}-${info.project.name}.png` });
    await tabs.scrollIntoViewIfNeeded();
    await tabs.getByRole("link", { name: ar ? "جدول الأعمال" : "Schedule" }).click();
    await expect(page).toHaveURL(/planning\/schedule/);
    // phones get the agenda, wider screens the Gantt
    await expect(page.locator(info.project.name === "phone" ? ".pa-sum" : ".pl-grow.is-group, .pl-grow.is-empty").first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    // the chart fits the page in the season scale on wide screens; nothing in it is frozen
    if (info.project.name === "phone") {
      await expect(page.locator(".pa-sec li").first()).toBeVisible();
    } else {
      const w = await page.locator(".pl-gwrap").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(w).toBeLessThanOrEqual(2);
    }
    expect(await page.locator(".pl-gantt *").evaluateAll((els) => els.filter((e) => getComputedStyle(e).position === "sticky").length)).toBe(0);
    await page.screenshot({ path: `test-results/schedule-${ar ? "ar" : "en"}-${info.project.name}.png`, fullPage: true });
    if (info.project.name !== "phone") await page.getByRole("button", { name: ar ? "شهر" : "Month" }).click();
    await page.screenshot({ path: `test-results/schedule-month-${ar ? "ar" : "en"}-${info.project.name}.png` });

    await tabs.getByRole("link", { name: ar ? "الدورة الزراعية" : "Crop rotation" }).click();
    await expect(page).toHaveURL(/\/rotation$/);
    await expect(page.locator(".cr, .crm").first()).toBeVisible({ timeout: 30_000 });
  });
}
