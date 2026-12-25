import { expect, test } from "@playwright/test";
import { APP, collectErrors, expectImageAlts, expectNamedControls, expectNoHorizontalScroll, login } from "./helpers";

const PAGES = ["/fields", "/fleet", "/operations", "/trials", "/analytics", "/assistant", "/team", "/billing", "/settings"];

test.describe("web app", () => {
  test("sign-in page is clean and usable", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(`${APP}/login`);
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNamedControls(page);
    expect(errors).toEqual([]);
  });

  test("every page loads without errors or sideways scroll", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page);
    for (const path of PAGES) {
      await page.goto(`${APP}${path}`);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expectNoHorizontalScroll(page);
      await expectNamedControls(page);
      await expectImageAlts(page);
    }
    expect(errors).toEqual([]);
  });

  test("field page: open a field and walk its tabs", async ({ page }) => {
    const errors = collectErrors(page);
    await login(page);
    await page.getByText("Pivot 1", { exact: true }).first().click();
    const tabs = page.locator(".fdx-tabs [role=tab]");
    await expect(tabs.first()).toBeAttached();
    const n = await tabs.count();
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).evaluate((el: HTMLElement) => el.click());
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
    }
    expect(errors).toEqual([]);
  });

  test("operations: search narrows the table", async ({ page }) => {
    await login(page);
    await page.goto(`${APP}/operations`);
    const rows = page.locator(".table tbody tr.clickable");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    await page.getByRole("searchbox").fill("zzzz-no-match");
    await expect(page.getByText("Nothing matches your search.")).toBeVisible();
    await page.getByRole("searchbox").press("Escape");
    await expect(rows).toHaveCount(all);
  });

  test("settings: one section at a time; each saves inside its own card and stays on the page", async ({ page, viewport }) => {
    const errors = collectErrors(page);
    await login(page);
    await page.goto(`${APP}/settings`);
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    const panel = page.locator(".set-panel");
    await expect(panel.getByRole("heading", { name: "Profile" })).toBeVisible();
    // save is inside the card and only active after a change
    const save = panel.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    const name = panel.getByRole("textbox").first();
    const original = await name.inputValue();
    await name.fill(`${original} QA`);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByText("Profile saved")).toBeVisible();
    await expect(page).toHaveURL(/\/settings/);
    await name.fill(original);
    await save.click();
    await expect(save).toBeDisabled();
    // password: mismatch is said in place
    await nav.getByRole("button", { name: /Password/ }).click();
    await expect(page).toHaveURL(/s=security/);
    const pws = panel.locator("input[type=password]");
    await pws.nth(1).fill("Abcdefghij12");
    await pws.nth(2).fill("Abcdefghij13");
    await expect(panel.getByText("The passwords don't match")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Change password" })).toBeDisabled();
    // organization and report delivery open in the same card
    await nav.getByRole("button", { name: /Organization/ }).click();
    await expect(panel.getByText("Working hours")).toBeVisible();
    await nav.getByRole("button", { name: /Report delivery/ }).click();
    await expect(panel.getByRole("button", { name: "New schedule" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const nb = await nav.boundingBox();
    expect(nb!.x).toBeGreaterThanOrEqual(-1);
    if ((viewport?.width ?? 0) < 720) expect(nb!.height).toBeLessThan(80); // phones: a row of tabs, not a tall list
    expect(errors).toEqual([]);
  });

  test("theme toggle switches to the black theme", async ({ page }, info) => {
    test.skip(info.project.name === "phone", "the theme button lives in the More sheet on phones");
    await login(page);
    await page.getByRole("button", { name: /theme/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});

test("Arabic: the field page sits beside the field list, not over it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "side by side only on wide screens");
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "ar"); });
  await page.goto(`${APP}/login`);
  await page.locator("input[type=email]").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.locator("input[type=password]").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.locator("button[type=submit]").click();
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/fields`);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await expect(page.locator(".wx-detail")).toBeVisible();
  const list = await page.locator(".wx-explorer").boundingBox();
  const panel = await page.locator(".wx-detail").boundingBox();
  expect(list && panel && panel.x + panel.width <= list.x + 1, "panel overlaps the list").toBeTruthy();
});

test("Ctrl+K opens search and jumps to a field", async ({ page }) => {
  await login(page);
  await page.goto(`${APP}/operations`);
  await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
  await page.keyboard.press("Control+K");
  const box = page.getByRole("dialog", { name: "Search" });
  await expect(box).toBeVisible();
  await box.getByRole("combobox").fill("pivot");
  await expect(box.getByRole("option").first()).toContainText(/pivot/i);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/fields\/[0-9a-f-]+/, { timeout: 15000 });
});

test("the farm assistant answers from the farm's data", async ({ page }, info) => {
  await login(page);
  // phones: the Advisor is a tab in the bottom bar (no floating button); larger screens: the floating button's panel
  const phone = info.project.name === "phone";
  if (phone) await page.locator(".rail").getByRole("link", { name: "Advisor" }).click();
  else await page.getByRole("button", { name: "Ask the farm assistant" }).click();
  const panel = phone ? page.getByRole("region", { name: "Advisor" }) : page.getByRole("dialog", { name: "Advisor" });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "What needs my attention today?" }).click();
  await expect(panel.locator(".asst-msg.assistant").last()).toContainText(/Today on your farm|Nothing urgent|no fields/i, { timeout: 20000 });
  await panel.getByLabel("Message").fill("Is the weather good for spraying?");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".asst-msg.assistant")).toHaveCount(2, { timeout: 20000 });
  if (phone) return; // a page, not a pop-over
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("spectral lab computes a composite and an index for a field", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page (tabs beside the map) is a desktop layout");
  await login(page);
  await page.locator(".wx-row, [data-field-id]").first().click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Spectral lab" }).click();
  await expect(page.locator(".sl-head")).toContainText("Spectral lab");
  // pixel size, stretch and clouds sit behind the settings button
  await page.locator(".sl-set-btn").click();
  await expect(page.locator(".sl-set-pop")).toContainText("Pixel size");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sl-set-pop")).toHaveCount(0);
  await page.getByRole("listitem").filter({ hasText: "True colour" }).click();
  await expect(page.locator(".sl-meta")).toContainText("EPSG:", { timeout: 20000 });
  await page.locator(".fp-sub").getByRole("tab", { name: "Index", exact: true }).click();
  await page.getByRole("listitem").filter({ hasText: "NDMI" }).click();
  await expect(page.locator(".sl-stats")).toContainText("Mean", { timeout: 20000 });
});

test("field data: an EC survey becomes a map of the field", async ({ page, viewport }) => {
  test.setTimeout(150_000); // upload, parse, grid, five vector zone sets
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page is a desktop layout");
  await login(page);
  // start clean: remove EC maps an interrupted earlier run may have left on this field
  await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h: Record<string, string> = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    const fields = await (await fetch("/api/v1/fields", { headers: h })).json();
    const f = (Array.isArray(fields) ? fields : fields.items).find((x: { name: string }) => x.name === "Olive block A");
    const ls = await (await fetch(`/api/v1/fields/${f.id}/layers`, { headers: h })).json();
    for (const l of Array.isArray(ls) ? ls : ls.items ?? []) await fetch(`/api/v1/field-layers/${l.id}`, { method: "DELETE", headers: h });
  });
  await page.getByText("Olive block A").first().click();
  await page.getByRole("tab", { name: "Data" }).click();
  await page.getByRole("tab", { name: /Import field data/ }).click();
  await page.getByRole("button", { name: /Electrical conductivity/ }).click();
  await page.locator(".ly-drop input[type=file]").setInputFiles(require("path").join(__dirname, "..", "fixtures", "veris_olive_block_a.txt"));
  await expect(page.getByText("EC_SH", { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: /Create .*map/ }).click();
  await expect(page.locator(".ly-card").first()).toContainText("mS/m", { timeout: 30000 });
  // classify it into 5 vector zones
  const card = page.locator(".ly-card").first();
  await card.getByRole("radio", { name: "5" }).click();
  await card.getByRole("button", { name: "Draw 5 zones" }).click();
  await expect(card.locator(".ly-classes tbody tr")).toHaveCount(5, { timeout: 30000 });
  await expect(card.getByRole("button", { name: "Shapefile" })).toBeVisible();
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/zones-5.png` });
  await card.getByRole("radio", { name: "3" }).click();
  await card.getByRole("button", { name: "Draw 3 zones" }).click();
  await expect(card.locator(".ly-classes tbody tr")).toHaveCount(3, { timeout: 30000 });
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/zones-3.png` });
  await card.getByRole("button", { name: "Delete 3 zones" }).click();
  await card.getByRole("radio", { name: "5" }).click();
  await card.getByRole("button", { name: "Delete 5 zones" }).click();
  await page.getByRole("button", { name: /Delete Soil EC/ }).first().click();
  await page.getByRole("button", { name: "Delete", exact: true }).last().click();
});

test("drawing tools: polygon, rectangle, circle, freehand, undo / redo", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse drawing on desktop");
  test.setTimeout(180_000); // four drawings, each saved and cancelled
  await login(page);
  await page.goto(`${APP}/fields`);
  const canvas = page.locator(".gis-canvas canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  const box = (await canvas.boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  const start = async (key: string) => {
    await page.getByRole("button", { name: "Add fields" }).click();
    await page.getByRole("menuitem", { name: "Draw fields" }).click();
    await expect(page.locator(".gis-drawbar")).toBeVisible();
    // far out? one click flies in to drawing zoom (the bar then offers "My location")
    if (await page.locator(".gis-drawbar").getByRole("button", { name: "My location" }).count()) { const c = at(0.5, 0.5); await page.mouse.click(c.x, c.y); await page.waitForTimeout(1500); }
    await page.keyboard.press(key);
    await page.waitForTimeout(800); // let a running fly-in finish: clicks during a camera move land in the wrong place
  };
  const created = async () => {
    await expect(page.getByRole("dialog", { name: "New field" })).toBeVisible({ timeout: 10000 });
    await page.getByRole("dialog", { name: "New field" }).getByRole("button", { name: "Cancel" }).click();
  };

  // rectangle: two corners
  await start("r");
  await expect(page.getByRole("radio", { name: "Rectangle (R)" })).toHaveAttribute("aria-checked", "true");
  let a = at(0.62, 0.3), b = at(0.72, 0.42);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await expect(page.locator(".gis-readout")).toContainText("×");
  await page.mouse.click(b.x, b.y);
  await created();

  // circle: centre and radius
  await start("o");
  a = at(0.66, 0.36); b = at(0.7, 0.36);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await expect(page.locator(".gis-readout")).toContainText("r ");
  await page.mouse.click(b.x, b.y);
  await created();

  // polygon: undo / redo a corner, then double-click to finish
  await start("p");
  await page.keyboard.press("F9"); // snapping off: exact clicks
  await expect(page.getByRole("button", { name: "Snapping (F9)" })).toHaveAttribute("aria-pressed", "false");
  for (const [x, y] of [[0.6, 0.3], [0.7, 0.3]] as const) { const p = at(x, y); await page.mouse.click(p.x, p.y); }
  await expect(page.getByTestId("draft-preview").locator("circle")).toHaveCount(2); // the corners drawn so far
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("draft-preview").locator("circle")).toHaveCount(1); // the corners drawn so far
  await page.keyboard.press("Control+y");
  await expect(page.getByTestId("draft-preview").locator("circle")).toHaveCount(2); // the corners drawn so far
  const c = at(0.7, 0.42);
  await page.mouse.click(c.x, c.y);
  const e = at(0.6, 0.42);
  await page.mouse.move(e.x, e.y, { steps: 4 });
  await expect(page.locator(".gis-readout")).toContainText("ha");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/draw-polygon.png` });
  const d = at(0.6, 0.42);
  await page.mouse.dblclick(d.x, d.y);
  await created();

  // freehand: press, trace, release
  await start("f");
  const pts = [[0.6, 0.3], [0.7, 0.3], [0.72, 0.38], [0.66, 0.44], [0.6, 0.4]] as const;
  let p0 = at(...pts[0]);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) { p0 = at(x, y); await page.mouse.move(p0.x, p0.y, { steps: 8 }); }
  await page.mouse.up();
  await created();
  await page.keyboard.press("F9"); // leave snapping as it was
});

