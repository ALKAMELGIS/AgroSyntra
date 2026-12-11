import { expect, test, type Page } from "@playwright/test";
import path from "path";
import { APP, login } from "./helpers";

// Data tab: every card opens its own page with a "← Data / …" breadcrumb (nothing loads out of sight below the cards),
// lab results become maps, and a scouting note can be placed both ways from inside the field panel.
async function api(page: Page, p: string, method = "GET") {
  return page.evaluate(async ([u, m]) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const r = await fetch(`/api/v1${u}`, { method: m, headers: { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } });
    return r.status === 204 ? null : r.json();
  }, [p, method] as const);
}

// the Data page's inner tabs: Records (operations, sampling, notes, reports) · Import field data
const IMPORTS = ["Electrical conductivity", "Soil analysis results", "As-applied maps", "Yield maps"];
async function dataView(page: Page, imports: boolean) {
  await page.locator(".fp-sub .fp-sub-tab").nth(imports ? 1 : 0).evaluate((e: HTMLElement) => e.click());
}

async function openData(page: Page) {
  await login(page);
  const fields = await api(page, "/fields");
  const f = (Array.isArray(fields) ? fields : fields.items).find((x: { name: string }) => x.name === "Pivot 1");
  await page.goto(`${APP}/fields/${f.id}`);
  // on a phone the page tabs sit in the collapsed sheet: open it, then click the tab itself
  const tab = page.getByRole("tab", { name: /^Data$/, includeHidden: true }).first();
  await tab.waitFor({ state: "attached", timeout: 20_000 });
  const handle = page.locator(".fdx-handle:visible");
  if (await handle.count()) await handle.first().click();
  await tab.evaluate((e: HTMLElement) => e.click());
  await expect(page.locator(".fp-tile").first()).toBeVisible();
  return f;
}

test("every Data card opens its own page and comes back", async ({ page }) => {
  test.setTimeout(90_000);
  await openData(page);
  const pages: [string, RegExp][] = [
    ["Electrical conductivity", /Import electrical conductivity data/],
    ["Soil analysis results", /Import soil analysis results/],
    ["As-applied maps", /Import as-applied maps/],
    ["Operations", /Operation/],
    ["Reports", /Field report/],
  ];
  for (const [card, content] of pages) {
    await dataView(page, IMPORTS.includes(card));
    await page.locator(".fp-tile", { hasText: card }).first().evaluate((e: HTMLElement) => e.click());
    const crumb = page.locator(".fdx-crumbs");
    await expect(crumb).toContainText(card);
    await expect(page.locator(".fp").first()).toContainText(content);
    await expect(crumb).toBeInViewport();
    await crumb.getByRole("button", { name: "Data" }).click();
    await expect(page.locator(".fp-tile").first()).toBeVisible();
  }
  for (const [card, title] of [["Soil sampling", "Soil sampling"], ["Scouting notes", "Scouting notes"]]) {
    await dataView(page, false);
    await page.locator(".fp-tile", { hasText: card }).first().evaluate((e: HTMLElement) => e.click());
    await expect(page.locator(".fdx-crumbs")).toContainText(title);
    await page.locator(".fdx-crumbs .fdx-back").click();
  }
});

test("soil lab results per point become one map per property", async ({ page }) => {
  test.setTimeout(120_000);
  const f = await openData(page);
  await dataView(page, true);
  await page.locator(".fp-tile", { hasText: "Soil analysis results" }).first().evaluate((e: HTMLElement) => e.click());
  await page.locator(".ly-drop input[type=file]").setInputFiles(path.join(__dirname, "..", "fixtures", "soil-points-pivot1.csv"));
  await expect(page.locator(".ly-col", { hasText: "pH" })).toBeVisible({ timeout: 20_000 });
  for (const name of ["pH", "EC_dS_m", "OM_pct", "P_ppm", "K_ppm"]) {
    const box = page.locator(".ly-col", { hasText: name }).locator("input");
    if ((await box.isChecked()) !== (name === "pH" || name === "EC_dS_m")) await box.click({ force: true });
  }
  await page.getByRole("button", { name: "Create 2 maps" }).click();
  await expect(page.locator(".ly-card")).toHaveCount(2, { timeout: 30_000 });
  // tidy up
  const ls = await api(page, `/fields/${f.id}/layers`);
  for (const l of Array.isArray(ls) ? ls : ls.items ?? []) await api(page, `/field-layers/${l.id}`, "DELETE");
});

for (const how of ["Pin on the map", "At my location"] as const) {
  test(`scouting note: ${how}`, async ({ page, context }) => {
    test.setTimeout(90_000);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 30.4401, longitude: 38.1419 });
    const f = await openData(page);
    await page.locator(".fp-tile", { hasText: "Scouting notes" }).first().evaluate((e: HTMLElement) => e.click());
    await page.getByRole("button", { name: /Add note/ }).click();
    await page.getByRole("menuitem", { name: new RegExp(how) }).click();
    const dlg = page.getByRole("dialog", { name: "New note" });
    await expect(dlg).toBeVisible();
    await expect(dlg.locator(".nm-map .maplibregl-canvas")).toBeVisible({ timeout: 15_000 });
    if (how === "Pin on the map") {
      await expect(dlg.getByRole("button", { name: "Save note" })).toBeDisabled();
      const box = (await dlg.locator(".nm-map .maplibregl-canvas").boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(dlg.locator(".fd-pin")).toHaveCount(1, { timeout: 15_000 });
    await expect(dlg.locator(".nm-loc .num")).toHaveText(/\d+\.\d{6}, \d+\.\d{6}/);
    const title = `E2E ${how} ${Date.now()}`;
    await dlg.locator("input.input").fill(title);
    await dlg.getByRole("button", { name: "Save note" }).click();
    await expect(dlg).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
    const notes = await api(page, `/fields/${f.id}/notes`);
    for (const n of (Array.isArray(notes) ? notes : notes.items ?? []).filter((x: { subcategory?: string }) => x.subcategory?.startsWith("E2E "))) await api(page, `/notes/${n.id}`, "DELETE");
  });
}
