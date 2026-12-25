import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// The Layer live index is one choice everything reads: a field opened on its own index (MNDWI) shows that index on
// the map's picker and top chip, in the Status index card (with the index's own words, not vegetation words), and
// in the field list's value.
test("a field's chosen index drives the map, the Status card and the field list", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "phones open a field from the Fields tab; covered on desktop and tablet");
  await login(page);
  const id = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session")!);
    const r = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return (Array.isArray(r) ? r : r.items).find((x: { name: string }) => x.name === "Pivot 2").id;
  });
  await page.evaluate((id) => localStorage.setItem("ags.fieldView.v1", JSON.stringify({ [id]: { index: "mndwi", value: -0.39, contrast: false } })), id);
  // the field list follows the map: with "Each field its own index" a field shows its own reading
  await page.evaluate(() => localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false, mode: "own" })));
  await page.reload();
  await expect(page.locator(".wx-row-num").filter({ hasText: "-0.39" }).first()).toHaveAttribute("title", /^MNDWI/, { timeout: 20000 });
  await page.getByText("Pivot 2", { exact: true }).first().click();
  await expect(page.locator(".wx-imagery-chip, .wx-topbar").first()).toContainText("MNDWI", { timeout: 20000 });
  const card = page.locator(".wx-detail").getByText("MNDWI", { exact: true }).first();
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".wx-detail")).not.toContainText("Vegetation · dry land");
});
