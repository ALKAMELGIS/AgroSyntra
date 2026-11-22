import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** Pivot 1's Data page, Reports view: the weekly field brief opens first. */
async function openReports(page: Page, ar: boolean) {
  await login(page);
  await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return Array.isArray(j) ? j : j.items;
  });
  const f = fields.find((x: { name: string }) => x.name === "Pivot 1") ?? fields[0];
  await page.goto(`${APP}/fields/${f.id}`);
  await page.getByRole("tab", { name: ar ? /^البيانات$/ : /^Data$/, includeHidden: true }).first().evaluate((e: HTMLElement) => e.click());
  await page.locator(".fp-tile", { hasText: ar ? "التقارير" : "Reports" }).first().evaluate((e: HTMLElement) => e.click());
}

for (const ar of [false, true]) {
  test(`weekly field brief (${ar ? "AR" : "EN"}): verdict, tasks, the field now, next 7 days, files`, async ({ page }) => {
    test.setTimeout(150_000);
    await openReports(page, ar);
    const card = page.locator(".wbf");
    await expect(card.locator(".wbf-verdict")).toBeVisible({ timeout: 40_000 });
    await expect(card.locator("h3")).toHaveText(ar ? "الموجز الأسبوعي للحقل" : "Weekly field brief");
    expect(await card.locator(".wbf-tasks li").count()).toBeGreaterThan(0);
    await expect(card.locator(".wbf-n").first()).toHaveText("1");
    expect(await card.locator(".wbf-tiles > div").count()).toBeGreaterThanOrEqual(2);
    // the brief follows its own language switch, whatever the app's language
    await card.locator(".wbf-lang button", { hasText: ar ? "EN" : "عربي" }).click();
    await expect(card.locator("h3")).toHaveText(ar ? "Weekly field brief" : "الموجز الأسبوعي للحقل", { timeout: 30_000 });
    await expect(card).toHaveAttribute("dir", ar ? "ltr" : "rtl");
    await card.locator(".wbf-lang button", { hasText: ar ? "عربي" : "EN" }).click();
    await expect(card.locator("h3")).toHaveText(ar ? "الموجز الأسبوعي للحقل" : "Weekly field brief", { timeout: 30_000 });
    // the PDF downloads
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), card.getByRole("button", { name: "PDF" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/weekly-brief\.pdf$/);
    await expectNoHorizontalScroll(page);
    // maps of the same indices and the zone table, when the field has clear images and zones
    const maps = card.locator(".rpm-maps figure");
    if (await maps.count()) await expect(maps.first().locator("img")).toBeVisible({ timeout: 20_000 });
    const zones = card.locator(".rpm-t tbody tr");
    if (await zones.count()) {
      const box = await card.boundingBox(), t = await card.locator(".rpm-zones").boundingBox();
      expect(t!.x + t!.width).toBeLessThanOrEqual(box!.x + box!.width + 1); // the table stays inside the card
    }
    test.info().annotations.push({ type: "maps", description: `${await maps.count()} maps, ${await zones.count()} zones` });
    await card.locator(".wbf-tasks").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/brief-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
    if (await maps.count()) {
      await card.locator(".rpm").first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/brief-maps-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
    }
  });
}
