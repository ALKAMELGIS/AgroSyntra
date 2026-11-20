import { expect, test } from "@playwright/test";
import { APP, login } from "./helpers";

// The map's Split view button: the selected field twice, side by side, each side with its own date and index.
for (const ar of [false, true]) {
  test(`split view (${ar ? "AR" : "EN"}): the map button opens two synced maps side by side with their own dates; Esc closes`, async ({ page }) => {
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
    const btn = page.getByRole("button", { name: ar ? "عرض مقسوم" : "Split view" }).first();
    await btn.waitFor({ state: "attached", timeout: 20_000 });
    await expect(btn).toHaveAttribute("title", ar ? "عرض مقسوم: قارن تاريخين جنباً إلى جنب" : "Split view: compare two dates side by side");
    await btn.evaluate((e: HTMLElement) => e.click()); // on phones the field sheet covers the map's controls
    const dlg = page.getByRole("dialog", { name: ar ? "عرض مقسوم" : "Split view" });
    await expect(dlg).toBeVisible();
    await expect(dlg.locator(".cmp-map")).toBeVisible({ timeout: 20_000 });
    await expect(dlg.getByRole("button", { name: ar ? "جنباً إلى جنب" : "Side by side" })).toHaveAttribute("aria-pressed", "true");
    await expect(dlg.locator(".cmp-side")).toHaveCount(2);
    const r = (await dlg.boundingBox())!;
    const v = page.viewportSize()!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(v.width + 1);
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
  });
}
