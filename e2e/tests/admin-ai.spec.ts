import { expect, test, type Page } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

const ENV_CFG = { source: "env", provider: "gemini", model: "gemini-flash-latest", configured: true, has_secret: true, chain: ["gemini", "anthropic"],
  providers: { gemini: { has_secret: true, model: "gemini-flash-latest", label: "Gemini" }, anthropic: { has_secret: true, model: "claude-sonnet-5-5", label: "Claude" } } };

/** The keys live in the server's .env (the QA server has none), and Google is not reachable here: both are played back. */
async function fakeEnv(page: Page) {
  await page.route("**/api/v1/admin/assistant", (route) => route.request().method() === "GET" ? route.fulfill({ json: ENV_CFG }) : route.continue());
  await page.route("**/api/v1/admin/assistant/test", (route) => route.fulfill({ json: { ok: true, ms: 1240, models: ["gemini-flash-latest", "gemini-pro-latest", "gemini-flash-lite-latest"] } }));
}

for (const ar of [false, true]) {
  test(`admin (${ar ? "AR" : "EN"}): the AI assistant shows the model set in .env, no key field; the connection test lists the models; the fallback order shows`, async ({ page }, info) => {
    const errors = collectErrors(page);
    await login(page);
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem("ags.session") ?? "null"));
    const me = await page.request.get(`${APP}/api/v1/admin/assistant`, { headers: { Authorization: `Bearer ${s.access_token}` } });
    test.skip(me.status() === 403, "the demo account is not the platform owner");
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    // without keys in .env: the built-in advisor, and how to turn the AI on
    await page.goto(`${APP}/admin/settings`);
    const card = page.locator(".asst-admin");
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".aa-note")).toContainText("GEMINI_API_KEY");
    await expect(card.locator("input")).toHaveCount(0);
    // with Gemini and Claude keys in .env
    await fakeEnv(page);
    await page.reload();
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".aa-now")).toContainText("Gemini · gemini-flash-latest");
    await expect(card.locator(".aa-now")).toContainText("server .env");
    await expect(card.locator('input, select, [type="password"]')).toHaveCount(0);
    await expect(card.locator(".aa-order li")).toHaveCount(3);
    await card.getByRole("button", { name: ar ? "اختبر الاتصال" : "Test the connection" }).click();
    await expect(card.locator(".aa-ok")).toBeVisible();
    await card.locator(".aa-list summary").click();
    await expect(card.locator(".aa-model")).toHaveCount(3);
    await expect(card.locator(".aa-model.on")).toHaveText("gemini-flash-latest");
    await expectNoHorizontalScroll(page);
    if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/admin-ai-${info.project.name}-${ar ? "ar" : "en"}.png` });
    expect(errors).toEqual([]);
  });
}
