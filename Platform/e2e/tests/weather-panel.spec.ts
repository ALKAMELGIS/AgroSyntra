import { expect, test, type Page } from "@playwright/test";
import { APP, login } from "./helpers";

async function openWeather(page: Page, ar: boolean) {
  await login(page);
  if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
  const fields = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } });
    const j = await r.json();
    return Array.isArray(j) ? j : j.items;
  });
  const f = fields.find((x: { name: string }) => x.name === "Pivot 1") ?? fields[0];
  await page.goto(`${APP}/fields/${f.id}`);
  const handle = page.locator(".fdx-handle");
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
  await page.locator(".sg-icon[data-kind='sky']").first().click();
  await expect(page.locator(".wxc-hours")).toBeVisible({ timeout: 20_000 });
}

for (const ar of [false, true]) {
  test(`weather panel (${ar ? "AR" : "EN"}): Open-Meteo hourly — 48-hour chart from now, spraying hours, every reading with its icon, 16 days; inside the window`, async ({ page }) => {
    await openWeather(page, ar);
    const panel = page.locator(".gis-weather-panel");
    // the card: now, six hours from now, the week as temperature bars (today with a dot at the current temperature)
    await expect(page.locator(".wxc-temp")).toContainText("°C");
    // the whole app dims behind the card: the top bar is under the overlay too
    expect(await page.evaluate(() => !!document.elementFromPoint(window.innerWidth / 2, 6)?.closest(".fd-weather-overlay, .gis-weather-overlay"))).toBe(true);
    await expect(page.locator(".wxc-hours li")).toHaveCount(6);
    await expect(page.locator(".wxc-hours li").first()).toContainText(ar ? "الآن" : "Now");
    await expect(page.locator(".wxc-days li")).toHaveCount(4);
    await expect(page.locator(".wxc-days li").first().locator(".wxc-bar em")).toHaveCount(1);
    expect(await page.locator(".wxc .wxa svg").count()).toBeGreaterThan(10); // every hour and day has its (moving) icon
    // farm details: closed at first, then the 48-hour chart, spraying hours, every reading with its icon, 16 days
    await expect(page.locator(".wxp-chart")).toHaveCount(0);
    // a wide card like a phone's weather widget, not a tall column
    await page.screenshot({ path: `test-results/weather-card-${ar ? "ar" : "en"}-${test.info().project.name}-card.png` });
    const box = (await panel.boundingBox())!;
    if (test.info().project.name !== "phone") expect(box.width).toBeGreaterThan(box.height);
    await page.locator(".wxc-more-btn").click();
    await expect(page.locator(".wxc-days:not(.wxc-days-16)")).toHaveCount(0); // the details take the card's place
    await expect(page.locator(".wxp-chart-hit button")).toHaveCount(48);
    await expect(page.locator(".wxp-spray-strip span")).toHaveCount(24);
    for (const label of ar ? ["الضغط", "مؤشر الأشعة فوق البنفسجية", "حرارة التربة", "رطوبة التربة"] : ["Pressure", "UV index", "Soil temperature", "Soil moisture"]) {
      await expect(page.locator(".wxp-tile-label", { hasText: label })).toHaveCount(1);
    }
    await expect(page.locator(".wxp-week li:not(.wxp-week-head)")).toHaveCount(16);
    expect(await page.locator(".wxp-tile").count()).toBe(await page.locator(".wxp-tile .wxp-tile-icon svg").count());
    await expect(page.locator(".wxp-foot")).toContainText("Open-Meteo");
    await page.locator(".wxp-chart-hit button").nth(10).hover();
    await expect(page.locator(".wxp-tip")).toBeVisible();
    await page.locator(".wxp-chart-hit button").first().hover({ position: { x: 1, y: 1 } }).catch(() => {});
    await page.mouse.move(2, 2);
    await page.locator(".wxc-more-btn").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/weather-card-${ar ? "ar" : "en"}-${test.info().project.name}-farm.png` });
    await page.locator(".wxc-more-btn").click(); // back to the card
    await expect(page.locator(".wxc-days li")).toHaveCount(4);
    // the panel fits the window and scrolls inside itself
    const r = (await panel.boundingBox())!;
    const v = page.viewportSize()!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(v.width + 1);
    expect(r.y + r.height).toBeLessThanOrEqual(v.height + 1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
}
