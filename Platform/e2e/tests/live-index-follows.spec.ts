import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// The Layer live index is one choice everything reads: a field opened on its own index (MNDWI) shows that index on
// the map's picker and top chip and in the Status index card (with the index's own words, not vegetation words); the
// farm map and its field list stay in the farm index.
test("a field's chosen index drives the map and the Status card; the farm map stays one index", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "phones open a field from the Fields tab; covered on desktop and tablet");
  await login(page);
  const id = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session")!);
    const r = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
    return (Array.isArray(r) ? r : r.items).find((x: { name: string }) => x.name === "Pivot 2").id;
  });
  await page.evaluate((id) => localStorage.setItem("ags.fieldView.v1", JSON.stringify({ [id]: { index: "mndwi", value: -0.39, contrast: false } })), id);
  await page.reload();
  // on the farm map every field reads the farm index (one index for the button, the fields, the list and the legend)
  await expect(page.locator(".wx-row-num").first()).toHaveAttribute("title", /^NDVI/, { timeout: 20000 });
  await page.getByText("Pivot 2", { exact: true }).first().click();
  await expect(page.locator(".wx-imagery-chip, .wx-topbar").first()).toContainText("MNDWI", { timeout: 20000 });
  const card = page.locator(".wx-detail").getByText("MNDWI", { exact: true }).first();
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".wx-detail")).not.toContainText("Vegetation · dry land");
});
