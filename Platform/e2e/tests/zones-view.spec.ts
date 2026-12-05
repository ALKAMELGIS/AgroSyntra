import { expect, test, type Page } from "@playwright/test";
import { APP, login } from "./helpers";

async function api(page: Page, path: string, init?: { method?: string; body?: unknown }) {
  return page.evaluate(async ({ path, init }) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch(`/api/v1${path}`, { method: init?.method ?? "GET", headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id, "Content-Type": "application/json" },
      body: init?.body ? JSON.stringify(init.body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  }, { path, init });
}

/** A field with a freshly built 5-zone productivity map (so it carries the pixel grid), opened on its report page. */
async function openReport(page: Page, ar = false) {
  await login(page);
  if (ar) await page.addInitScript(() => localStorage.setItem("ags.lang", "ar"));
  const fields = (await api(page, "/fields")).json;
  const f = (Array.isArray(fields) ? fields : fields.items).find((x: { name: string }) => x.name === "Pivot 1") ?? (Array.isArray(fields) ? fields : fields.items)[0];
  const maps = (await api(page, `/fields/${f.id}/zone-maps`)).json as { grid_url: string | null; source: string }[];
  if (!maps.some((m) => m.source === "productivity" && m.grid_url)) {
    const job = await api(page, `/fields/${f.id}/zone-maps`, { method: "POST", body: { n_zones: 5, method: "quantile", years: 3, per_year: 2, name: "Productivity" } });
    expect(job.status, JSON.stringify(job.json)).toBe(202);
    await expect.poll(async () => (await api(page, `/jobs/${job.json.id}`)).json.status, { timeout: 90_000 }).toBe("succeeded");
  }
  await page.goto(`${APP}/fields/${f.id}`);
  await page.locator(".fdx-handle:visible").or(page.getByRole("tab", { name: /^(Status|الحالة)$/ })).first().waitFor({ timeout: 20_000 });
  const handle = page.locator(".fdx-handle");
  for (let i = 0; i < 2 && await handle.isVisible() && (await handle.getAttribute("aria-label")) === "Expand details"; i++) { await handle.click(); await page.waitForTimeout(500); }
  await page.getByRole("tab", { name: ar ? /^تقرير الحقل$/ : /^Field report$/ }).click();
  await expect(page.locator(".zvb")).toBeVisible({ timeout: 20_000 });
}

test("productivity report: a choice shows where and how much; Undo steps back; Default restores; each card resets itself", async ({ page }, info) => {
  await openReport(page);
  const undo = page.locator(".zvb-btn").filter({ hasText: "Undo" });
  const def = page.locator(".zvb-btn").filter({ hasText: "Default" });
  await expect(undo).toBeDisabled();
  await expect(def).toBeDisabled();
  await expect(page.locator(".zv-info")).toHaveCount(0);

  // the map keeps its size whatever is chosen beside it (it used to grow with the side column and re-fit, blurring)
  const mapBox = () => page.locator(".fp-report .fd-preview").evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const h0 = await mapBox();
  // a stability part → the map box says how much and where, the card's own reset wakes up
  const chips = page.locator(".ps-card").first().locator(".ps-chips button[aria-pressed]");
  await chips.first().click();
  await expect(page.locator(".zv-info")).toContainText(/ha/);
  await expect(page.locator(".zv-info")).toContainText(/(east|west|north|south|spread|most)/);
  await expect(page.locator(".zvb-now")).toContainText(/Showing:/);
  await expect(def).toBeEnabled();
  await expect(page.locator(".ps-card").first().locator(".ps-reset")).toBeEnabled();

  // a zone row → that zone, with its own side of the field in the table
  const row = page.locator(".fp-table--pick tbody tr").first();
  const zoneName = (await row.locator("b").textContent())!.trim();
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".zv-info b")).toHaveText(zoneName);
  await expect(page.locator(".fp-table--pick tbody tr td:nth-child(3)").first()).not.toHaveText("—");

  // the map key: one chip per zone with its share; a tap shows that zone, the ↺ shows the whole field
  const keys = page.locator(".fd-keychips button[aria-pressed]");
  await expect(keys.first()).toContainText("%");
  await keys.first().click();
  await expect(keys.first()).toHaveAttribute("aria-pressed", "true");
  await page.locator(".fd-keychips-reset").click();
  await expect(keys.first()).toHaveAttribute("aria-pressed", "false");
  await row.click();

  // Undo → the part again; Default → nothing chosen; Undo after Default → the part is back
  await undo.click();
  await expect(row).toHaveAttribute("aria-selected", "false");
  await expect(page.locator(".zv-info")).toBeVisible();
  await def.click();
  await expect(page.locator(".zv-info")).toHaveCount(0);
  await expect(def).toBeDisabled();
  await undo.click();
  await expect(page.locator(".zv-info")).toBeVisible();

  // the first card's reset clears only its own choice
  await page.locator(".ps-card").first().locator(".ps-reset").click();
  await expect(page.locator(".zv-info")).toHaveCount(0);

  // a season → the map shows that season; the seasons card's reset brings all seasons back
  const stalk = page.locator(".ps-stalks button:not([disabled])").first();
  await stalk.click();
  await expect(page.locator(".zv-cap-title")).toContainText("Season");
  expect(await mapBox(), "the map keeps its height").toBe(h0);
  await expect(page.locator(".ps-card").nth(1).locator(".ps-reset")).toBeEnabled();
  await page.locator(".ps-card").nth(1).locator(".ps-reset").click();
  await expect(page.locator(".zv-cap-title")).not.toContainText("Season");
  await page.screenshot({ path: `test-results/zones-view-${info.project.name}.png` });
});

test("productivity report in Arabic: the place is named in Arabic and the buttons read right", async ({ page }) => {
  await openReport(page, true);
  await expect(page.locator(".zvb-btn").filter({ hasText: "الافتراضي" })).toBeDisabled();
  await page.locator(".fp-table--pick tbody tr").first().click();
  await expect(page.locator(".zv-info")).toContainText(/(الشمال|الجنوب|الشرق|الغرب|موزعة|معظم)/);
  await expect(page.locator(".zv-info")).toContainText("هكتار");
  await expect(page.locator(".zvb-btn").filter({ hasText: "تراجع" })).toBeEnabled();
});
