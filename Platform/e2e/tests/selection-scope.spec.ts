import { expect, test } from "@playwright/test";
import { login } from "./helpers";

type M = { getStyle: () => { sources: Record<string, { tiles?: string[] }> } };

// Ticking a field makes it the scope of every tool: the scope bar names it, only it is filled, the dates and the
// legend read it alone, the "All fields" menu becomes "Selected (1)"; ✕ gives the whole farm back.
test("ticked fields are the scope of the map, dates, legend and menus", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "phones tick fields in the full-screen list; the scope is checked on desktop and tablet");
  await login(page);
  await page.evaluate(() => { localStorage.setItem("ags.ws.fill.v6", JSON.stringify({ index: "ndvi", contrast: false })); localStorage.setItem("ags.ws.legend.v1", "true"); });
  await page.reload();
  const dates = page.waitForRequest((r) => r.url().includes("/farm-dates") && r.url().includes("ids="), { timeout: 30000 });
  await page.getByRole("button", { name: /^Select Pivot 2$/ }).or(page.getByRole("checkbox", { name: /Pivot 2/ })).first().click();
  await expect(page.locator(".wx-scope")).toContainText("Pivot 2");
  await dates;
  await expect.poll(() => page.evaluate(() => Object.entries((window as unknown as { __agsMap?: M }).__agsMap?.getStyle().sources ?? {})
    .filter(([k]) => k.startsWith("farm-overlay-")).map(([, v]) => v.tiles?.[0] ?? "").some((t) => t.includes("ids="))), { timeout: 20000 }).toBe(true);
  await expect(page.locator(".ix-legend")).toContainText("Selected · 1");
  await page.locator(".wx-scope button").click();
  await expect(page.locator(".wx-scope")).toBeHidden();
  await expect(page.locator(".ix-legend")).toContainText("Farm ·");
});
