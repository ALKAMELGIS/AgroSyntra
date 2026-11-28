import { expect, test, type Page } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Removes the field left behind by the greenhouse (the greenhouse profile itself is removed in the test). */
async function deleteField(page: Page, id: string) {
  await page.evaluate(async (fid) => {
    const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
    const s = raw ? JSON.parse(raw) : null;
    await fetch(`/api/v1/fields/${fid}`, { method: "DELETE", headers: s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {} });
  }, id);
}

// Greenhouse registry: register one drawn from its size, its page (overview · profile · files), edit, attach a photo, remove.
for (const lang of ["en", "ar"] as const) {
  test(`greenhouses: register, page, edit, files (${lang})`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const ar = lang === "ar";
    const T = (en: string, a: string) => (ar ? a : en);
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${APP}/greenhouses`);
    const panel = page.locator(".wx-explorer.gh-panel");
    await expect(panel).toBeVisible({ timeout: 30000 });
    await expect(page.locator(".wx-modes").getByRole("link", { name: T("Houses", "البيوت") })).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalScroll(page);

    const code = `E2E-${lang}-${info.project.name}-${Date.now() % 100000}`;
    await panel.getByRole("button", { name: T("Register", "تسجيل"), exact: true }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.locator('input[name="name"]').fill(`Test house ${lang}`);
    await dlg.locator('input[name="code"]').fill(code);
    await dlg.locator('input[name="length_m"]').fill("60");
    await dlg.locator('input[name="width_m"]').fill("40");
    await dlg.locator('input[name="plants"]').fill("4800");
    await dlg.locator('input[name="cultivated_m2"]').fill("2000");
    await dlg.getByRole("button", { name: T("Drip irrigation", "ري بالتنقيط") }).click();
    await expect(dlg).toContainText(T("Drawn area 2,400 m²", "المساحة المرسومة 2,400"));
    await dlg.getByRole("button", { name: T("Register", "تسجيل"), exact: true }).click();
    await expect(dlg).toBeHidden();

    // its page: overview figures from the profile
    await page.waitForURL(/\/greenhouses\/[0-9a-f-]{36}/);
    const fieldId = page.url().split("/").pop()!.split("?")[0];
    const gh = page.locator(".gh-page");
    await expect(gh.locator(".fdx-title")).toContainText(code);
    const kpis = gh.locator(".gh-kpis");
    await expect(kpis).toContainText("2,400");
    await expect(kpis).toContainText("4,800");
    await expect(kpis).toContainText("2.4"); // 4800 plants / 2000 m²
    await expect(gh.locator(".gh-card").filter({ hasText: T("Infrastructure", "البنية التحتية") })).toContainText(T("Drip irrigation", "ري بالتنقيط"));
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/gh-${lang}-${info.project.name}.png` });

    // edit: status → maintenance
    // Edit sits in the header on wide screens and in the ⋯ menu at every width
    await gh.getByRole("button", { name: T("More actions", "إجراءات أخرى") }).click();
    await page.getByRole("menuitem", { name: T("Edit", "تعديل"), exact: true }).click();
    await page.getByRole("dialog").locator('select[name="status"]').selectOption("maintenance");
    await page.getByRole("dialog").getByRole("button", { name: T("Save", "حفظ"), exact: true }).click();
    await expect(gh.locator(".fdx-meta")).toContainText(T("Maintenance", "صيانة"));

    // profile tab
    await gh.getByRole("tab", { name: T("Profile", "الملف"), exact: true }).click();
    await expect(gh.locator(".gh-facts").first()).toContainText(code);

    // files: upload a photo, it is listed with its caption, then deleted
    await gh.getByRole("tab", { name: T("Files", "الملفات") }).click();
    await gh.getByLabel(T("Caption", "وصف")).fill("Roof after the storm");
    await gh.getByTestId("gh-file-input").setInputFiles({ name: "roof.png", mimeType: "image/png", buffer: PNG });
    const item = gh.locator(".gh-file").filter({ hasText: "Roof after the storm" });
    await expect(item).toBeVisible();
    await expect(item.locator("img")).toBeVisible();
    await expect(gh.getByRole("tab", { name: T("Files · 1", "الملفات · 1") })).toBeVisible();
    await item.getByRole("button", { name: T("Delete roof.png", "حذف roof.png") }).click();
    await page.getByRole("dialog").getByRole("button", { name: T("Delete", "حذف"), exact: true }).click();
    await expect(item).toBeHidden();

    // back to the list: the greenhouse is there; then removed (the field stays and is cleaned up)
    await gh.getByRole("button", { name: T("Close greenhouse", "إغلاق البيت") }).click();
    await expect(page).toHaveURL(/\/greenhouses$/);
    const row = panel.locator(".gh-item").filter({ hasText: code });
    await expect(row).toBeVisible();
    await row.click();
    await gh.getByRole("button", { name: T("More actions", "إجراءات أخرى") }).click();
    await page.getByRole("menuitem", { name: T("Remove greenhouse", "إزالة البيت المحمي") }).click();
    await page.getByRole("dialog").getByRole("button", { name: T("Remove", "إزالة"), exact: true }).click();
    await expect(page).toHaveURL(/\/greenhouses$/);
    await expect(panel.locator(".gh-item").filter({ hasText: code })).toHaveCount(0);
    await deleteField(page, fieldId);
    expect(errors).toEqual([]);
  });
}
