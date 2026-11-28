import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// Fields, Sensors and Fleet are three tools of one map: the side panel switches, the map stays.
for (const lang of ["en", "ar"] as const) {
  test(`map tools: Fields · Sensors · Fleet share the workspace map (${lang})`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await login(page);
    await page.goto(`${APP}/fields`);
    const modes = page.locator(".wx-modes");
    await expect(modes).toBeVisible({ timeout: 20000 });
    await expect(modes.locator("a")).toHaveCount(3);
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
