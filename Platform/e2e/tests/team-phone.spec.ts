import { test, expect } from "@playwright/test";
import { APP } from "./helpers";
// The Team table fits a phone: a long address wraps, the Leave button stays on screen.
test("team table fits the phone", async ({ page, request }) => {
  const email = `t-${Date.now()}-a-rather-long-address@example.com`, pw = "Str0ng-pass-123";
  await request.post(`${APP}/api/v1/auth/register`, { data: { email, password: pw, org_name: "T Farm" } });
  await page.goto(`${APP}/login`); await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(pw);
  await page.getByRole("button", { name: /Login|دخول/ }).click(); await page.waitForURL(/dashboard/);
  await page.goto(`${APP}/team`); await page.locator(".table-wrap").first().waitFor();
  const over = await page.locator(".table-wrap").first().evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: /Leave|مغادرة/ })).toBeInViewport();
});
