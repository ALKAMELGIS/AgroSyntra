import { expect, test } from "@playwright/test";
import { APP } from "./helpers";

// One theme for the landing, sign-in and the app: dark by default, the sun / moon button switches it everywhere,
// and the landing's ?theme= / ?lang= in the link win (the site and the app may be on different addresses).
test("sign-in is dark by default, the theme button switches and is kept, the link's theme wins", async ({ page }) => {
  await page.goto(`${APP}/login`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".auth-photo")).toBeVisible();
  await page.getByRole("button", { name: "Light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goto(`${APP}/login?theme=dark&lang=ar`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page).toHaveURL(/\/login$/); // the link's settings are read, then taken out of the address
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
});