test("editing tools: move, rotate, scale with undo / redo, then cancel", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse editing on desktop");
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Edit boundary on map/ }).click();
  const bar = page.locator(".gis-drawbar");
  await expect(bar).toHaveAttribute("data-editing", "Editing Pivot 1");
  const area = async () => Number(await bar.getAttribute("data-area"));
  const a0 = await area();
  // scale ×2 → area ×4 (one undo step)
  await page.getByRole("button", { name: "Scale" }).click();
  await page.getByRole("textbox", { name: "Scale factor" }).fill("2");
  await page.keyboard.press("Enter");
  await expect.poll(area).toBeGreaterThan(a0 * 3.9);
  await page.keyboard.press("Control+z");
  await expect.poll(area).toBeCloseTo(a0, 1);
  await page.keyboard.press("Control+y");
  await expect.poll(area).toBeGreaterThan(a0 * 3.9);
  await page.keyboard.press("Control+z");
  // rotate keeps the area
  await page.getByRole("button", { name: "Rotate" }).click();
  await page.getByRole("textbox", { name: "Angle in degrees" }).fill("30");
  await page.keyboard.press("Enter");
  await expect.poll(area).toBeCloseTo(a0, 0);
  // move mode
  await page.keyboard.press("m");
  await expect(page.getByRole("radio", { name: "Move (M)" })).toHaveAttribute("aria-checked", "true");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/edit-tools.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toHaveCount(0);
});

test("date pickers: satellite date (latest / any day), period range kept between fields", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page is a desktop layout");
  test.setTimeout(120_000);
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  const pill = page.locator(".dd-date");
  await expect(pill).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".dd-live")).toBeVisible(); // latest by default
  const latest = await pill.innerText();
  // the pill reads the date of the image on the map, the same as the map's date in the top bar
  await expect(pill).toContainText("Latest image");
  // an earlier day from the calendar: historical, not "latest" any more
  await page.getByRole("button", { name: "Previous date" }).click();
  await expect(page.locator(".dd-live")).toHaveCount(0);
  await pill.click();
  await expect(page.locator(".cal-day.mark").first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/dp-data.png` });
  await page.locator(".dd-modes [role=radio]", { hasText: "Latest" }).click();
  await expect(pill).toHaveText(latest);
  await expect(page.locator(".dd-live")).toBeVisible();
  // the period: a preset, then a custom range on the calendar
  const range = page.locator(".fp-period .dp-trigger--pill");
  await range.click();
  const dlg = page.getByRole("dialog", { name: "Custom period" });
  await dlg.getByRole("button", { name: "Last 90 days" }).click();
  await dlg.getByRole("button", { name: "Apply" }).click();
  await expect(dlg).toHaveCount(0);
  await expect(range).toContainText("Last 90 days");
  // a custom range: a start day on the left month, an end day on the right one; Cancel keeps the period as it was
  await range.click();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/dp-range.png` });
  await dlg.locator(".rp-pane--start .rp-day:not(:disabled)").nth(3).click();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(range).toContainText("Last 90 days");
  await range.click();
  await dlg.locator(".rp-pane--start .rp-day:not(:disabled)").nth(3).click();
  await dlg.locator(".rp-pane--end .rp-day:not(:disabled)").last().click();
  await dlg.getByRole("button", { name: "Apply" }).click();
  await expect(range).not.toContainText("Last 90 days");
  const custom = await range.innerText();
  // another field keeps the chosen period
  await page.getByText("Pivot 2", { exact: true }).first().click();
  await expect(page.locator(".fp-period .dp-trigger--pill")).toHaveText(custom, { timeout: 20000 });
});

