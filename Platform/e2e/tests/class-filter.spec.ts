import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// A click on a colour class of the legend shows only that class on the map; again shows them all.
for (const lang of ["en", "ar"] as const) {
  test(`class filter: legend classes filter the map (${lang})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await login(page); // signs in in English
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    const id = await page.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
      const j = await (await fetch("/api/v1/fields", { headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } })).json();
      return (j.find((x: { name: string }) => x.name === "Pivot 1") ?? j[0]).id as string;
    });
    await page.goto(`${APP}/fields/${id}`);
    const scale = page.locator(".ixd-legend .ix-scale.is-interactive").first();
    await expect(scale).toBeAttached({ timeout: 30000 });
    const bands = scale.locator("button.ix-scale-band");
    expect(await bands.count()).toBe(5); // the five zone classes
    const band = bands.nth(3);
    await band.evaluate((e: HTMLElement) => e.click()); // the field sheet can cover the dock on small screens
    await expect(band).toHaveAttribute("aria-pressed", "true");
    await expect(scale).toHaveClass(/is-filtered/);
    const chip = page.locator(".ixd-legend .ix-filter-chip");
    await expect(chip).toBeAttached();
    await expect(chip).toContainText(lang === "ar" ? "هـ" : "ha", { timeout: 20000 }); // the chosen classes' hectares
    if (info.project.name === "desktop") {
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `/tmp/claude-0/cf-${lang}.png` });
    }
    // a second class adds to it; the × shows every class again
    await bands.nth(4).evaluate((e: HTMLElement) => e.click());
    await expect(bands.nth(4)).toHaveAttribute("aria-pressed", "true");
    await chip.getByRole("button").evaluate((e: HTMLElement) => e.click());
    await expect(scale).not.toHaveClass(/is-filtered/);
    await expect(chip).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });
}
