import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Field page tabs: icons with the open page's name; the row fits, the arrows stay hidden.
test("field page tabs: icons, every page in view", async ({ page }) => {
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
  // the pages are icons (the open one with its name), so the whole row fits: every page in view, no arrows
  for (const name of ["Status", "Field report", "Prescription maps", "Irrigation", "Machinery", "Data", "Yield analysis"]) await expect(nav.getByRole("tab", { name })).toBeInViewport();
  await expect(nav.getByRole("button", { name: "Previous tabs" })).toBeHidden();
  await expect(nav.getByRole("button", { name: "More tabs" })).toBeHidden();
  // the others' names are their tooltips
  await expect(nav.getByRole("tab", { name: "Irrigation" })).toHaveAttribute("title", "Irrigation");
});
