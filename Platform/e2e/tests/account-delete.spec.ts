import { expect, test } from "@playwright/test";
import { APP, expectNoHorizontalScroll } from "./helpers";

/** Settings ▸ Password ▸ Delete account (asked for by the App Store and Google Play): a new account, so the demo farm is
 *  untouched. The button waits for the e-mail and the password; afterwards the account cannot sign in. */
for (const ar of [false, true]) {
  test(`delete account (${ar ? "AR" : "EN"})`, async ({ page }, info) => {
    const email = `del-${Date.now()}-${info.project.name}-${ar ? "ar" : "en"}@example.com`;
    const password = "delete-me-please-1";
    const reg = await page.request.post(`${APP}/api/v1/auth/register`, { data: { email, password, full_name: "Delete Test", org_name: "Delete farm" } });
    test.skip(reg.status() === 429, "sign-ups are rate limited per address; run again later");
    expect(reg.status()).toBe(201);
    const t = await reg.json();
    await page.addInitScript(([s, a]) => { localStorage.setItem("ags.session", s as string); localStorage.setItem("ags.lang", a ? "ar" : "en"); }, [JSON.stringify({ access_token: t.access_token, refresh_token: t.refresh_token }), ar] as const);
    await page.goto(`${APP}/settings?s=security`);
    const del = page.locator(".set-danger");
    await expect(del).toBeVisible({ timeout: 30_000 });
    await expect(del.getByRole("link", { name: ar ? "سياسة الخصوصية" : "Privacy policy" })).toHaveAttribute("href", /privacy$/);
    await expectNoHorizontalScroll(page);
    await del.getByRole("button", { name: ar ? "حذف الحساب" : "Delete account" }).click();
    const dlg = page.getByRole("dialog");
    const go = dlg.getByRole("button", { name: ar ? "احذف نهائياً" : "Delete for good" });
    await expect(go).toBeDisabled();
    await dlg.locator('input[type="email"]').fill(email);
    await expect(go).toBeDisabled();
    await dlg.locator('input[type="password"]').fill(password);
    await page.screenshot({ path: `test-results/account-delete-${ar ? "ar" : "en"}-${info.project.name}.png` });
    await go.click();
    await page.waitForURL((u) => !u.pathname.startsWith("/settings"), { timeout: 30_000 });
    const again = await page.request.post(`${APP}/api/v1/auth/login`, { data: { email, password } });
    expect(again.status()).toBeGreaterThanOrEqual(400);
  });
}