test("index timeline: switching dates is instant and never analyses a date twice", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the map dock beside the list is a desktop layout");
  test.setTimeout(150_000);
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/analysis")) posts.push(r.postData() ?? ""); });
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await page.getByRole("button", { name: "Show on map" }).click();
  const cards = page.locator(".ixd-card:not(.ixd-card--ghost)");
  await expect(cards.first()).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".ixd-card.is-on")).toBeVisible({ timeout: 30000 });
  const n = await cards.count();
  for (const i of [n - 2, n - 3, n - 4, n - 3, n - 1]) {
    // from the click to the card being selected, measured inside the page (no test-runner overhead)
    const ms = await page.evaluate(async (i) => {
      const el = document.querySelectorAll<HTMLElement>(".ixd-card:not(.ixd-card--ghost)")[i];
      const t0 = performance.now();
      el.click();
      while (el.getAttribute("aria-selected") !== "true") await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    }, i);
    expect(ms, `date ${i} took ${Math.round(ms)} ms to select`).toBeLessThan(400);
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(3000);
  expect(posts.length, "the same date was analysed twice").toBe(new Set(posts).size);
  // an analysed date is drawn from its stored image: the map does not wait for the server to render tiles again
  const tiles: string[] = [];
  page.on("request", (r) => { if (/\/fields\/[^/]+\/tiles\//.test(r.url())) tiles.push(r.url()); });
  await page.locator(".ixd-card:not(.ixd-card--ghost)").nth(n - 3).click();
  await expect(page.locator(".ixd-card:not(.ixd-card--ghost)").nth(n - 3)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(1500);
  expect(tiles, "an analysed date was re-rendered as live tiles").toEqual([]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/dock.png` });
});

test("field report: every date of the productivity map shows its own analysis of the field", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the wide field page is a desktop layout");
  test.setTimeout(150_000);
  await login(page);
  await page.getByText("Pivot 1", { exact: true }).first().click();
  await page.getByRole("tab", { name: "Field report" }).or(page.getByRole("button", { name: "Field report" })).first().click();
  const scenes = page.locator(".fp-scene");
  await expect(scenes.first()).toBeVisible({ timeout: 30000 });
  await page.locator(".fp-scenes").scrollIntoViewIfNeeded();
  // the picture is the field's index on that date from our API — not the raw Sentinel tile from the catalogue
  // the date's index clipped to the field (one small picture per date, kept on the server), placed by its corners
  const pic = scenes.first().locator(".sbm-overlay");
  await expect(pic).toBeVisible({ timeout: 60000 });
  expect(await pic.getAttribute("src")).toMatch(/^blob:/);
  // on a satellite basemap, and interactive: a date opens on a map, arrows step through the dates, Esc closes
  await expect(scenes.first().locator(".sbm-tile").first()).toBeAttached();
  await scenes.first().click();
  const viewer = page.locator(".fd-preview-fs");
  await expect(viewer).toBeVisible();
  const first = await viewer.locator(".fd-preview-cap").innerText();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator(".fd-preview-cap")).not.toHaveText(first);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(scenes.first()).toBeVisible(); // the field page stays open
  if (process.env.SHOT) await page.locator(".fp-scenes").screenshot({ path: `${process.env.SHOT}/report-dates.png` });
});

test("GIS data layers: add a KML, per-layer options, attribute table, filter, delete", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 1100, "the map's layers panel is checked on desktop");
  test.setTimeout(150_000);
  await login(page);
  await page.evaluate(async () => { // a clean start: no Wells / Blocks left from an earlier run
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "{}");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    const ls = await fetch("/api/v1/gis/layers", { headers: h }).then((r) => r.json());
    for (const l of ls) if (["Wells", "Blocks"].includes(l.name)) await fetch(`/api/v1/gis/layers/${l.id}`, { method: "DELETE", headers: h });
  });
  await page.reload();
  const layersBtn = page.getByRole("button", { name: "Layers and basemap" });
  await layersBtn.click();
  await page.getByRole("button", { name: "Add data" }).click();
  const dlg = page.getByRole("dialog", { name: "Add data" });
  await dlg.locator("input[type=file]").setInputFiles(require("path").join(__dirname, "..", "fixtures", "farm-assets.kml"));
  await expect(dlg.getByText("Points · 2 features · 3 fields")).toBeVisible({ timeout: 20000 }); // folders become layers, attributes typed
  await dlg.getByRole("button", { name: "Add 2 layers" }).click();
  await expect(dlg).toHaveCount(0);
  if (!(await page.getByRole("button", { name: "Options for Wells" }).isVisible())) await layersBtn.click();

  // every layer has its own ⋮ menu with the layer options
  await page.getByRole("button", { name: "Options for Wells" }).click();
  for (const item of ["Rename", "Change color", "Change symbol", "Transparency", "Edit layer", "Duplicate layer", "Hide layer", "Layer properties",
    "Attribute table", "Filter", "Export layer", "Move up", "Move down", "Zoom to layer", "Delete layer"]) {
    await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeAttached();
  }
  await page.getByRole("menuitem", { name: "Attribute table" }).click();
  const table = page.getByRole("dialog", { name: "Attribute table · Wells" });
  await expect(table.getByRole("cell", { name: "W-1" })).toBeVisible();
  await table.getByLabel("Search").fill("dry");
  await expect(table.getByRole("cell", { name: "W-1" })).toHaveCount(0);
  await expect(table.getByRole("cell", { name: "W-2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(table).toHaveCount(0);

  // filter: only deep wells on the map
  if (!(await page.getByRole("button", { name: "Options for Wells" }).isVisible())) await layersBtn.click();
  await page.getByRole("button", { name: "Options for Wells" }).click();
  await page.getByRole("menuitem", { name: "Filter", exact: true }).click();
  const fd = page.getByRole("dialog", { name: "Filter · Wells" });
  await fd.getByLabel("Field").selectOption("depth_m");
  await fd.getByLabel("Condition").selectOption(">");
  await fd.getByLabel("Value").fill("100");
  await fd.getByRole("button", { name: "Apply" }).click();
  await expect(fd).toHaveCount(0);
  if (!(await page.getByRole("button", { name: "Options for Wells" }).isVisible())) await layersBtn.click();
  await expect(page.locator(".gl-row", { hasText: "Wells" })).toContainText("filtered");

  // delete both layers again (asks first)
  for (const name of ["Wells", "Blocks"]) {
    if (!(await page.getByRole("button", { name: `Options for ${name}` }).isVisible())) await layersBtn.click();
    await page.getByRole("button", { name: `Options for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Delete layer" }).click();
    await page.locator(".gl-confirm").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("button", { name: `Options for ${name}` })).toHaveCount(0);
  }
});

test("Integrations: John Deere connection, field mapping, operations, settings — no overlap", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/integrations`);
  await expect(page.getByRole("heading", { name: "Integrations" })).toBeVisible();
  const connected = page.getByRole("region", { name: "John Deere connection" });
  const hero = page.getByRole("button", { name: "Connect John Deere" });
  await expect(connected.or(hero).or(page.getByText(/John Deere connections aren't available|Add the platform's John Deere application/)).first()).toBeVisible({ timeout: 20_000 });
  await expectNoHorizontalScroll(page);
  if (await hero.isVisible()) {
    // the official sign-in: PKCE + state, on John Deere's own page
    await page.route("https://signin.johndeere.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>John Deere sign-in</h1>" }));
    await hero.click();
    await page.waitForURL(/signin\.johndeere\.com/);
    const u = new URL(page.url());
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toContain("offline_access");
    return;
  }
  if (!(await connected.isVisible())) return; // platform not set up: message only
  const tabs = page.getByRole("tablist", { name: "John Deere data" });
  for (const t of ["Fields", "Operations", "Organizations", "Settings", "Activity"]) {
    await tabs.getByRole("tab", { name: new RegExp(`^${t}`) }).click();
    await expect(tabs.getByRole("tab", { name: new RegExp(`^${t}`) })).toHaveAttribute("aria-selected", "true");
    await page.waitForTimeout(300);
    await expectNoHorizontalScroll(page);
  }
  await tabs.getByRole("tab", { name: /^Fields/ }).click();
  const list = page.getByRole("table", { name: "John Deere fields" });
  if (await list.isVisible().catch(() => false)) {
    const more = list.getByRole("button", { name: /^Options for / }).first();
    await more.click();
    await expect(page.getByRole("menu")).toBeVisible();
    // the menu stays inside the screen
    const box = await page.getByRole("menu").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
  await expectNamedControls(page);
  expect(errors).toEqual([]);
});

test("fields list: every field and farm has its own ⋮ options (style, export, …) and pages switch without a blank frame", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  const kebab = page.getByRole("button", { name: /^Options for / }).first();
  if (viewport!.width < 700) { test.skip(!(await kebab.isVisible().catch(() => false)), "list collapsed on this phone layout"); }
  await expect(kebab).toBeVisible({ timeout: 15_000 });
  await kebab.click();
  const menu = page.getByRole("menu").last();
  await expect(menu.getByRole("menuitem", { name: "Zoom to field" }).or(menu.getByRole("menuitem", { name: "Zoom to group" }))).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  // no blank frames while moving between pages: the rail is always on screen
  await page.evaluate(() => { (window as unknown as { __blank: number }).__blank = 0; const t = () => { if (!document.querySelector(".rail")) (window as unknown as { __blank: number }).__blank++; requestAnimationFrame(t); }; requestAnimationFrame(t); });
  for (const to of ["/settings", "/fields", "/integrations", "/fields"]) {
    await page.evaluate((u) => { const a = document.querySelector<HTMLAnchorElement>(`.rail a[href="${u}"]`); if (a) a.click(); else { history.pushState({}, "", u); dispatchEvent(new PopStateEvent("popstate")); } }, to);
    await page.waitForURL(new RegExp(`${to}$`));
    await page.waitForTimeout(500);
  }
  expect(await page.evaluate(() => (window as unknown as { __blank: number }).__blank)).toBe(0);
  expect(errors).toEqual([]);
});

test("crop rotation: seasons × fields, warnings, two crops a season, field out of a season, automatic allocation — no overlap", async ({ page, viewport }, info) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await login(page);
  // a clean test season at the end of the table
  const name = `QA ${info.project.name}`;  // one season per device project: parallel runs don't touch each other
  const mySeason: string = await page.evaluate(async (n) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id, "content-type": "application/json" };
    for (const x of await (await fetch("/api/v1/seasons", { headers: h })).json()) if (x.name === n) await fetch(`/api/v1/seasons/${x.id}?force=true`, { method: "DELETE", headers: h });
    return (await (await fetch("/api/v1/seasons", { method: "POST", headers: h, body: JSON.stringify({ name: n, start_date: "2031-01-01", end_date: "2031-12-31" }) })).json()).id;
  }, name);
  await page.goto(`${APP}/rotation`);
  const phone = (viewport?.width ?? 0) < 720;
  await expect(page.locator(phone ? ".crm-list" : ".cr-table")).toBeVisible({ timeout: 20000 });
  await expectNoHorizontalScroll(page);
  if (phone) await page.getByRole("tab", { name }).click();
  const col = phone ? page.locator(".crm-sum") : page.locator(".cr-season").filter({ hasText: name });
  await expect(col).toContainText("0.0 ha out of");
  // set two crops on the first field
  // only ever touch this test's own season (column), never the demo farm's history
  const myCell = (i: number) => (phone ? page.locator(".crm-list li").nth(i).locator(".crm-cell") : page.locator("tbody tr").nth(i).locator(`.cr-cell[data-season="${mySeason}"]`));
  // a cell opens the field's page (no pop-up), on that season
  await myCell(0).locator(".cr-empty").click();
  await expect(page).toHaveURL(/\/manage\/[^?]+\?season=/);
  const sid = new URL(page.url()).searchParams.get("season")!;
  const sec = page.locator(`#fr-${sid}`);
  await expect(sec).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await sec.locator(".crop-select-btn").first().click();
  await page.getByRole("option", { name: "Barley, winter" }).click();
  await sec.getByRole("button", { name: /Add another crop/ }).click();
  await sec.locator(".crop-select-btn").nth(1).click();
  await page.getByRole("option", { name: "Sorghum" }).click();
  await page.locator(".rpg-actions").getByRole("button", { name: "Save" }).click();
  // saved in place: the page stays, Save turns off; the back link returns to the rotation
  await expect(page.locator(".rpg-actions").getByRole("button", { name: "Save" })).toBeDisabled({ timeout: 15000 });
  await page.locator(".rpg-back").click();
  await expect(page).toHaveURL(/\/rotation$/);
  await expect(myCell(0).locator(".cr-crop--two")).toContainText("Sorghum");
  // automatic allocation is its own page too
  if (phone) await page.getByRole("tab", { name }).click();
  await col.getByRole("button", { name: "Allocate crops automatically" }).click();
  await expect(page).toHaveURL(/\/rotation\/allocate\//);
  const al = page.locator(".rpg");
  await al.locator(".crop-select-btn").first().click();
  await page.getByRole("option", { name: "Alfalfa" }).click();
  await al.locator(".cr-al-row input[type=number]").first().fill("60");
  await page.locator(".rpg-actions").getByRole("button", { name: "Preview" }).click();
  await expect(al.locator(".cr-al-table")).toBeVisible({ timeout: 15000 });
  await expect(al.locator(".cr-al-ach")).toContainText("Alfalfa");
  await expectNoHorizontalScroll(page);
  await page.locator(".rpg-actions").getByRole("button", { name: "Allocate to fields" }).click();
  await expect(page).toHaveURL(/\/rotation$/);
  if (phone) await page.getByRole("tab", { name }).click();
  await expect(col).not.toContainText("0.0 ha out of");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/rotation-${phone ? "phone" : "wide"}.png` });
  // take the first field out of the season (on its page), save
  await myCell(0).locator(".cr-crop--two").click();
  const sec2 = page.locator(`#fr-${sid}`);
  await expect(sec2).toBeVisible({ timeout: 15000 });
  await sec2.getByRole("button", { name: "Not in this season" }).click();
  await page.locator(".rpg-actions").getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".rpg-actions").getByRole("button", { name: "Save" })).toBeDisabled({ timeout: 15000 });
  await page.locator(".rpg-back").click();
  await expect(page).toHaveURL(/\/rotation$/);
  if (phone) await page.getByRole("tab", { name }).click();
  await expect(myCell(0)).toContainText("The field is not in this season");
  // clean up
  await page.evaluate(async (n) => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    for (const x of await (await fetch("/api/v1/seasons", { headers: h })).json()) if (x.name === n) await fetch(`/api/v1/seasons/${x.id}?force=true`, { method: "DELETE", headers: h });
  }, name);
  expect(errors).toEqual([]);
});

