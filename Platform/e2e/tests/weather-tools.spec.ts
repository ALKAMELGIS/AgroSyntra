import { expect, test, type Page, type Route } from "@playwright/test";
import { APP, collectErrors, login } from "./helpers";

/**
 * A local stand-in for Open-Meteo. Small requests (fields, a point) get one known profile: 22 °C now with light wind,
 * rain 5 hours from now, a 36 °C afternoon tomorrow, ET₀ 6 mm a day. Grid requests get three kinds of cells so every
 * layer has something to paint (hot, frosty and wet / raining).
 */
const H = 3600;

/** Chrome over the map (other than the map tools) that the weather column overlaps; [] = none. */
async function weatherOverlaps(page: Page) {
  return page.evaluate(() => {
    const col = document.querySelector<HTMLElement>(".wt-cards");
    const map = document.querySelector<HTMLElement>(".gis-map");
    if (!col || !map) return ["no column"];
    const c = col.getBoundingClientRect();
    const m = map.getBoundingClientRect();
    const stage = map.parentElement?.parentElement ?? document.body;
    const out: string[] = [];
    for (const o of stage.querySelectorAll<HTMLElement>("*")) {
      if (col.contains(o) || o.contains(col) || o.closest(".wt-root, .maplibregl-canvas-container, .maplibregl-control-container")) continue;
      const st = getComputedStyle(o);
      if (!["absolute", "fixed", "sticky"].includes(st.position) || st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) continue;
      const r = o.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width * r.height > m.width * m.height * 0.5) continue;
      const ix = Math.min(c.right, r.right) - Math.max(c.left, r.left), iy = Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top);
      if (ix > 1 && iy > 1 && c.height > 0) out.push(`${o.className.toString().slice(0, 40) || o.tagName} ${Math.round(ix)}x${Math.round(iy)}`);
    }
    return out;
  });
}
function place(lat: number, lon: number, kind: "normal" | "hot" | "cold" | "wet", model: string | null) {
  const now = Math.floor(Date.now() / 1000 / H) * H;
  const day0 = Math.floor(now / 86400) * 86400 - 86400; // past_days=1, UTC
  const n = 24 * 5;
  const time = Array.from({ length: n }, (_, i) => day0 + i * H);
  const shift = model === "gfs_seamless" ? 1 : 0;
  const t = time.map((tt) => {
    if (kind === "hot") return 38 + shift;
    if (kind === "cold") return 1 + shift;
    const hour = new Date(tt * 1000).getUTCHours();
    const tomorrow = tt >= Math.floor(now / 86400) * 86400 + 86400 && tt < Math.floor(now / 86400) * 86400 + 2 * 86400;
    return tomorrow && hour >= 12 && hour <= 16 ? 36 : 22 + shift;
  });
  const nowIdx = time.indexOf(now);
  const rain = time.map((_, i) => (kind === "wet" ? 2 : kind === "normal" && i === nowIdx + 5 ? 1 : 0));
  const rh = time.map(() => (kind === "wet" ? 95 : 50));
  const days = Array.from({ length: 5 }, (_, d) => day0 + d * 86400);
  const dayVals = (f: (a: number[]) => number, arr: number[]) => days.map((d) => f(arr.filter((_, i) => time[i] >= d && time[i] < d + 86400)));
  return {
    latitude: lat, longitude: lon, utc_offset_seconds: 0,
    current: { time: now, temperature_2m: t[nowIdx], apparent_temperature: t[nowIdx], relative_humidity_2m: rh[nowIdx], precipitation: rain[nowIdx], weather_code: kind === "wet" ? 63 : 2,
      cloud_cover: kind === "wet" ? 95 : kind === "cold" ? 60 : 10, wind_speed_10m: kind === "hot" ? 18 : 8, wind_direction_10m: 270, wind_gusts_10m: 12, is_day: 1 },
    hourly: { time, temperature_2m: t, apparent_temperature: t, relative_humidity_2m: rh, precipitation: rain, precipitation_probability: rain.map((r) => (r ? 80 : 5)),
      weather_code: rain.map((r) => (r ? 61 : 2)), cloud_cover: time.map(() => 30), wind_speed_10m: time.map(() => 8), wind_direction_10m: time.map(() => 270),
      wind_gusts_10m: time.map(() => 12), et0_fao_evapotranspiration: time.map(() => (kind === "hot" ? 0.6 : kind === "wet" ? 0.1 : 0.25)) },
    daily: { time: days, weather_code: days.map(() => 2), temperature_2m_max: dayVals((a) => Math.max(...a), t), temperature_2m_min: dayVals((a) => Math.min(...a), t),
      precipitation_sum: dayVals((a) => a.reduce((s, v) => s + v, 0), rain), precipitation_probability_max: days.map(() => 20), et0_fao_evapotranspiration: days.map(() => 6) },
  };
}
async function stubOpenMeteo(page: Page) {
  const calls: { n: number; model: string | null }[] = [];
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, async (route: Route) => {
    const u = new URL(route.request().url());
    const lats = u.searchParams.get("latitude")!.split(",").map(Number), lons = u.searchParams.get("longitude")!.split(",").map(Number);
    const model = u.searchParams.get("models");
    calls.push({ n: lats.length, model });
    // a place's weather follows its position (the layer asks only for lattice points it has not got yet), the point tool's single place is normal
    const grid = lats.length > 1;
    const kindAt = (la: number, lo: number) => (["hot", "cold", "wet", "normal"] as const)[(((Math.round(la * 100) + 3 * Math.round(lo * 100)) % 4) + 4) % 4];
    const body = lats.map((la, i) => place(la, lons[i], grid ? kindAt(la, lons[i]) : "normal", model));
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body.length === 1 ? body[0] : body) });
  });
  await page.route(/photon\.komoot\.io\/reverse/, (route: Route) => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ features: [{ properties: { type: "city", city: "Habshan", state: "Abu Dhabi Emirate" } }] }) }));
  return calls;
}

