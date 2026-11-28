import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

// Yield classes work like the index legend: a click shows only that class on the yield map, more clicks add classes,
// a chosen one again takes it away, × shows the whole field.
for (const lang of ["en", "ar"] as const) {
  test(`yield classes filter the yield map (${lang})`, async ({ page }, info) => {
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
    // tablets and phones: the field opens as a sheet peeking at the bottom; open it fully
    await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(600);
    const handle = page.locator(".fdx-handle");
    for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
    await page.getByRole("tab", { name: lang === "ar" ? /تحليل الإنتاج|Yield analysis/ : "Yield analysis" }).first().evaluate((e: HTMLElement) => e.click());
    const chips = page.locator(".ylo-chips button");
    await expect(chips.first()).toBeAttached({ timeout: 30000 });
    const n = await chips.count();
    expect(n).toBeGreaterThanOrEqual(3);
    await chips.nth(0).evaluate((e: HTMLElement) => e.click());
    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    const card = page.locator(".zv-info");
    await expect(card).toBeAttached();
    await chips.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(card.locator("b")).toContainText("+");
    // the plants follow: two pressed
    await expect(page.locator(".ylo-hit[aria-pressed=\"true\"]")).toHaveCount(2);
    if (info.project.name === "desktop" && lang === "en") { await page.waitForTimeout(800); await page.locator(".yl-split").first().screenshot({ path: "/tmp/claude-0/yc.png" }); }
    // a chosen one again: taken away
    await chips.nth(1).evaluate((e: HTMLElement) => e.click());
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "false");
    await card.locator(".zv-info-x").evaluate((e: HTMLElement) => e.click());
    await expect(page.locator(".ylo-chips button[aria-pressed=\"true\"]")).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });
}