test("field crop rotation: every season of one field, live rotation warnings while editing, cancel keeps the record", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/fields`);
  const row = page.locator(".wx-row").filter({ hasText: "Pivot 3" }).first();
  await expect(row).toBeVisible({ timeout: 20000 });
  await row.locator(".wx-kebab").evaluate((e: HTMLElement) => e.click());
  await page.getByRole("menuitem", { name: "Field settings" }).click();
  await expect(page).toHaveURL(/\/manage\/[0-9a-f-]+$/);
  const pg = page.locator(".rpg");
  await expect(page.getByLabel("Field name")).toHaveValue("Pivot 3", { timeout: 15000 });
  await expect(pg.locator(".fr-season").first()).toBeVisible({ timeout: 15000 });
  expect(await pg.locator(".fr-season").count()).toBeGreaterThan(1);
  await expectNoHorizontalScroll(page);
  // what-if: wheat on top of wheat → a warning appears without saving
  const sec = pg.locator(".fr-season").filter({ hasText: "2025/26" }).first();
  await sec.locator(".crop-select-btn").first().click();
  await page.getByRole("option", { name: "Wheat, winter" }).click();
  await expect(sec.locator(".cr-ed-note--risk, .cr-ed-note--caution").first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".rpg-actions").getByRole("button", { name: "Save" })).toBeEnabled();
  // Cancel puts back what is saved and stays on the page; the back link returns where it was opened from
  await page.locator(".rpg-actions").getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".rpg-actions").getByRole("button", { name: "Save" })).toBeDisabled();
  await page.locator(".rpg-back").click();
  await expect(page).toHaveURL(/\/fields/);
  expect(errors).toEqual([]);
});

test("crop rotation yield insights: yield by season, by previous crop, with vs without rotation warnings", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/rotation`);
  await expect(page.locator(".cr-table, .crm-list").first()).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Yield insights" }).first().click();
  await expect(page).toHaveURL(/\/rotation\/insights$/);
  const dlg = page.locator(".rpg");
  await expect(dlg.getByRole("heading", { name: "Yield through the rotation" })).toBeVisible({ timeout: 15000 });
  await expect(dlg.locator(".ri-col").first()).toBeVisible({ timeout: 15000 });
  await expect(dlg.locator(".ri-prev li").first()).toBeVisible();
  const tabs = dlg.getByRole("tab");
  if ((await tabs.count()) > 1) { await tabs.nth(1).click(); await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true"); }
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
});

test("sensors: connect FieldClimate (METOS) — empty state, wrong keys refused, stations on list and map, station charts", async ({ page, viewport }, info) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await login(page);
  if (info.project.name !== "desktop") {
    // other devices only check the page lays out (one connection per organization: the desktop run owns the connect flow)
    await page.goto(`${APP}/sensors`);
    await expect(page.locator(".sn-empty, .sn-list, .sn-conn").first()).toBeVisible({ timeout: 20000 });
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
    return;
  }
  // start from no connection (the test restores nothing else: it only touches sensor connections)
  await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem("ags.session") ?? "null");
    const h = { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id };
    for (const c of (await (await fetch("/api/v1/sensors", { headers: h })).json()).connections) await fetch(`/api/v1/sensors/connections/${c.id}`, { method: "DELETE", headers: h });
  });
  await page.goto(`${APP}/sensors`);
  await expect(page.getByRole("heading", { name: "Connect FieldClimate" })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText("Link your FieldClimate account to see METOS stations here.")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Connect FieldClimate" });
  await dlg.getByLabel("Public key").fill("not-a-real-key-000");
  await dlg.locator(".sn-secret input").fill("not-a-real-secret-000");
  await dlg.getByRole("button", { name: "Connect" }).click();
  await expect(dlg.getByRole("alert").or(dlg.locator(".alert"))).toBeVisible({ timeout: 20000 });
  const pub = process.env.FC_PUBLIC_KEY, priv = process.env.FC_PRIVATE_KEY;
  if (!pub || !priv) { await dlg.getByRole("button", { name: "Cancel" }).click(); expect(errors).toEqual([]); return; }
  await dlg.getByLabel("Public key").fill(pub);
  await dlg.locator(".sn-secret input").fill(priv);
  await dlg.getByRole("button", { name: "Connect" }).click();
  await expect(dlg).toBeHidden({ timeout: 20000 });
  const item = page.locator(".sn-item").first();
  await expect(item).toBeVisible();
  await expect(page.locator(".sn-pin").first()).toBeAttached();
  await item.click();
  await expect(page.locator(".sn-chart").first()).toBeVisible({ timeout: 20000 });
  await page.getByRole("tab", { name: "30 days" }).click();
  await expect(page.getByRole("tab", { name: "30 days" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".sn-chart").first()).toBeVisible({ timeout: 20000 });
  if ((viewport?.width ?? 0) >= 720) await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
});

