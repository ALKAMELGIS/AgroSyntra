import { expect, test, type Page } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

/** Google is not reachable from the test server: the key check is played back here (the real call is tested in pytest). */
async function fakeKeyCheck(page: Page) {
  await page.route("**/api/v1/admin/assistant/test", (route) => route.fulfill({ json: { ok: true, ms: 1240, models: ["gemini-flash-latest", "gemini-pro-latest", "gemini-flash-lite-latest"] } }));
}

for (const ar of [false, true]) {
  test(`admin (${ar ? "AR" : "EN"}): the AI assistant takes a Gemini key, tests it, picks a model from its list and saves; the fallback order shows`, async ({ page }, info) => {
    const errors = collectErrors(page);
    await login(page);
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem("ags.session") ?? "null"));
    const me = await page.request.get(`${APP}/api/v1/admin/assistant`, { headers: { Authorization: `Bearer ${s.access_token}` } });
    test.skip(me.status() === 403, "the demo account is not the platform owner");
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    await fakeKeyCheck(page);
    await page.goto(`${APP}/admin/settings`);
    const card = page.locator(".asst-admin");
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".aa-prov")).toHaveCount(3);
    await card.locator(".aa-prov").nth(2).click();
    await expect(card.locator(".aa-prov").nth(2)).toHaveAttribute("aria-checked", "true");
    await card.locator('input[type="password"]').fill("test-gemini-key");
    await card.getByRole("button", { name: ar ? "اختبر المفتاح واعرض النماذج" : "Test the key and list models" }).click();
    await expect(card.locator(".aa-ok")).toBeVisible();
    await expect(card.locator(".aa-model")).toHaveCount(3);
    await card.locator(".aa-model").nth(1).click();
    await expect(card.locator('input[list="aa-models"]')).toHaveValue("gemini-pro-latest");
    await expect(card.locator(".aa-note")).toBeVisible();
    await expectNoHorizontalScroll(page);
    if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/admin-ai-${info.project.name}-${ar ? "ar" : "en"}.png` });
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/v1/admin/assistant") && r.request().method() === "PUT");
    await card.getByRole("button", { name: ar ? "حفظ" : "Save" }).click();
    const body = await (await saved).json();
    expect(body.provider).toBe("gemini");
    expect(body.providers.gemini).toMatchObject({ has_secret: true, model: "gemini-pro-latest" });
    await expect(card.locator(".aa-order li").first()).toContainText("Gemini");
    await expect(card.locator(".aa-prov").nth(2).locator(".aa-saved")).toBeVisible();
    // back to the built-in advisor, the test key removed
    await card.getByRole("button", { name: ar ? "احذف هذا المفتاح" : "Remove this key" }).click();
    await expect(card.locator(".aa-order li")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}
