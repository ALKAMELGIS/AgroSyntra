import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// Locations: every field by Location ID with its trend and what needs attention; search, filter, Excel, open the field.
for (const lang of ["en", "ar"] as const) {
  test(`locations page (${lang})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const T = (en: string, ar: string) => (lang === "ar" ? ar : en);
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${APP}/locations`);
    const table = page.locator(".lc-table");
    await expect(table.locator("tbody tr").first().locator(".lc-loc")).toHaveText(/^LOC-\d{4,}$/, { timeout: 30000 });
    const n = await table.locator("tbody tr").count();
    expect(n).toBeGreaterThan(1);
    await expectNoHorizontalScroll(page);
    // search by Location ID
    const first = (await table.locator("tbody tr .lc-loc").first().textContent())!;
    await page.getByLabel(T("Search locations", "ابحث في المواقع")).fill(first);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.getByLabel(T("Search locations", "ابحث في المواقع")).fill("");
    // only the places that need attention: each of them shows its reasons
    await page.getByRole("button", { name: T("Needs attention only", "ما يحتاج انتباهاً فقط") }).click();
    const rows = table.locator("tbody tr.is-attn");
    const k = await rows.count();
    expect(await table.locator("tbody tr").count()).toBe(Math.max(k, 1));
    if (k) await expect(rows.first().locator(".lc-tag").first()).toBeVisible();
    await page.getByRole("button", { name: T("Needs attention only", "ما يحتاج انتباهاً فقط") }).click();
    // Excel
    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: "Excel" }).click();
    expect((await dl).suggestedFilename()).toBe("locations.xlsx");
    await page.screenshot({ path: `test-results/locations-${lang}-${info.project.name}.png` });
    // open a field from its row
    await table.locator("tbody tr").first().locator(".lc-map").click();
    await expect(page).toHaveURL(/\/fields\/[0-9a-f-]{36}/);
    expect(errors).toEqual([]);
  });
}
