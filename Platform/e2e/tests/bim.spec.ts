import { expect, test } from "@playwright/test";
import path from "node:path";
import { APP, collectErrors, expectNoHorizontalScroll, login } from "./helpers";

const IFC = path.join(__dirname, "..", "fixtures", "farm-shed.ifc");
const num = async (page: import("@playwright/test").Page, label: string) => Number(await page.getByLabel(label, { exact: true }).inputValue());

// A farm building from an IFC file on the fields map: open, select, exact moves, undo / redo, gizmo drag, delete, reload.
for (const lang of ["en", "ar"] as const) {
  test(`3D models: open an IFC, select and edit by numbers and by the gizmo (${lang})`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    await login(page); // signs in in English
    await page.addInitScript((l) => localStorage.setItem("ags.lang", l), lang);
    await page.goto(`${APP}/models`);
    const panel = page.locator(".wx-explorer.bm");
    await expect(panel).toBeVisible({ timeout: 30000 });
    // start from no model (IndexedDB of an earlier run)
    const close = panel.getByRole("button", { name: lang === "ar" ? "إغلاق النموذج" : "Close the model" });
    if (await close.count()) { await close.click(); await page.getByRole("dialog").getByRole("button", { name: lang === "ar" ? "إغلاق" : "Close" }).click(); }
    await panel.locator('input[type="file"]').setInputFiles(IFC);
    const tree = panel.getByRole("list", { name: lang === "ar" ? "شجرة النموذج" : "Model tree" });
    await expect(tree.getByRole("button", { name: /North wall/ })).toBeVisible({ timeout: 60000 });
    await expect(panel).toContainText(lang === "ar" ? "موضوع حسب الملف: 30.44" : "Placed by the file: 30.44");
    await expect(tree.locator("ul button")).toHaveCount(6);

    // select from the tree, edit by numbers
    await tree.getByRole("button", { name: /South wall/ }).click();
    await panel.getByRole("button", { name: lang === "ar" ? "تحرير النموذج" : "Edit model" }).click();
    const P = lang === "ar" ? "الموضع" : "Position", M = lang === "ar" ? "تحريك بمقدار" : "Move by";
    const e0 = await num(page, `${P} E`), n0 = await num(page, `${P} N`), u0 = await num(page, `${P} Up`);
    await page.getByLabel(`${M} E`, { exact: true }).first().fill("10");
    await page.getByLabel(`${M} N`, { exact: true }).first().fill("-2");
    await page.getByLabel(`${M} Up`, { exact: true }).first().fill("0.5");
    await page.getByLabel(`${M} Up`, { exact: true }).first().press("Enter");
    await expect.poll(() => num(page, `${P} E`)).toBeCloseTo(e0 + 10, 3);
    expect(await num(page, `${P} N`)).toBeCloseTo(n0 - 2, 3);
    expect(await num(page, `${P} Up`)).toBeCloseTo(u0 + 0.5, 3);
    // undo, redo (keys act on the model once the focus leaves the number boxes)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Control+z");
    await expect.poll(() => num(page, `${P} E`)).toBeCloseTo(e0, 3);
    await page.keyboard.press("Control+y");
    await expect.poll(() => num(page, `${P} E`)).toBeCloseTo(e0 + 10, 3);
    // size: 20 m long wall stretched to 25 m east, west face fixed
    const S = lang === "ar" ? "الحجم" : "Size";
    const se0 = await num(page, `${S} E`);
    expect(se0).toBeCloseTo(20, 1);
    await page.getByLabel(`${S} E`, { exact: true }).fill("25");
    await page.getByLabel(`${S} E`, { exact: true }).press("Enter");
    await expect.poll(() => num(page, `${S} E`)).toBeCloseTo(25, 3);
    // rotate 90°: the plan size swaps
    const n1 = await num(page, `${S} N`);
    await panel.getByRole("button", { name: lang === "ar" ? "تدوير" : "Turn", exact: true }).click();
    await expect.poll(() => num(page, `${S} N`)).toBeCloseTo(25, 2);
    expect(await num(page, `${S} E`)).toBeCloseTo(n1, 2);

    // the gizmo: Move tool, drag the east arrow
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("w");
    const bar = page.getByRole("toolbar", { name: lang === "ar" ? "تحرير النموذج" : "Edit model" });
    await expect(bar.getByRole("button", { name: lang === "ar" ? "تحريك" : "Move" })).toHaveAttribute("aria-pressed", "true");
    await page.locator(".bim-gizmo .bim-gz-h").first().waitFor({ timeout: 20000 });
    const h = await page.locator(".bim-gizmo circle.bim-gz-h").first().boundingBox();
    if (h && info.project.name === "desktop") {
      const before = await num(page, `${P} E`);
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      await page.mouse.move(h.x + h.width / 2 + 60, h.y + h.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => num(page, `${P} E`)).not.toBeCloseTo(before, 2);
      await page.screenshot({ path: "/tmp/claude-0/bim.png" });
    }

    // delete and undo
    await page.keyboard.press("Delete");
    await expect(tree.locator("ul button")).toHaveCount(5);
    await page.keyboard.press("Control+z");
    await expect(tree.locator("ul button")).toHaveCount(6);

    // reload: the model and its edits come back from this browser
    await page.waitForTimeout(900); // autosave
    await page.reload();
    await expect(tree.getByRole("button", { name: /South wall/ })).toBeVisible({ timeout: 60000 });
    await tree.getByRole("button", { name: /South wall/ }).click();
    await expect.poll(() => panel.locator(".bm-kv dd").filter({ hasText: "WGS 84" }).count()).toBe(1);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });
}
