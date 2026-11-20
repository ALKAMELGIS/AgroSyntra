import { expect, test, type Page } from "@playwright/test";
import { APP, login } from "./helpers";

/** Where a menu stands: fully inside the window and not covered by anything else at 25 sample points. */
function onTop(page: Page, sel: string) {
  return page.evaluate((sel) => {
    const all = [...document.querySelectorAll(sel)].filter((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === "fixed");
    const m = all[all.length - 1]; if (!m) return "missing";
    const r = m.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return "empty";
    if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) return `outside ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`;
    for (let x = 0.1; x < 1; x += 0.2) for (let y = 0.1; y < 1; y += 0.2) {
      const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
      if (hit && !m.contains(hit)) return `covered by ${String(hit.className).split(" ")[0] || hit.tagName}`;
    }
    return "ok";
  }, sel);
}

let fieldUrl = "";
async function openField(page: Page) {
  if (fieldUrl) await page.goto(fieldUrl);
  else {
    await page.goto(`${APP}/fields`);
    await page.locator(".wx-row").filter({ hasText: "Olive block A" }).first().click();
    await page.waitForURL(/\/fields\/[0-9a-f-]{36}/);
    fieldUrl = page.url();
  }
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(700);
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
}

type Case = { name: string; open: (p: Page) => Promise<void>; menu: string; tab?: RegExp };
const CASES: Case[] = [
  { name: "field actions", open: (p) => p.locator(".fdx-actions button[aria-expanded]").first().click(), menu: ".fdx-menu" },
  { name: "status index", open: (p) => p.locator(".fp .ixd-pick button").first().click(), menu: ".ixd-menu" },
  { name: "status date", open: (p) => p.locator(".fp .dd-date").first().click(), menu: ".dp-pop" },
  { name: "status period", open: (p) => p.locator(".fp-period button[aria-haspopup]").first().click(), menu: ".rp, .dp-pop" },
  { name: "compare index", tab: /^(Yield analysis|تحليل الإنتاج)$/, open: async (p) => {
    await p.getByRole("button", { name: /^(Compare & trends|المقارنة والاتجاهات)$/ }).click();
    await p.locator(".cmp-side").last().locator(".cmp-pill").first().click();
  }, menu: ".cmp-pop" },
  { name: "compare date", tab: /^(Yield analysis|تحليل الإنتاج)$/, open: async (p) => {
    await p.getByRole("button", { name: /^(Compare & trends|المقارنة والاتجاهات)$/ }).click();
    await p.locator(".cmp-side").last().locator(".cmp-pill").nth(1).click();
  }, menu: ".cmp-pop" },
  { name: "top bar farm", open: (p) => p.locator(".dd-btn:visible").first().click(), menu: ".dd-pop" },
];

for (const ar of [false, true]) {
  test(`menus of the field page sit on top and inside the window (${ar ? "Arabic" : "English"})`, async ({ page }) => {
    test.setTimeout(240_000);
    const bad: string[] = [];
    fieldUrl = "";
    await login(page);
    if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
    for (const c of CASES) {
      page.setDefaultTimeout(20_000);
      await openField(page);
      page.setDefaultTimeout(6_000);
      if (c.tab) await page.getByRole("tab", { name: c.tab }).click();
      try {
        await c.open(page);
        await expect.poll(() => onTop(page, c.menu), { timeout: 4_000 }).toBe("ok");
      } catch {
        bad.push(`${c.name}: ${await onTop(page, c.menu)}`);
        await page.screenshot({ path: `test-results/menu-${c.name.replace(/\W+/g, "-")}-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
      }
      await page.keyboard.press("Escape");
    }
    expect(bad).toEqual([]);
  });
}
