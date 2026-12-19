import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Field page tabs: when the row is too narrow, ‹ › at its ends reach every page; each shows only while pages are
// hidden on its side.
test("field page tabs: arrows reach every page", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1180, height: 820 });
  await login(page);
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return Array.isArray(j) ? j : j.items;
  });
  await page.goto(`${APP}/fields/${fields.find((x: { name: string }) => x.name === "Pivot 1").id}`);
  const nav = page.locator(".fdx-tabs .tabs-nav");
  await expect(nav.getByRole("tab", { name: "Status" })).toBeVisible({ timeout: 30_000 });
  await expect(nav.getByRole("button", { name: "Previous tabs" })).toBeHidden();
  const more = nav.getByRole("button", { name: "More tabs" });
  for (let i = 0; i < 8 && (await more.isVisible()); i++) {
    await more.click();
    await page.waitForTimeout(500);
  }
  await expect(more).toBeHidden();
  await expect(nav.getByRole("tab", { name: "Yield analysis" })).toBeInViewport();
  await expect(nav.getByRole("button", { name: "Previous tabs" })).toBeVisible();
});