test("side rail: every section visible, organization tools in the account menu, theme next to the alerts", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/fields`);
  await expect(page.locator(".al-bell").first()).toBeVisible({ timeout: 20000 });
  // theme: an icon right after the alerts bell
  const theme = page.locator(".wx-theme");
  await expect(theme).toBeVisible();
  const before = await page.locator("html").getAttribute("data-theme");
  await theme.click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", before ?? "light");
  await theme.click();
  if ((viewport?.width ?? 0) <= 860) { expect(errors).toEqual([]); return; } // phones: bottom bar + More sheet
  // nothing in the rail is cut off
  const cut = await page.evaluate(() => { const r = document.querySelector(".rail")!; return r.scrollHeight - r.clientHeight; });
  expect(cut).toBeLessThanOrEqual(1);
  for (const n of ["Fields", "Rotation", "Sensors", "Fleet", "Operations", "Trials", "Analytics", "Advisor"]) await expect(page.locator(".rail").getByRole("link", { name: new RegExp(`^(crop )?${n}$`, "i") })).toBeVisible();
  // organization tools live in one account menu
  await page.locator(".rail-acct").click();
  const menu = page.getByRole("menu", { name: "Account and organization" });
  for (const n of ["Integrations", "Team", "Billing", "Settings"]) await expect(menu.getByRole("menuitem", { name: n })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Team" }).click();
  await expect(page).toHaveURL(/\/team$/);
  await expect(menu).toBeHidden();
  // expand into the wide sidebar: labelled groups, collapsible Organization, remembered after reload
  if (await page.locator(".rail.rail--wide").count()) {
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.locator(".rail.rail--wide")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.locator(".rail.rail--wide")).toBeVisible();
  for (const n of ["Planning", "Monitoring"]) await expect(page.locator(".rail-heading", { hasText: n })).toBeVisible();
  await expect(page.locator(".rail").getByRole("link", { name: "Crop rotation" })).toBeVisible();
  // organization tools are not in the sidebar; the farm at a glance and the recent fields are
  await expect(page.locator(".rail").getByRole("link", { name: "Integrations" })).toHaveCount(0);
  await expect(page.locator(".rail-farm")).toContainText(/fields? · /);
  await expect(page.locator(".rail-field")).toHaveCount(3);
  // Ctrl+B folds and opens it
  await page.locator(".shell-main").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press("Control+b");
  await expect(page.locator(".rail.rail--wide")).toHaveCount(0);
  await expect(page.locator(".rail-field")).toHaveCount(3);
  await page.keyboard.press("Control+b");
  await expect(page.locator(".rail.rail--wide")).toBeVisible();
  await page.reload();
  await expect(page.locator(".rail.rail--wide")).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => { const r = document.querySelector(".rail")!; return r.scrollHeight - r.clientHeight; })).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.locator(".rail.rail--wide")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("field editing page: name, picture, border editing, field details and crop rotation on one page — no pop-ups", async ({ page }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/rotation`);
  await page.locator(".cr-name button, .crm-field").filter({ hasText: "Pivot 2" }).first().click();
  await expect(page).toHaveURL(/\/manage\//);
  await expect(page.getByLabel("Field name")).toHaveValue("Pivot 2", { timeout: 15000 });
  await expect(page.getByRole("heading", { name: "Field details" })).toBeVisible();
  await expect(page.locator(".fe-map").getByRole("button", { name: "Edit boundary" })).toBeVisible(); // on the map picture
  // removing the field from the season is behind the ⋯ menu beside Save
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: /Remove field from/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Crop rotation" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  // Save stays off until something changes
  const save = page.locator(".rpg-actions").getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await page.getByLabel("Field name").fill("Pivot 2 (edited)");
  await expect(save).toBeEnabled();
  // the actions sit with the page title (part of the page, not a separate bar)
  await expect(page.locator(".rpg-title-row .rpg-actions")).toBeVisible();
  await page.locator(".rpg-actions").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Field name")).toHaveValue("Pivot 2");
  await expect(save).toBeDisabled();
  await page.locator(".rpg-back").click();
  await expect(page).toHaveURL(/\/rotation$/);
  // Edit boundaries opens the map with the boundary editor on that field
  await page.locator(".cr-name button, .crm-field").filter({ hasText: "Pivot 2" }).first().click();
  await page.getByRole("button", { name: "Edit boundary" }).click();
  await expect(page).toHaveURL(/\/fields\//);
  await expect(page.locator('.gis-drawbar[data-editing="Editing Pivot 2"]').first()).toBeAttached({ timeout: 20000 }); // the boundary editor is on
  await expect(page.getByRole("button", { name: /Save boundary/ }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("field management: its own page in the rail, every drawn field with farm, crop, irrigation, soil, status; opens the field's settings", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/manage`);
  await expect(page.getByRole("heading", { name: "Field list", exact: true })).toBeVisible({ timeout: 20000 });
  if ((viewport?.width ?? 0) > 860) await expect(page.locator(".rail").getByRole("link", { name: /^(List|Field list)$/ })).toHaveClass(/active/);
  const rows = page.locator("button.fm-tr");
  await expect(rows.first()).toBeAttached({ timeout: 15000 });
  expect(await rows.count()).toBeGreaterThan(1);
  await expectNoHorizontalScroll(page);
  await page.getByLabel("Search fields or crops").fill("Pivot 3");
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page).toHaveURL(/\/manage\/[0-9a-f-]+$/);
  await expect(page.getByLabel("Field name")).toHaveValue("Pivot 3", { timeout: 15000 });
  await page.locator(".rpg-back").click();
  await expect(page).toHaveURL(/\/manage$/);
  expect(errors).toEqual([]);
});

test("assistant page fits the screen and notifications (with the e-mail reminder) open from every page", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/assistant`);
  const input = page.locator(".acmp-box textarea");
  await expect(input).toBeVisible({ timeout: 20000 });
  // the whole conversation fits: the input is inside the viewport and the page itself does not scroll
  const box = await input.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
  expect(await page.evaluate(() => { const m = document.querySelector(".shell-main")!; return m.scrollHeight - m.clientHeight; })).toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // no banner on the page: account reminders live in the notifications
  await expect(page.locator(".verify-banner")).toHaveCount(0);
  if ((viewport?.width ?? 0) > 720) await page.locator(".al-rail").click();
  else { await page.locator(".rail-more").click(); await page.getByRole("menuitem", { name: "Notifications" }).click(); }
  const pop = page.getByRole("dialog", { name: "Alerts" });
  await expect(pop).toBeVisible();
  const pin = pop.locator(".al-pin");
  if (await pin.count()) await expect(pin.getByRole("button", { name: "Resend link" })).toBeVisible();
  const pb = await pop.boundingBox();
  expect(pb!.x).toBeGreaterThanOrEqual(0);
  expect(pb!.x + pb!.width).toBeLessThanOrEqual(viewport!.width);
  expect(errors).toEqual([]);
});

test("assistant agent: attach a soil-lab file and get findings; plant camera runs on the device and refuses an image that is not a leaf", async ({ page, viewport }) => {
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/assistant`);
  const path = require("path");
  await page.locator(".asst--page > input[type=file]").setInputFiles(path.join(__dirname, "..", "fixtures", "soil-lab.csv"));
  const chip = page.locator(".asst-chip:not(.is-up)", { hasText: "soil-lab.csv" });
  await expect(chip).toBeVisible({ timeout: 20000 });
  await expect(chip.locator("em")).toHaveText("4"); // pH, EC, organic matter and phosphorus out of range
  await page.locator(".acmp-box textarea").fill("Summarise this soil report");
  await page.keyboard.press("Enter");
  const answer = page.locator(".asst-msg.assistant").last();
  await expect(answer).toContainText("Needs attention", { timeout: 20000 });
  await expect(answer).toContainText("Pivot 1");
  await expect(page.locator(".asst-msg.user").last().locator(".asst-msg-files")).toContainText("soil-lab.csv");
  // the composer stays on screen with the file chip and the tools
  const box = await page.locator(".acmp").boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
  // tabs at the top of the chat: the file, the plant camera, the data sources
  await page.getByRole("tab", { name: /Files/ }).click();
  await expect(page.locator(".asst-fcard")).toContainText("soil-lab.csv");
  await page.getByRole("tab", { name: /Data sources/ }).click();
  await expect(page.locator(".asst-src button")).toHaveCount(9);
  await page.getByRole("tab", { name: /Chat/ }).click();
  await expect(page.locator(".acmp")).toBeVisible();

  // plant camera: a photo is diagnosed on this device (CPU), then saved to a field
  await page.goto(`${APP}/assistant/camera`);
  await expect(page.locator(".pc-run")).toContainText(/CPU/);
  await page.getByRole("tab", { name: "Photo" }).click();
  await page.locator(".pc-drop input[type=file]").setInputFiles(path.join(__dirname, "..", "..", "..", "Frontend", "public", "brand", "icon-192.png"));
  await expect(page.locator(".pc-result h2")).not.toBeEmpty({ timeout: 45000 });
  await expect(page.locator(".pc-run")).toContainText(/ms/);
  // a logo is not a leaf: the guard says so — no disease, no treatment, nothing to save
  await expect(page.locator(".pc-result h2")).toHaveText("Not a leaf the model knows");
  await expect(page.locator(".pc-result small")).toHaveText("Not sure");
  await expect(page.locator(".pc-hint")).toBeVisible();
  await expect(page.locator(".pc-advice")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save diagnosis" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("OpenLandMap: add soil and land-cover layers to the map from the official catalogue; read a field's soil and land cover", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) <= 860, "the map's data panel is a desktop / tablet tool");
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/fields`);
  await page.getByRole("button", { name: "Layers and basemap" }).click();
  await page.locator(".gl-add").click();
  await page.getByRole("tab", { name: "OpenLandMap" }).click();
  const list = page.locator(".ad-olm li");
  await expect(list.first()).toContainText("Soil pH", { timeout: 20000 });
  await list.first().getByRole("combobox", { name: /Depth/ }).selectOption("b30cm");
  await list.first().locator("input[type=checkbox]").check();
  await page.getByRole("button", { name: "Add layer" }).click();
  await expect(page.getByRole("dialog", { name: "Add data" })).toHaveCount(0);
  if (!(await page.locator(".gis-layer-panel").isVisible())) await page.getByRole("button", { name: "Layers and basemap" }).click();
  const row = page.locator(".gl-row", { hasText: "Soil pH (H₂O) · 30 cm" });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.locator(".gl-ramp")).toBeVisible();
  await expect(row).toContainText("OpenLandMap");
  // the layer draws tiles from the server
  const tile = await page.evaluate(async () => {
    const r = await fetch(performance.getEntriesByType("resource").map((e) => e.name).find((n) => n.includes("/gis/layers/") && n.includes("/tiles/")) ?? "/none");
    return r.status;
  }).catch(() => 0);
  expect([0, 200, 401]).toContain(tile);
  // remove it again (this test leaves no layer behind)
  await row.getByRole("button", { name: /Options for/ }).click();
  await page.getByRole("menuitem", { name: "Delete layer" }).click();
  await page.locator(".gl-confirm .is-danger").click();
  await expect(row).toHaveCount(0);

  // the field page reads the field's soil, land cover, elevation and rainfall
  await page.goto(`${APP}/manage`);
  await page.locator(".fm-tr:not(.fm-th)").first().click();
  await page.locator(".fe-tabs").getByRole("tab", { name: "Soil and environment" }).click();
  const sec = page.locator(".fe-olm");
  await sec.scrollIntoViewIfNeeded();
  await sec.getByRole("button", { name: /Read from OpenLandMap|Update/ }).click();
  await expect(sec.locator(".fe-olm-kpi").first()).toContainText(/Topsoil pH\s*\d/, { timeout: 60000 });
  await sec.locator(".fe-olm-depth > summary").click();
  await expect(sec.getByRole("table", { name: "Soil by depth" })).toContainText("0 cm");
  await expect(sec.locator(".fe-olm-lc li").first()).toBeVisible();
  await expect(sec.locator(".fe-olm-src")).toContainText("OpenLandMap");
  expect(errors).toEqual([]);
});

