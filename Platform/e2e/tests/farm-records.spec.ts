import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

async function fieldId(page: Page) {
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return Array.isArray(j) ? j : j.items;
  });
  return (fields.find((x: { name: string }) => x.name === "Pivot 2") ?? fields[0]).id as string;
}

for (const ar of [false, true]) {
  test(`one-tap log and farm records (${ar ? "AR" : "EN"}): irrigation and a spray, then the reports`, async ({ page }) => {
    test.setTimeout(150_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    const id = await fieldId(page);
    await page.goto(`${APP}/fields/${id}`);
    const h = page.locator(".fdx-handle:visible");
    await page.locator(".sg-log").first().waitFor({ state: "attached", timeout: 30_000 });
    if (await h.count()) await h.first().click();
    // irrigation: one tile, one number, save
    await page.locator(".sg-log").first().evaluate((e: HTMLElement) => e.click());
    await page.locator(".ql-kind--irrigation").click();
    await page.locator(".ql-amt input").fill("22");
    await page.getByRole("dialog").getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
    await expect(page.locator(".ql-grid, .ql-form")).toHaveCount(0);
    // a spray needs its product; the waiting period sets the harvest date
    await page.locator(".sg-log").first().evaluate((e: HTMLElement) => e.click());
    await page.locator(".ql-kind--spraying").click();
    const save = page.getByRole("dialog").getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    await page.locator(".ql-amt input").fill("0.8");
    await expect(save).toBeDisabled();
    await page.locator(".ql-form input").first().fill("Fungicide X");
    await page.locator(".ql-form input[type=number]").nth(1).fill("14");
    await save.click();
    await expect(page.locator(".ql-form")).toHaveCount(0);

    // Data > Reports: the records card shows both, and the PDFs download
    await page.getByRole("tab", { name: ar ? /^البيانات$/ : /^Data$/, includeHidden: true }).first().evaluate((e: HTMLElement) => e.click());
    await page.locator(".fp-tile", { hasText: ar ? "التقارير" : "Reports" }).first().evaluate((e: HTMLElement) => e.click());
    const card = page.locator(".frc");
    await expect(card.locator(".frc-big").first()).toBeVisible({ timeout: 40_000 });
    await expect(card.locator(".frc-item").nth(1).locator(".frc-list li").first()).toContainText("Fungicide X");
    await expect(card.locator(".frc-item").nth(1).locator(".frc-big")).toHaveClass(/is-watch/);
    for (const i of [0, 1]) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), card.locator(".frc-item").nth(i).getByRole("button", { name: "PDF" }).click()]);
      expect(dl.suggestedFilename()).toMatch(i ? /spray-record\.pdf$/ : /water-use\.pdf$/);
    }
    await expectNoHorizontalScroll(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/records-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
  });
}
