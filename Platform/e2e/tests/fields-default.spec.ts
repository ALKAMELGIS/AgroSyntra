import { test, expect } from "@playwright/test";
import { login, APP } from "./helpers";

// a first visit to /fields opens on the farm map filled with NDWI (contrast), the field list folded away
test("fields page opens on NDWI with the field list closed", async ({ page }) => {
  await login(page);
  await page.addInitScript(() => { localStorage.removeItem("ags.ws.listOpen.v2"); localStorage.removeItem("ags.ws.fill.v5"); });
  await page.goto(`${APP}/fields`);
  await expect(page.locator(".fmc").getByText("NDWI", { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".wx.wx--list-closed")).toBeVisible();
});