test("home: farm title, weather, shortcuts, fields and alerts fit the screen; phones open on it", async ({ page }, info) => {
  const errors = collectErrors(page);
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); });
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/dashboard`);
  await expect(page.locator(".hm-hello h1")).toBeVisible({ timeout: 20000 }); // the page title: today
  await expect(page.getByRole("heading", { name: "What to do" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Fields", exact: true })).toBeVisible();
  await expect(page.getByText("Latest alerts")).toBeVisible();
  await expectNoHorizontalScroll(page);
  const map = page.getByRole("link", { name: /Open the field map/ }).first();
  if (await map.isVisible()) await map.click(); else await page.locator(".hm-frow:not(.hm-frow--head)").first().click(); // phones: a field row
  await page.waitForURL(/\/fields/);
  expect(errors).toEqual([]);
});

test("delete asks in the app's own dialog (not the browser's): Cancel keeps, Delete removes", async ({ page }) => {
  const errors = collectErrors(page);
  let native = 0;
  page.on("dialog", (d) => { native += 1; void d.dismiss(); });
  await login(page);
  await page.goto(`${APP}/operations`);
  await page.getByRole("button", { name: "New operation" }).click();
  const form = page.getByRole("dialog", { name: "New operation" });
  const note = `e2e delete check ${Date.now()}`;
  await form.getByRole("textbox").last().fill(note);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await page.getByPlaceholder("Search field, type, product or notes").fill(note);
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(1);
  for (const answer of ["Cancel", "Delete"]) {
    await rows.first().click();
    await page.getByRole("dialog", { name: "Edit operation" }).getByRole("button", { name: "Delete" }).click();
    const ask = page.getByRole("dialog", { name: "Are you sure?" });
    await expect(ask).toContainText("Delete this operation?");
    await ask.getByRole("button", { name: answer }).click();
    await expect(ask).toHaveCount(0);
    if (answer === "Cancel") await page.keyboard.press("Escape");
  }
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();
  expect(native, "a native browser dialog was used").toBe(0);
  expect(errors).toEqual([]);
});

test("new account: empty states explain the first step and 'Add a field' opens the drawing tools on the map", async ({ page }, info) => {
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); });
  await page.goto(`${APP}/register`);
  await page.getByLabel("Your name").fill("New Grower");
  await page.getByLabel("Work email").fill(`e2e-${info.project.name}-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("Str0ng-pass-123");
  await page.getByRole("button", { name: "Start free trial" }).click();
  // the first steps: name the farm, then the first field (here: later)
  await page.waitForURL(/\/welcome/);
  await page.getByLabel("Farm or company name").fill("New Farm");
  await page.getByRole("button", { name: "Date palm" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Later" }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/dashboard`);
  await expect(page.getByRole("heading", { name: "Set up your farm in three steps" })).toBeVisible(); // a new farm: the home page shows the first steps
  await page.goto(`${APP}/operations`);
  await expect(page.getByRole("heading", { name: "Add a field first" })).toBeVisible();
  await page.goto(`${APP}/fields`);
  await expect(page.getByRole("button", { name: "Draw first field" })).toBeVisible({ timeout: 15_000 }); // the map workspace can take a while to load
  await page.goto(`${APP}/dashboard`);
  // the dashboard of a new account explains the first steps; drawing and importing are one tap away
  await expect(page.getByRole("heading", { name: "Set up your farm in three steps" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Import boundaries" })).toBeVisible();
  await page.getByRole("link", { name: "Draw your first field" }).click();
  const bar = page.getByRole("toolbar", { name: "Map tool" });
  await expect(bar).toBeVisible();
  // the whole drawing bar is on screen (Cancel included) on every size
  const cancel = await bar.getByRole("button", { name: "Cancel" }).boundingBox();
  const vw = page.viewportSize()!.width;
  expect(cancel && cancel.x >= 0 && cancel.x + cancel.width <= vw, "Cancel is off screen").toBeTruthy();
  // a place by coordinates
  await page.getByRole("combobox", { name: "Find a field or place" }).fill("30.4395, 38.141");
  await expect(page.getByText("Coordinates")).toBeVisible();
});

test("free plan: indices and tools outside the plan are shown locked and explain the upgrade — no failing requests", async ({ page, request }, info) => {
  test.skip(info.project.name !== "desktop", "one size is enough for plan rules");
  const email = `e2e-free-${Date.now()}@example.com`;
  const API = process.env.API_URL ?? "http://127.0.0.1:8000";
  const reg = await request.post(`${API}/api/v1/auth/register`, { data: { email, password: "Str0ng-pass-123", full_name: "Free Grower", org_name: "Free Farm" } });
  expect(reg.ok()).toBeTruthy();
  const token = (await reg.json()).access_token as string;
  const me = await (await request.get(`${API}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json();
  expect(me.memberships[0].plan).toBe("free");
  expect(me.memberships[0].features).not.toContain("advanced_indices");
  const org = me.memberships[0].org_id as string;
  const geometry = { type: "Polygon", coordinates: [[[38.136, 30.436], [38.146, 30.436], [38.146, 30.443], [38.136, 30.443], [38.136, 30.436]]] };
  const f = await (await request.post(`${API}/api/v1/fields`, { headers: { Authorization: `Bearer ${token}`, "X-Org-Id": org }, data: { name: "Locked test", geometry } })).json();

  const failed: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/") && r.status() === 403) failed.push(r.url()); });
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); });
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Str0ng-pass-123");
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/fields/${f.id}`);
  await page.locator(".wx-detail .ixd-pick-btn").first().click();
  const ndmi = page.locator(".ixd-menu").getByRole("menuitemradio", { name: "NDMI" });
  await expect(ndmi).toHaveAttribute("aria-disabled", "true");
  await ndmi.click({ force: true });
  await expect(page.getByText("NDMI is included in the Basic plan and above — see Billing to upgrade")).toBeVisible();
  await page.getByRole("tab", { name: "Field report" }).click();
  await expect(page.getByText("Included in the Professional plan")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(failed, "requests for features outside the plan").toEqual([]);
});

test("entry: the app's / is the public site; its Sign in → /login → dashboard; Back to home and sign out → the site", async ({ page }) => {
  const errors = collectErrors(page);
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); localStorage.setItem("ags.theme", "light"); });
  // one landing page: the app's own address forwards to the public site
  await page.goto(`${APP}/`);
  await expect(page).toHaveURL(/:5174\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Every field");
  await expect(page.locator("header.nav a", { hasText: "Sign in" })).toHaveAttribute("href", /:5173\/login$/);
  // the sign-in page: Remember me, Forgot password, and Back to home returns to the site
  await page.goto(`${APP}/login`);
  await expect(page.getByLabel("Remember me")).toBeChecked();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL(/:5174\/$/);
  // sign in without "remember me": the session lives only for this browser session
  await page.goto(`${APP}/login`);
  await page.getByLabel("Email").fill(process.env.DEMO_EMAIL ?? "demo@agrosyntra.app");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD ?? "super-secret-pass");
  await page.getByLabel("Remember me").uncheck();
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(/\/dashboard$/);
  expect(await page.evaluate(() => [localStorage.getItem("ags.session"), sessionStorage.getItem("ags.session")].map(Boolean))).toEqual([false, true]);
  // an unknown address inside the app goes to the dashboard, not out to the site
  await page.goto(`${APP}/no-such-page`);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator(".hm-hello h1")).toBeVisible(); // the page title: the farm's name
  if (await page.locator(".rail-acct").isVisible()) {
    await page.locator(".rail-acct").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
  } else {
    await page.locator(".rail-more").click();
    await page.getByRole("button", { name: "Sign out" }).click();
  }
  await expect(page).toHaveURL(/:5174\/$/);
  expect(errors).toEqual([]);
});

test("drawing: the shape stays visible while drawing, even when a saved layer or filling is added above everything", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse drawing");
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/fields?draw=1`);
  await expect(page.getByRole("toolbar", { name: "Map tool" })).toBeVisible({ timeout: 15_000 }); // the map workspace can take a while to load
  await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap));
  // something opaque lands on top of the map after drawing started (a saved layer, a farm filling…)
  await page.evaluate(() => {
    const m = (window as unknown as { __agsMap: { addSource: (id: string, s: unknown) => void; addLayer: (l: unknown) => void } }).__agsMap;
    m.addSource("qa-cover", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } } });
    m.addLayer({ id: "qa-cover", type: "fill", source: "qa-cover", paint: { "fill-color": "#000", "fill-opacity": 1 } });
  });
  const box = (await page.locator(".gis-canvas").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.getByRole("toolbar", { name: "Map tool" }).getByRole("radio", { name: /Circle/ }).click();
  await page.mouse.click(cx - 60, cy - 40);
  await page.mouse.move(cx + 40, cy + 20, { steps: 6 });
  // the preview is drawn above the map itself: nothing on the map can cover it
  const preview = page.getByTestId("draft-preview");
  await expect(preview.locator("polygon").first()).toBeVisible();
  const pb = (await preview.locator("polygon").first().boundingBox())!;
  expect(pb.width).toBeGreaterThan(100);
  await expect(page.getByText(/^r \d+ m · [\d.,]+ ha$/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${APP}/fields?draw=1`);
  const bar = page.getByRole("toolbar", { name: "Map tool" });
  await page.waitForFunction(() => { const m = (window as unknown as { __agsMap?: { isMoving: () => boolean } }).__agsMap; return !!m && !m.isMoving(); });
  // Pan: dragging moves the map, clicks add nothing, the points so far stay; a shape resumes drawing
  await bar.getByRole("radio", { name: /Polygon/ }).click();
  await page.mouse.click(cx - 100, cy - 60);
  await page.mouse.click(cx + 80, cy - 70);
  await bar.getByRole("radio", { name: "Pan (H)" }).click();
  await expect(bar.getByRole("radio", { name: "Pan (H)" })).toHaveAttribute("aria-checked", "true");
  await expect(bar).not.toContainText("Pan: drag"); // the bar shows its tools only
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 120, cy + 50, { steps: 8 }); await page.mouse.up();
  await page.mouse.click(cx + 150, cy + 90);
  await expect(page.getByTestId("draft-preview").locator("circle")).toHaveCount(2);
  await bar.getByRole("radio", { name: /Polygon/ }).click();
  await page.mouse.click(cx + 40, cy + 110);
  await expect(page.getByTestId("draft-preview").locator("circle")).toHaveCount(3);
  // Select: a field clicked on the map opens its boundary for moving / reshaping
  await bar.getByRole("radio", { name: "Select (S)" }).click();
  const at = await page.evaluate(() => {
    const m = (window as unknown as { __agsMap: { queryRenderedFeatures: (o: unknown) => { geometry: { coordinates: number[][][] } }[]; project: (c: number[]) => { x: number; y: number } } }).__agsMap;
    const f = m.queryRenderedFeatures({ layers: ["fields-fill"] })[0];
    if (!f) return null;
    const r = f.geometry.coordinates[0];
    const c = r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]);
    return m.project(c);
  });
  expect(at, "a field is on screen").toBeTruthy();
  await page.mouse.click(box.x + at!.x, box.y + at!.y);
  await expect(bar).toHaveAttribute("data-editing", /Editing/);
  await expect(bar.getByRole("button", { name: "Save boundary" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("drawing owns the mouse: Draw never pans the map, Pan and a finished drawing do; saving a field does not open its page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse drawing");
  const errors = collectErrors(page);
  await page.addInitScript(() => { localStorage.setItem("ags.lang", "en"); });
  await page.goto(`${APP}/register`);
  await page.getByLabel("Your name").fill("Draw Tester");
  await page.getByLabel("Farm or company name").fill("Draw Farm");
  await page.getByLabel("Email").fill(`e2e-draw-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("Str0ng-pass-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${APP}/fields?draw=1`);
  const bar = page.getByRole("toolbar", { name: "Map tool" });
  await expect(bar).toBeVisible({ timeout: 15_000 });
  await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap));
  type M = { getCenter: () => { lng: number; lat: number }; jumpTo: (o: unknown) => void; getZoom: () => number };
  await page.evaluate(() => (window as unknown as { __agsMap: M }).__agsMap.jumpTo({ center: [38.13, 30.452], zoom: 15 }));
  const center = () => page.evaluate(() => { const c = (window as unknown as { __agsMap: M }).__agsMap.getCenter(); return [c.lng, c.lat]; });
  const box = (await page.locator(".gis-canvas").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const drag = async (dx: number, dy: number) => { await page.mouse.move(cx - 60, cy); await page.mouse.down(); await page.mouse.move(cx - 60 + dx, cy + dy, { steps: 10 }); await page.mouse.up(); };
  const moved = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 1e-5;

  // Draw (polygon): dragging on the map does not move it
  await bar.getByRole("radio", { name: /Polygon/ }).click();
  let before = await center();
  await drag(160, 80);
  expect(moved(before, await center()), "the map stays put in Draw mode").toBe(false);

  // Pan: the same drag moves the map
  await bar.getByRole("radio", { name: "Pan (H)" }).click();
  before = await center();
  await drag(160, 80);
  expect(moved(before, await center()), "the map moves in Pan mode").toBe(true);

  // Rectangle: press, drag, release draws it in one gesture — and the map stays put
  await bar.getByRole("radio", { name: /Rectangle/ }).click();
  before = await center();
  await page.mouse.move(cx - 120, cy - 80); await page.mouse.down(); await page.mouse.move(cx + 80, cy + 60, { steps: 10 });
  expect(moved(before, await center()), "the map stays put while the rectangle is dragged").toBe(false);
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: "New field" });
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // while it is being named, the drawn AOI's outer boundary is on the map above every layer, and the map is not blurred
  type A = { querySourceFeatures: (id: string) => unknown[]; getLayersOrder: () => string[] };
  await expect.poll(() => page.evaluate(() => { const m = (window as unknown as { __agsMap: A }).__agsMap; return m.querySourceFeatures("aoi").length > 0 && m.getLayersOrder().slice(-1)[0] === "aoi-line"; }), { timeout: 5_000 }).toBe(true);
  expect(await page.locator(".modal-backdrop").evaluate((el) => getComputedStyle(el).backdropFilter)).toMatch(/none|^$/);
  // save with Enter: the field is saved and stays on the map; its page does not open
  await dialog.getByLabel("Field name").fill("Drawn block");
  await dialog.getByLabel("Field name").press("Enter");
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText(/Field “Drawn block” saved/)).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole("tab", { name: "Status" })).toHaveCount(0);
  expect(page.url()).not.toMatch(/\/fields\/[0-9a-f-]{8,}/);
  // its outer boundary is drawn on the map, and the whole field is in view
  type Q = { queryRenderedFeatures: (o: unknown) => unknown[]; getBounds: () => { contains: (p: [number, number]) => boolean }; isMoving: () => boolean };
  await expect.poll(() => page.evaluate(() => { const m = (window as unknown as { __agsMap: Q }).__agsMap; return !m.isMoving() && m.queryRenderedFeatures({ layers: ["fields-line"] }).length > 0; }), { timeout: 10_000 }).toBe(true);

  // after drawing the map pans normally again
  before = await center();
  await drag(160, 80);
  expect(moved(before, await center()), "the map moves once drawing is over").toBe(true);
  expect(errors).toEqual([]);
});

