import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const APP = process.env.APP_URL ?? "http://127.0.0.1:5173";

// the demo account owns the platform: its console shows the business figures, the attention list and every account
test("owner console: figures, accounts, and one account's drawer with its actions", async ({ page }) => {
  await login(page);
  await page.goto(`${APP}/admin/overview`);
  await expect(page.getByText("Monthly revenue")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs you today" })).toBeVisible();
  await page.locator(".cs-rows tbody tr").first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: "Usage against the plan" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Sign in as owner/ })).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Delete account/ })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("two-step sign-in: the settings page shows a code to scan", async ({ page }) => {
  await login(page);
  await page.goto(`${APP}/settings?s=security`);
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.locator(".twostep-qr svg")).toBeVisible();
  await expect(page.locator(".twostep-key")).toHaveText(/^[A-Z2-7 ]{20,}$/);
});
