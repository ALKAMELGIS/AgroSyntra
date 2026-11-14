import { expect, test } from "@playwright/test";
import { APP, SITE, expectNoHorizontalScroll, login } from "./helpers";

for (const lang of ["en", "ar"] as const) {
  test(`legal pages read well and link to each other (${lang})`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${SITE}/privacy`);
    await expect(page.locator("h1")).toHaveText(lang === "ar" ? "سياسة الخصوصية" : "Privacy policy");
    await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    await expect(page.locator(".legal-draft")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.locator(".legal-foot a").nth(1).click();
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.locator("h1")).toHaveText(lang === "ar" ? "شروط الخدمة" : "Terms of service");
    await page.goto(SITE);
    await expect(page.locator(".footer-legal a")).toHaveCount(3);
  });
}

test("sign-up says what the user agrees to, with working links", async ({ page }) => {
  await page.goto(`${APP}/register`);
  const line = page.locator(".auth-legal");
  await expect(line).toBeVisible();
  await expect(line.getByRole("link", { name: "Terms of service" })).toHaveAttribute("href", /\/terms$/);
  await expect(line.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", /\/privacy$/);
});

test("the map credits Copernicus Sentinel data", async ({ page }) => {
  await login(page);
  const attrib = page.locator(".maplibregl-ctrl-attrib-inner").first();
  await expect(attrib).toContainText("Contains modified Copernicus Sentinel data", { timeout: 20_000 });
});

test("browser errors reach Admin → Errors", async ({ page, request }) => {
  const msg = `e2e probe ${Date.now()}`;
  const r = await request.post(`${APP}/api/v1/client-errors`, { data: { kind: "ProbeError", message: msg, url: `${APP}/fields?x=1` } });
  expect(r.status()).toBe(204);
  await login(page);
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem("ags.session") ?? "null"));
  const list = await request.get(`${APP}/api/v1/admin/errors?source=browser`, { headers: { Authorization: `Bearer ${s.access_token}` } });
  test.skip(list.status() === 403, "the demo account is not the platform owner");
  expect((await list.json()).items.some((e: { message: string }) => e.message === msg)).toBe(true);
  await page.goto(`${APP}/admin/errors`);
  await expect(page.getByRole("heading", { name: "Errors" })).toBeVisible();
  await expect(page.getByText(msg)).toBeVisible();
});