test("map: the cube switches the 3D globe (Earth, terrain and tilt) on and off, and the choice is remembered", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "map controls");
  test.setTimeout(150_000); // terrain in a software-rendered browser is slow
  const errors = collectErrors(page);
  await login(page);
  await page.goto(`${APP}/fields`);
  await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap), undefined, { timeout: 30_000 });
  type M = { getPitch: () => number; getTerrain: () => unknown; getProjection: () => { type?: unknown } | undefined };
  const state = () => page.evaluate(() => { const m = (window as unknown as { __agsMap: M }).__agsMap; return { tilted: m.getPitch() > 30, terrain: !!m.getTerrain(), globe: m.getProjection()?.type === "globe" || JSON.stringify(m.getProjection()?.type ?? "").includes('10,"vertical-perspective",12,"mercator"') }; }); // the globe preset (a sphere, flattening into Mercator from zoom 12)
  await page.getByRole("button", { name: "3D view" }).click();
  await expect.poll(state, { timeout: 25_000 }).toEqual({ tilted: true, terrain: true, globe: true });
  await expect(page.getByRole("button", { name: "2D view" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap), undefined, { timeout: 30_000 });
  await expect.poll(state, { timeout: 25_000 }).toMatchObject({ terrain: true, globe: true }); // restored once the map has loaded
  await page.getByRole("button", { name: "2D view" }).click();
  await expect.poll(state, { timeout: 25_000 }).toEqual({ tilted: false, terrain: false, globe: false });
  await expect(page.getByRole("button", { name: "Show all fields" })).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe("map 3D move", () => {
  test.use({ reducedMotion: "no-preference" });
  test("2D ↔ 3D is one continuous move: Web Mercator blends into the globe and back, never a cut", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "map controls");
    test.setTimeout(150_000);
    const errors = collectErrors(page);
    await login(page);
    await page.addInitScript(() => localStorage.setItem("ags.map.3d", "0"));
    await page.goto(`${APP}/fields`);
    await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap), undefined, { timeout: 30_000 });
    type M = { getPitch: () => number; getTerrain: () => { exaggeration?: number } | null; getProjection: () => { type?: unknown } | undefined; on: (e: string, f: () => void) => void };
    // record the projection, the terrain and the tilt on every rendered frame of the move
    await page.evaluate(() => {
      const m = (window as unknown as { __agsMap: M }).__agsMap;
      const w = window as unknown as { __frames: string[] };
      w.__frames = [];
      m.on("render", () => w.__frames.push(JSON.stringify([m.getProjection()?.type, m.getTerrain()?.exaggeration ?? 0, Math.round(m.getPitch())])));
      // count terrain and projection rebuilds (each one reloads tiles / the render pipeline: a flash)
      const mm = m as unknown as Record<string, (...a: unknown[]) => unknown>, c = window as unknown as { __rebuilds: number };
      c.__rebuilds = 0;
      for (const k of ["setTerrain", "setProjection"]) { const f = mm[k].bind(m); mm[k] = (...a: unknown[]) => { c.__rebuilds++; return f(...a); }; }
    });
    await page.getByRole("button", { name: "3D view" }).click();
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: "2D view" }).click();
    // the move ends flat: no terrain, no tilt
    await expect.poll(() => page.evaluate(() => { const f = (window as unknown as { __frames: string[] }).__frames; return f[f.length - 1]; }), { timeout: 15_000 }).toMatch(/,0,0\]$/);
    const frames = await page.evaluate(() => (window as unknown as { __frames: string[] }).__frames.map((f) => JSON.parse(f) as [unknown, number, number]));
    // the projection never flips to a plain name mid-way (that rebuilds it and reloads every tile: a flash)
    // the terrain is made once going up and removed once at the end; the projection is never rebuilt
    expect(await page.evaluate(() => (window as unknown as { __rebuilds: number }).__rebuilds)).toBeLessThanOrEqual(2);
    const plain = frames.filter(([t]) => typeof t === "string");
    expect(plain, "no plain-name projection during the move").toHaveLength(0);
    // the terrain rises and sinks gradually, and the move ends flat
    const ex = frames.map((f) => f[1]);
    expect(ex.some((e) => e > 0.01 && e < 1.59), "terrain in between").toBe(true);
    expect(errors).toEqual([]);
  });
});