for (const lang of ["en", "ar"] as const) {
  test(`weather tools: field card, layers, model, point (${lang})`, async ({ page }, info) => {
    test.setTimeout(150_000);
    const T = (en: string, ar: string) => (lang === "ar" ? ar : en);
    const errors = collectErrors(page);
    const calls = await stubOpenMeteo(page);
    await login(page);
    await page.addInitScript((l) => { localStorage.setItem("ags.lang", l); if (!sessionStorage.getItem("wt-fresh")) { sessionStorage.setItem("wt-fresh", "1"); localStorage.removeItem("ags.wx.tools"); localStorage.removeItem("ags.wx.model"); } }, lang);
    const fields = await page.evaluate(async () => {
      const raw = localStorage.getItem("ags.session") ?? sessionStorage.getItem("ags.session");
      const s = raw ? JSON.parse(raw) : null;
      const r = await fetch("/api/v1/fields", { headers: s ? { Authorization: `Bearer ${s.access_token}`, "X-Org-Id": s.org_id } : {} });
      return (await r.json()) as { id: string; name: string; area_ha: number; latest_ndvi: number | null; centroid: [number, number] }[];
    });
    const f = fields.find((x) => x.latest_ndvi != null) ?? fields[0];
    await page.goto(`${APP}/fields/${f.id}`);
    await expect(page.locator(".fdx-title, .fs-head").first()).toBeVisible({ timeout: 30000 });
    await page.keyboard.press("Escape"); // the field page steps aside (minimised) and leaves the map with the field selected
    const tool = page.getByRole("button", { name: T("Live weather on the fields", "الطقس المباشر على الحقول") });
    await expect(tool).toBeVisible({ timeout: 30000 });
    await tool.click();

    // the field's weather: the point tool, a click inside the field → that field's card (now, spraying with "until",
    // the 3-day risks, the field's water use). The same click never opens the field's status page.
    const urlBefore = page.url();
    await page.getByRole("button", { name: T("Weather at a point", "الطقس في نقطة"), exact: true }).click();
    const at = await page.evaluate((c) => { const m = (window as unknown as { __agsMap: { project: (ll: [number, number]) => { x: number; y: number }; getCanvas: () => HTMLCanvasElement } }).__agsMap; const p = m.project(c); const r = m.getCanvas().getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, f.centroid);
    await page.mouse.click(at.x, at.y);
    const card = page.getByTestId("wt-point-card");
    await expect(card).toBeVisible();
    expect(page.url(), "a weather pick does not open the field page").toBe(urlBefore);
    await expect(card).toContainText(T(f.name, f.name));
    await expect(card.getByTestId("wt-place")).toContainText("Habshan, Abu Dhabi Emirate");
    await expect(card.getByTestId("wt-spray")).toContainText(T("Good until", "مناسب حتى"));
    // it stands on its pin (a pop-up with a tail), not in a side column
    const pinBox = (await page.locator(".wt-pin").first().boundingBox())!, cardBox = (await card.boundingBox())!;
    if ((info.project.name) !== "phone") {
      expect(pinBox.x + pinBox.width / 2, "the pop-up is over its pin").toBeGreaterThan(cardBox.x);
      // and clear of every control on the map: the chips at the top, the rails, the date strip, the legends
      const hits = await page.evaluate(() => {
        const c = document.querySelector("[data-testid=wt-point-card]")!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>(".fmc, .gis-controls, .wt-rail, .wt-key, .wt-keyb, .ixd-strip, .ixd-legend, .ixd-bar, .gis-legend, .vramp-v, .asst-fab, .wt-hint-pick")]
          .filter((o) => { const r = o.getBoundingClientRect(); return r.width && r.height && Math.min(c.right, r.right) - Math.max(c.left, r.left) > 1 && Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top) > 1; })
          .map((o) => o.className.toString().slice(0, 30));
      });
      expect(hits, "the pop-up covers no control").toEqual([]);
    }
    await expect(card.locator(".wt-hours li")).toHaveCount(6);
    await expect(card.locator(".wt-days li")).toHaveCount(4);
    expect(await weatherOverlaps(page), "the open card overlaps nothing").toEqual([]);
    await page.keyboard.press("Escape"); // the point tool off, its pin gone
    await expect(card).toBeHidden();

    // every layer paints and its legend matches
    // the icon opened the rail of layers (round buttons) and turned the weather on with the last layer
    const legend = page.getByTestId("wt-legend");
    // (on phones the point tool closed the rail: open it again)
    if (!(await page.locator(".wt-rail").count())) await page.getByRole("button", { name: T("Live weather on the fields", "الطقس المباشر على الحقول") }).click();
    const pick = (id: string) => page.getByTestId(`wt-layer-${id}`).click();
    for (const id of ["temperature", "wind", "rain", "clouds", "humidity", "et0", "heat", "frost", "disease", "spray"]) {
      if (id !== "temperature") await pick(id);
      await expect(legend).toHaveAttribute("data-layer", id);
      await expect.poll(() => page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>("[data-testid=wt-layer-canvas]");
        if (!c || !c.width) return 0;
        const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
      }), { message: `layer ${id} paints` }).toBeGreaterThan(50);
    }
    await expect(page.locator(".wt-extreme")).toHaveCount(0); // spray is a mask layer: no warmest / coolest labels
    await pick("temperature");
    // the grid is a fixed lattice no finer than 0.01° (the models' own scale): over one field few model points are in view,
    // so step out to the farm to see the warmest / coolest labels
    await page.evaluate(() => (window as unknown as { __agsMap: { setZoom(z: number): void; getZoom(): number } }).__agsMap.setZoom((window as unknown as { __agsMap: { getZoom(): number } }).__agsMap.getZoom() - 2));
    await expect(page.locator(".wt-extreme")).toHaveCount(2);
    // the opacity slider under the key: solid by default, lighter on demand, remembered
    const alphaAt = () => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>("[data-testid=wt-layer-canvas]")!; const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let m = 0; for (let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; });
    const solid = await alphaAt();
    expect(solid).toBeGreaterThan(200);
    // opacity is one icon under the key; the slider opens from it
    await expect(page.getByTestId("wt-opacity")).toHaveCount(0);
    if (info.project.name !== "phone") {
      await expect(page.getByTestId("wt-opacity-btn")).toBeVisible();
      await page.getByTestId("wt-opacity-btn").click();
      await page.getByTestId("wt-opacity").fill("40");
      await expect.poll(alphaAt).toBeLessThan(120);
      await page.getByTestId("wt-opacity").fill("85");
    }
    // turned / tilted (3D): the layer is an image on the ground drawn by the map (a screen canvas cannot follow a
    // perspective view), and back on the flat map it is the canvas again
    type TM = { easeTo(o: object): void; getSource(id: string): unknown };
    await page.evaluate(() => (window as unknown as { __agsMap: TM }).__agsMap.easeTo({ pitch: 50, bearing: -20, duration: 0 }));
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __agsMap: TM }).__agsMap.getSource("wt-ground"))), { timeout: 8000 }).toBe(true);
    await expect(page.getByTestId("wt-layer-canvas")).toBeHidden();
    await page.evaluate(() => (window as unknown as { __agsMap: TM }).__agsMap.easeTo({ pitch: 0, bearing: 0, duration: 0 }));
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __agsMap: TM }).__agsMap.getSource("wt-ground"))), { timeout: 8000 }).toBe(false);
    await expect(page.getByTestId("wt-layer-canvas")).toBeVisible();

    // a pan makes no grid request until the map stops
    await page.waitForTimeout(800);
    const settled = calls.length;
    const box = (await page.locator(".gis-canvas canvas, .maplibregl-canvas").first().boundingBox())!;
    // a spot where the map itself is under the pointer (not a card or a strip)
    const findFree = () => page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>(".maplibregl-canvas")!;
      const b = c.getBoundingClientRect();
      for (let fy = 0.5; fy > 0.1; fy -= 0.04) for (let fx = 0.85; fx > 0.1; fx -= 0.05) {
        const x = b.left + b.width * fx, y = b.top + b.height * fy;
        if (document.elementFromPoint(x, y) === c && document.elementFromPoint(x - 70, y - 40) === c) return { x, y };
      }
      return null;
    });
    const free = await findFree();
    expect(free, "some of the map stays free of the weather column").not.toBeNull();
    await page.mouse.move(free!.x, free!.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) { await page.mouse.move(free!.x - i * 8, free!.y - i * 5); await page.waitForTimeout(60); }
    expect(calls.length).toBe(settled);
    await page.mouse.up();
    // after it stops, at most one request, and only for lattice points not fetched yet (a short pan often needs none)
    await page.waitForTimeout(1500);
    expect(calls.length - settled).toBeLessThanOrEqual(1);
    if (calls.length > settled) expect(calls[calls.length - 1].n).toBeLessThan(calls[settled - 1].n);
    // the analysis of the view: where / when / how strong, the wet cells flagged as forecast heavy rain with their rule
    if (!(await page.getByTestId("wt-analysis-btn").isVisible())) await page.getByRole("button", { name: T("Live weather on the fields", "الطقس المباشر على الحقول") }).click();
    await page.getByTestId("wt-analysis-btn").click();
    const an = page.getByTestId("wt-analysis");
    await expect(an).toBeVisible();
    await expect(an).toContainText(T("Rain, next 24 h", "المطر، 24 س القادمة"));
    await expect(an.locator(".wa-risks li").filter({ hasText: T("Heavy rain", "مطر غزير") })).toHaveCount(1);
    await expect(an.locator(".wa-risks li .wa-when.forecast").first()).toBeVisible();
    await expect(an.locator(".wa-chart")).toBeVisible();
    await expect(an.locator(".wa-bars li")).toHaveCount(4);
    await page.screenshot({ path: `test-results/wt-analysis-${lang}-${info.project.name}.png` });
    // the report: ten sections, the period and the sources
    const [rep] = await Promise.all([page.waitForEvent("popup"), an.getByTestId("wt-analysis-report").click()]);
    await expect(rep.locator("h2").first()).toContainText("1. Executive summary", { timeout: 15_000 });
    await expect(rep.locator("h2")).toHaveCount(11);
    await rep.close();
    await an.getByRole("button", { name: T("Close", "إغلاق") }).click();
    await expect(an).toHaveCount(0);
    await page.screenshot({ path: `test-results/wt-${lang}-${info.project.name}.png` });

    // point tool: pin + card; Esc clears
    await page.getByRole("button", { name: T("Weather at a point", "الطقس في نقطة"), exact: true }).click();
    const spot = await findFree(); // found again: on phones the workspace may have slid after the drag
    expect(spot).not.toBeNull();
    await page.mouse.click(spot!.x, spot!.y);
    const pc = page.getByTestId("wt-point-card");
    await expect(pc).toBeVisible();
    await expect(pc.locator(".wt-hours li")).toHaveCount(6);
    expect(await weatherOverlaps(page), "the point card overlaps nothing").toEqual([]);
    await expect(pc.locator(".wt-days li")).toHaveCount(4);
    await expect(pc).toContainText(T("Spray window", "نافذة الرش"));
    await pc.screenshot({ path: `test-results/wt-point-${lang}-${info.project.name}.png` });
    await expect(page.locator(".wt-pin")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".wt-pin")).toHaveCount(0);
    await expect(pc).toBeHidden();

    // the weather stays on: closing the rail and reloading keep the layer; tapping the chosen layer again turns it off
    // (on phones the point tool already closed the rail)
    if (await page.locator(".wt-rail").count()) await page.getByRole("button", { name: T("Live weather on the fields", "الطقس المباشر على الحقول") }).click();
    await expect(page.locator(".wt-rail")).toHaveCount(0);
    await expect(legend).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("wt-legend")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: T("Live weather on the fields", "الطقس المباشر على الحقول") }).click();
    await page.getByTestId("wt-layer-temperature").click();
    await expect(page.getByTestId("wt-legend")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
