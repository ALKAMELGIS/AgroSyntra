import { expect, test, type Page } from "@playwright/test";
import { APP, expectNoHorizontalScroll, login } from "./helpers";

/** A field with logged cuts gets the cut planner in Data ▸ Reports: the verdict, the regrowth track, a cut logged from
    the card, and the PDF. */
async function call(page: Page, path: string, body?: unknown) {
  return page.evaluate(async ([p, b]) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h: Record<string, string> = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    if (b) h["Content-Type"] = "application/json";
    const r = await fetch(`/api/v1${p}`, { method: b ? "POST" : "GET", headers: h, body: b ? JSON.stringify(b) : undefined });
    return r.json();
  }, [path, body] as const);
}

for (const ar of [false, true]) {
  test(`cut planner (${ar ? "AR" : "EN"}): next cut, drying window, log a cut, PDF`, async ({ page }) => {
    test.setTimeout(150_000);
    await login(page);
    await page.addInitScript((a) => localStorage.setItem("ags.lang", a ? "ar" : "en"), ar);
    const fields = await call(page, "/fields");
    const list = Array.isArray(fields) ? fields : fields.items;
    const id = (list.find((x: { name: string }) => x.name === "Pivot 3") ?? list[0]).id as string;
    // two earlier cuts, 30 days apart, so the field has a regrowth history
    const d = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const plan = await call(page, `/fields/${id}/records/cuts`);
    if (!plan.cuts?.some((c: { date: string }) => c.date === d(50))) {
      for (const n of [50, 20]) await call(page, `/fields/${id}/log`, { kind: "cut", date: d(n), amount: 800, unit: "bales" });
    }
    await page.goto(`${APP}/fields/${id}`);
    await page.getByRole("tab", { name: ar ? /^البيانات$/ : /^Data$/, includeHidden: true }).first().evaluate((e: HTMLElement) => e.click());
    await page.locator(".fp-tile", { hasText: ar ? "التقارير" : "Reports" }).first().evaluate((e: HTMLElement) => e.click());
    const card = page.locator(".cpl");
    await expect(card.locator("h3")).toHaveText(ar ? "مخطط الحشّ" : "Cut planner", { timeout: 40_000 });
    await expect(card.locator(".cpl-verdict b")).not.toBeEmpty();
    await expect(card.locator(".cpl-track .cpl-now")).toBeAttached();
    await expect(card.locator(".cpl-figs > div")).toHaveCount(4);
    // log a cut from the card: the form opens on the cut
    await card.getByRole("button", { name: ar ? "سجّل حشّة" : "Log a cut" }).click();
    await page.locator(".ql-amt input").fill("750");
    await page.getByRole("dialog").getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
    await expect(page.locator(".ql-form")).toHaveCount(0);
    await expect(card.locator(".cpl-figs dd").first()).toHaveText(ar ? "0 يوماً" : "0 days", { timeout: 20_000 });
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), card.getByRole("button", { name: "PDF" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/cut-planner\.pdf$/);
    await expectNoHorizontalScroll(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/cuts-${ar ? "ar" : "en"}-${test.info().project.name}.png` });
  });
}
