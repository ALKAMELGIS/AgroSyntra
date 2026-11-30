import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// Index card ⋯ chart options: compare indices picked from a grouped list, a period strip that zooms the line,
// the 10–90 % band, estimated days in the calendar views; Escape closes only the menu; choices are remembered.
for (const ar of [false, true]) {
  test(`index chart options (${ar ? "AR" : "EN"}): compare, period strip, band, estimated days`, async ({ page }) => {
    test.setTimeout(90_000);
    await login(page);
    await page.addInitScript((a) => {
      localStorage.setItem("ags.lang", a ? "ar" : "en");
      if (!sessionStorage.getItem("ixo-t")) { localStorage.removeItem("ags.ixOpts"); localStorage.setItem("ags.ixView", "line"); sessionStorage.setItem("ixo-t", "1"); }
    }, ar);
    const fields = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return Array.isArray(j) ? j : j.items;
    });
    await page.goto(`${APP}/fields/${fields.find((x: { name: string }) => x.name === "Pivot 1").id}`);
    const open = async () => {
      await page.getByRole("tab", { name: ar ? /^الري$/ : /^Irrigation$/, includeHidden: true }).first().waitFor({ state: "attached", timeout: 20_000 });
      const h = page.locator(".fdx-handle:visible");
      if (await h.count()) await h.first().click();
    };
    await open();
    const card = page.locator(".ixc").first();
    await expect(card).toBeAttached({ timeout: 30_000 });
    await card.scrollIntoViewIfNeeded();
    const lines = () => card.locator(".fc-plot .recharts-line").count();
    const before = await lines();

    // compare: the list is grouped by colour family, the map's index is ticked and fixed; any index can be picked (its
    // missing dates are read from the same images); one the field already has draws a line at once
    await card.locator(".ixo-btn").click();
    const menu = card.locator(".ixo-menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /مقارنة المؤشرات/ : /Compare indices/ }).click();
    await menu.locator(".ixo-pick-btn").click();
    await expect(menu.locator(".ixo-gh")).toHaveCount(7);
    await expect(menu.locator(".ixo-opt.is-main")).toHaveAttribute("aria-selected", "true");
    const pick = menu.locator(".ixo-opt[aria-selected=false]:not([disabled])", { has: page.locator("b", { hasText: /^NDMI$/ }) });
    expect(await pick.count()).toBeGreaterThan(0);
    const name = (await pick.first().locator("b").innerText()).trim();
    await pick.first().click();
    await expect(card.locator(".ixc-legend")).toContainText(name);
    await expect.poll(lines).toBe(before + 1);

    // Escape closes the menu, not the field
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(card).toBeVisible();

    // period strip: dragging its start edge zooms the line (the first tick moves later)
    await card.locator(".ixo-btn").click();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /شريط الفترة/ : /Period strip/ }).click();
    await card.locator(".ixo-btn").click(); // close
    const strip = card.locator(".ixo-strip");
    await expect(strip).toBeVisible();
    const firstTick = () => card.locator(".recharts-xAxis .recharts-cartesian-axis-tick-value").first().textContent();
    const t0 = await firstTick();
    await strip.scrollIntoViewIfNeeded();
    const hd = (await card.locator(".ixo-hd.is-a").boundingBox())!;
    const sb = (await strip.boundingBox())!;
    const ev = { pointerId: 5, pointerType: "touch", isPrimary: true, bubbles: true, clientY: hd.y + hd.height / 2 };
    await card.locator(".ixo-hd.is-a").dispatchEvent("pointerdown", { ...ev, clientX: hd.x + hd.width / 2 });
    for (const f of [0.15, 0.3, 0.5]) await strip.dispatchEvent("pointermove", { ...ev, clientX: hd.x + sb.width * f });
    await strip.dispatchEvent("pointerup", { ...ev, clientX: hd.x + sb.width * 0.5 });
    await expect.poll(firstTick).not.toBe(t0);

    // band off removes the 10–90 % key
    await card.locator(".ixo-btn").click();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /معظم الحقل/ : /Most of the field/ }).click();
    await expect(card.locator(".ixc-legend")).not.toContainText(ar ? "معظم الحقل" : "Most of the field");
    await card.locator(".ixo-btn").click();

    // field uniformity: a CV chart in % under the line; earlier seasons: lines of earlier years or a plain note
    await card.locator(".ixo-btn").click();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /تجانس الحقل/ : /Field uniformity/ }).click();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /المواسم السابقة/ : /Earlier seasons/ }).click();
    await card.locator(".ixo-btn").click();
    await expect(card.locator(".ixc-cv .recharts-line")).toBeAttached();
    const cvTicks = await card.locator(".ixc-cv .recharts-yAxis .recharts-cartesian-axis-tick-value").allTextContents();
    expect(cvTicks.slice(0, 3).map((t) => t.replace(/[^0-9]/g, ""))).toEqual(["0", "10", "20"]);
    expect((await card.locator(".ixc-legend .is-past").count()) + (await card.locator(".ixc-legend .ixc-note").count())).toBeGreaterThan(0);

    // estimated days off: the heatmap keeps only clear dates
    await card.locator(".ixv-switch [role=tab]").nth(1).evaluate((e: HTMLElement) => e.click());
    expect(await card.locator(".ixv-cal-cell.is-est").count()).toBeGreaterThan(0);
    await card.locator(".ixo-btn").click();
    await menu.getByRole("menuitemcheckbox", { name: ar ? /الأيام التقديرية/ : /Estimated days/ }).click();
    await expect(card.locator(".ixv-cal-cell.is-est")).toHaveCount(0);

    // remembered after a reload
    await page.reload();
    await open();
    await expect(page.locator(".ixc").first().locator(".ixv-cal-cell.is-est")).toHaveCount(0, { timeout: 30_000 });
  });
}
