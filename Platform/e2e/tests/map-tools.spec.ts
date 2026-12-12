import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// Fields, Sensors and Fleet are three tools of one map: the side panel switches, the map stays.
for (const lang of ["en", "ar"] as const) {
  test(`map tools: Fields · Sensors · Fleet share the workspace map (${lang})`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await login(page); // signs in in English
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${APP}/fields`);
    const modes = page.locator(".wx-modes");
    await expect(modes).toBeVisible({ timeout: 20000 });
    expect(await modes.locator("a").count()).toBeGreaterThanOrEqual(3); // Fields, Sensors, Fleet (and more modes)
    const canvas = page.locator(".wx-map .maplibregl-canvas").first();
    await expect(canvas).toBeVisible({ timeout: 20000 });
    const mapId = await page.locator(".wx-map").first().evaluate((el) => { (el as HTMLElement).dataset.probe = "same"; return "same"; });

    // Sensors: same map element, the sensor panel in place of the field list
    await modes.locator('a[href$="/sensors"]').click();
    await expect(page).toHaveURL(/\/sensors/);
    await expect(page.locator(".sn-panel")).toBeVisible();
    await expect(page.locator(".sn-panel").locator(".sn-empty, .sn-list, .sn-conn").first()).toBeVisible({ timeout: 20000 });
    await expect(page.locator(`.wx-map[data-probe="${mapId}"]`)).toHaveCount(1);
    await expect(page.locator('.wx-modes a[aria-current="page"]')).toHaveAttribute("href", /\/sensors$/);
    await expectNoHorizontalScroll(page);

    // Fleet
    await page.locator('.wx-modes a[href$="/fleet"]').click();
    await expect(page).toHaveURL(/\/fleet/);
    await expect(page.locator(".wx-explorer.fl:not(.sn-panel)")).toBeVisible();
    await expect(page.locator(`.wx-map[data-probe="${mapId}"]`)).toHaveCount(1);
    await expect(page.locator(".fmc .fmc-chip").first()).toBeVisible(); // the machines are a layer of the same map: its index and controls stay
    await expectNoHorizontalScroll(page);

    // back to Fields
    await page.locator('.wx-modes a[href$="/fields"]').click();
    await expect(page).toHaveURL(/\/fields/);
    await expect(page.getByRole("complementary", { name: lang === "ar" ? /الحقول|Farms and fields/ : "Farms and fields" })).toBeVisible();
    await expect(page.locator(`.wx-map[data-probe="${mapId}"]`)).toHaveCount(1);

    // the switch sits inside the panel and is not covered by anything
    const box = await modes.boundingBox();
    expect(box).not.toBeNull();
    const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".wx-modes"), { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 });
    expect(hit).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("a machine added from a field's page belongs to that field", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await login(page);
  const fieldId = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    return (await (await fetch("/api/v1/fields", { headers: h })).json())[0].id as string;
  });
  await page.goto(`${APP}/fields/${fieldId}`);
  // tablets and phones: the field opens as a sheet peeking at the bottom; open it fully
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: "Status" })).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(600);
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
  // Status: Crop history | Machines share one strip; open the Machines tab
  await page.getByRole("tab", { name: "Machines", exact: true }).first().click();
  const sec = page.getByRole("region", { name: "Machines of this field" });
  await sec.scrollIntoViewIfNeeded({ timeout: 30000 });
  await expect(sec).toBeVisible();
  await sec.getByRole("button", { name: "Add machine" }).click();
  const dlg = page.getByRole("dialog", { name: "Add machine" });
  await expect(dlg.getByLabel("Field of this machine")).toHaveValue(fieldId);
  const name = `E2E sprayer ${Date.now()}`;
  await dlg.getByPlaceholder("e.g. JD 8R 410, Pickup 3").fill(name);
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toBeHidden({ timeout: 20000 });
  const item = sec.getByRole("button", { name: new RegExp(name) });
  await expect(item).toBeVisible({ timeout: 20000 });
  await expectNoHorizontalScroll(page);
  // clean up
  await page.evaluate(async (n) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    for (const a of await (await fetch("/api/v1/fleet/assets", { headers: h })).json()) if (a.name === n) await fetch(`/api/v1/fleet/assets/${a.id}`, { method: "DELETE", headers: h });
  }, name);
  expect(errors).toEqual([]);
});