test("2D: dragging with the right mouse button turns the map and starts the 3D view", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse");
  await login(page);
  await page.addInitScript(() => localStorage.setItem("ags.map.3d", "0"));
  await page.goto(`${APP}/fields`);
  await page.waitForFunction(() => Boolean((window as unknown as { __agsMap?: unknown }).__agsMap), undefined, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "3D view" })).toBeVisible();
  const box = (await page.locator(".maplibregl-canvas").boundingBox())!;
  const x = box.x + box.width * 0.6, y = box.y + box.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "right" });
  for (let i = 1; i <= 10; i++) { await page.mouse.move(x + i * 12, y - i * 6); await page.waitForTimeout(30); }
  await page.mouse.up({ button: "right" });
  await expect(page.getByRole("button", { name: "2D view" })).toBeVisible(); // now in 3D
  const cam = await page.evaluate(() => { const m = (window as unknown as { __agsMap: { getBearing(): number; getPitch(): number } }).__agsMap; return [m.getBearing(), m.getPitch()]; });
  expect(Math.abs(cam[0]) + cam[1], "the map turned or tilted with the drag").toBeGreaterThan(3);
});

// Phone: menus and panels are never covered by other parts of the screen and never run off it
test("phone: menus and panels sit on top and inside the screen", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone layout");
  test.setTimeout(120_000);
  await login(page);
  type Box = { x: number; y: number; width: number; height: number };
  const onTop = (sel: string) => page.evaluate((sel) => {
    const m = document.querySelector(sel); if (!m) return "missing";
    const r = m.getBoundingClientRect();
    if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) return `outside ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`;
    for (let x = 0.1; x < 1; x += 0.2) for (let y = 0.1; y < 1; y += 0.2) {
      const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
      if (hit && !m.contains(hit)) return `covered by ${String(hit.className).split(" ")[0] || hit.tagName}`;
    }
    return "ok";
  }, sel);
  let fieldUrl = "";
  const field = async () => {
    if (fieldUrl) await page.goto(fieldUrl);
    else {
      await page.goto(`${APP}/fields`);
      await page.locator(".wx-row").filter({ hasText: "Pivot 1" }).first().click();
    }
    await expect(page.getByRole("button", { name: "More actions" })).toBeVisible({ timeout: 20_000 });
    fieldUrl = page.url();
    await page.waitForTimeout(800); // the sheet settles
  };

  // the field's menu (sheet peeking at the bottom) opens where it fits
  await field();
  await page.getByRole("button", { name: "More actions" }).click();
  await expect.poll(() => onTop(".fdx-menu"), { timeout: 10_000 }).toBe("ok");
  await page.keyboard.press("Escape");

  // the map's layer panel and layer picker are not covered by the image dates or the field sheet
  await field();
  await page.getByRole("button", { name: "Layers and basemap" }).click();
  await expect.poll(() => onTop(".gis-layer-panel")).toBe("ok");
  await field();
  await page.locator(".map-layer-picker button").first().click();
  await expect.poll(() => onTop(".map-layer-menu")).toBe("ok");
  // a family is a colour tab: its indices show in place, inside the menu, which stops above the field panel
  await page.locator(".map-layer-menu").getByRole("tab", { name: "Index", exact: true }).tap();
  await page.locator(".map-layer-menu").getByRole("tab", { name: "Open water" }).tap();
  await expect(page.locator(".map-layer-menu .ift-list")).toContainText("NDWI");
  const [menuBox, sheetBox] = await Promise.all([page.locator(".map-layer-menu").boundingBox(), page.locator(".fdx, .ws-dock, .field-sheet").first().boundingBox()]);
  if (menuBox && sheetBox && sheetBox.y > menuBox.y) expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(sheetBox.y + 1);

  // the search results fit the screen
  await page.goto(`${APP}/fields`);
  await page.getByPlaceholder(/Find a field/).first().fill("Pivot");
  await expect.poll(() => onTop(".wx-top-search-list")).toBe("ok");

  // selecting fields in the list shows the selection chip (✕ · count · area · ⋮) at the top of the list
  await page.goto(`${APP}/fields`);
  const showList = page.getByRole("button", { name: "Show field list" });
  const row = page.getByRole("button", { name: /^Select Pivot 2$/ });
  await expect(showList.or(row).first()).toBeVisible({ timeout: 20_000 });
  if (await showList.isVisible()) await showList.click();
  await page.getByRole("button", { name: /^Select Pivot 2$/ }).or(page.getByRole("checkbox", { name: /Pivot 2/ })).first().click();
  await expect.poll(() => onTop(".ws-sel")).toBe("ok");
  const box = (await page.locator(".ws-sel").boundingBox()) as Box;
  expect(box.y + box.height).toBeLessThanOrEqual(844);
});

test("phone: the Advisor is a tab, Analytics moves to More, general questions come from the agronomy library", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone layout");
  await login(page);
  const bar = page.locator(".rail");
  for (const n of ["Map", "Fields", "Home", "Advisor"]) await expect(bar.getByRole("link", { name: n, exact: true })).toBeVisible();
  await expect(bar.getByRole("link", { name: "Analytics" })).toBeHidden();
  await expect(page.locator(".asst-fab")).toBeHidden();
  // the tabs read in this order: Map, Fields (the list), Home, Advisor, More (Operations is in More)
  await expect(bar.getByRole("link", { name: "Operations" })).toBeHidden();
  const xs = await Promise.all(["Map", "Fields", "Home", "Advisor"].map(async (n) => (await bar.getByRole("link", { name: n, exact: true }).boundingBox())!.x));
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  await bar.getByRole("link", { name: "Advisor" }).click();
  const box = page.getByRole("region", { name: "Advisor" });
  await box.getByLabel("Message").fill("How to control red palm weevil?");
  await box.getByLabel("Message").press("Enter");
  const ans = box.locator(".asst-msg.assistant").last();
  await expect(ans).toContainText(/Red palm weevil[\s\S]*Do:/, { timeout: 20_000 });
  await expect(ans).not.toContainText("general reference");
});
