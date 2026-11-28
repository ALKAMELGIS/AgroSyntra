import { useCallback, useEffect, useState } from "react";
import { API_BASE, authHeaders, type FieldT, type ZoneMapT } from "@/lib/api";
import { currentLang } from "@/lib/i18n";
import { zonePalette } from "@/gis/mapStyle";

/**
 * What the productivity report shows, shared by the map, the two cards and the zones table: one choice at a time (a zone,
 * or a stability part), one season or all, zones or the smooth gradient. Every change keeps the view it replaced, so
 * Undo steps back; Default is a change too, so it can be undone.
 */
export type PartId = "high" | "mid" | "low" | "varies";
export type ZoneSel = { type: "zone"; k: number } | { type: "zones"; ks: number[] } | { type: "part"; id: PartId } | null;

/** The classes a choice shows (zones / yield classes): one, several, or none for a part or nothing. */
export const selKs = (sel: ZoneSel): number[] => (sel?.type === "zone" ? [sel.k] : sel?.type === "zones" ? sel.ks : []);
/** Whether class `k` (of `n`) is shown by a choice. */
export function zoneChosen(sel: ZoneSel, k: number, n: number): boolean {
  if (!sel) return true;
  if (sel.type === "zone") return sel.k === k;
  if (sel.type === "zones") return sel.ks.includes(k);
  const mid = (n + 1) / 2;
  return sel.id === "high" ? k > mid : sel.id === "low" ? k < mid : sel.id === "mid" ? k === mid : true;
}
export type ZoneViewState = { sel: ZoneSel; season: number; mode: "classes" | "smooth" };
export const DEFAULT_VIEW: ZoneViewState = { sel: null, season: -1, mode: "classes" };

const same = (a: ZoneViewState, b: ZoneViewState) => JSON.stringify(a) === JSON.stringify(b);

export function useZoneView(resetKey: string | undefined) {
  const [st, setSt] = useState<{ view: ZoneViewState; hist: ZoneViewState[] }>({ view: DEFAULT_VIEW, hist: [] });
  useEffect(() => { setSt({ view: DEFAULT_VIEW, hist: [] }); }, [resetKey]); // another map: start fresh
  const go = useCallback((make: (cur: ZoneViewState) => ZoneViewState) => setSt((s) => {
    const next = make(s.view);
    return same(next, s.view) ? s : { view: next, hist: [...s.hist, s.view].slice(-20) };
  }), []);
  const set = useCallback((patch: Partial<ZoneViewState>) => go((cur) => ({ ...cur, ...patch })), [go]);
  const toggle = useCallback((sel: ZoneSel) => go((cur) => ({ ...cur, sel: JSON.stringify(cur.sel) === JSON.stringify(sel) ? null : sel })), [go]);
  const undo = useCallback(() => setSt((s) => (s.hist.length ? { view: s.hist[s.hist.length - 1], hist: s.hist.slice(0, -1) } : s)), []);
  const reset = useCallback(() => go(() => DEFAULT_VIEW), [go]);
  /** A click on a class: adds it to the classes shown, or takes it away (none left: the whole field again). */
  const pickClass = useCallback((k: number) => go((cur) => {
    const ks = selKs(cur.sel);
    const next = ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k].sort((a, b) => a - b);
    return { ...cur, sel: !next.length ? null : next.length === 1 ? { type: "zone", k: next[0] } : { type: "zones", ks: next } };
  }), [go]);
  const clearSel = useCallback(() => go((cur) => ({ ...cur, sel: null })), [go]);
  return { view: st.view, set, toggle, pickClass, clearSel, undo, reset, canUndo: st.hist.length > 0, steps: st.hist.length, isDefault: same(st.view, DEFAULT_VIEW) };
}
export type ZoneView = ReturnType<typeof useZoneView>;

/* ------------------------------------------------------------------ the pixel grid (zoning.zone_grid) */

export type ZoneGrid = {
  w: number; h: number; n: number; pixelHa: number;
  classes: Uint8Array; parts: Uint8Array | null; seasons: { label: string; classes: Uint8Array }[];
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const PART_CODE: Record<PartId, number> = { high: 1, mid: 2, low: 3, varies: 4 };

/** The map's pixel grid, or null when the map was built before grids were kept (or edited by hand). */
export function useZoneGrid(zm: (ZoneMapT & { grid_url?: string | null }) | undefined): ZoneGrid | null | undefined {
  const [grid, setGrid] = useState<ZoneGrid | null | undefined>(undefined);
  const url = zm?.grid_url;
  useEffect(() => {
    if (!zm) return;
    if (!url) { setGrid(null); return; }
    let live = true;
    setGrid(undefined);
    fetch(`${API_BASE}${url}`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((g) => {
        if (!live) return;
        if (!g) { setGrid(null); return; }
        setGrid({ w: g.w, h: g.h, n: g.n_zones, pixelHa: g.pixel_ha, classes: unb64(g.classes), parts: g.parts ? unb64(g.parts) : null,
          seasons: (g.seasons ?? []).map((s: { label: string; classes: string }) => ({ label: s.label, classes: unb64(s.classes) })) });
      })
      .catch(() => live && setGrid(null));
    return () => { live = false; };
  }, [zm?.id, url]); // eslint-disable-line react-hooks/exhaustive-deps
  return grid;
}

/** Which pixels the view's choice covers (and the zone of each pixel in the season shown). */
export function chosenMask(g: ZoneGrid, v: ZoneViewState): { zone: Uint8Array; on: (i: number) => boolean } {
  const zone = v.season >= 0 && g.seasons[v.season] ? g.seasons[v.season].classes : g.classes;
  const sel = v.sel;
  const on = !sel ? (i: number) => zone[i] > 0
    : sel.type === "zone" ? (i: number) => zone[i] === sel.k
    : sel.type === "zones" ? (i: number) => sel.ks.includes(zone[i])
    : g.parts ? (i: number) => g.parts![i] === PART_CODE[sel.id]
    : (i: number) => zone[i] > 0;
  return { zone, on };
}

/** How much and where: area, share, compass side of the field and its separate patches. */
export type Where = { ha: number; pct: number; side: string; patches: number; largestHa: number };
export function whereOf(g: ZoneGrid, on: (i: number) => boolean): Where | null {
  const { w, h } = g;
  let n = 0, all = 0, sx = 0, sy = 0, ax = 0, ay = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (g.classes[i] === 0) continue;
    all++; ax += x; ay += y;
    if (on(i)) { n++; sx += x; sy += y; }
  }
  if (!n || !all) return null;
  // separate patches (4-neighbour), ignoring specks under 0.05 ha
  const seen = new Uint8Array(w * h), sizes: number[] = [], minPx = Math.max(1, Math.round(0.05 / g.pixelHa));
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || g.classes[i] === 0 || !on(i)) continue;
    let size = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const px = p % w, py = (p - px) / w;
      for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1]) {
        if (q >= 0 && !seen[q] && g.classes[q] !== 0 && on(q)) { seen[q] = 1; stack.push(q); }
      }
    }
    if (size >= minPx) sizes.push(size);
  }
  sizes.sort((a, b) => b - a);
  // side: the chosen area's centre against the field's centre, in grid rows (north up)
  const dx = sx / n - ax / all, dy = sy / n - ay / all, r = Math.max(w, h) / 2;
  return { ha: n * g.pixelHa, pct: (n / all) * 100, side: sideOf(dx, dy, r, n / all), patches: sizes.length || 1, largestHa: (sizes[0] ?? n) * g.pixelHa };
}

const SIDES = {
  en: ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"],
  ar: ["الشرق", "الشمال الشرقي", "الشمال", "الشمال الغربي", "الغرب", "الجنوب الغربي", "الجنوب", "الجنوب الشرقي"],
};
function sideOf(dx: number, dy: number, radius: number, share: number): string {
  const ar = currentLang() === "ar";
  if (share > 0.8) return ar ? "معظم الحقل" : "most of the field";
  if (Math.hypot(dx, dy) < radius * 0.12) return ar ? "موزعة في الحقل" : "spread over the field";
  const a = ((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360;
  return (ar ? SIDES.ar : SIDES.en)[Math.round(a / 45) % 8];
}

/** The map image for the view: zones in their colours (or the smooth map), the chosen area bright and the rest faint. */
export function renderView(g: ZoneGrid, v: ZoneViewState, smooth: HTMLImageElement | null): string | null {
  const cv = document.createElement("canvas");
  cv.width = g.w; cv.height = g.h;
  const ctx = cv.getContext("2d");
  if (!ctx) return null;
  const { zone, on } = chosenMask(g, v);
  const dimmed = !!v.sel;
  let img: ImageData;
  // the smooth map may be drawn finer than the grid (a whole number of image pixels per grid cell)
  const up = smooth && smooth.naturalWidth % g.w === 0 ? smooth.naturalWidth / g.w : 0;
  if (v.mode === "smooth" && v.season < 0 && smooth && up >= 1 && smooth.naturalHeight === g.h * up) {
    const W = g.w * up, H = g.h * up;
    cv.width = W; cv.height = H;
    ctx.drawImage(smooth, 0, 0);
    img = ctx.getImageData(0, 0, W, H);
    if (dimmed) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!on(Math.floor(y / up) * g.w + Math.floor(x / up))) img.data[(y * W + x) * 4 + 3] = Math.round(img.data[(y * W + x) * 4 + 3] * 0.22);
    }
  } else {
    img = ctx.createImageData(g.w, g.h);
    const pal = zonePalette(g.n).map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
    for (let i = 0; i < g.w * g.h; i++) {
      const k = zone[i];
      if (!k) continue;
      const c = pal[k - 1] ?? [136, 136, 136];
      img.data.set([c[0], c[1], c[2], dimmed && !on(i) ? 56 : 255], i * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL("image/png");
}

/** Without a pixel grid (older or edited maps): the zones as shapes, the chosen class bright and the rest faint. */
export function zoneShapes(zm: ZoneMapT, v: ZoneViewState): GeoJSON.FeatureCollection | null {
  if (!zm.geojson) return null;
  const pal = zonePalette(zm.n_zones);
  const chosen = (k: number) => zoneChosen(v.sel, k, zm.n_zones);
  return { type: "FeatureCollection", features: zm.geojson.features.map((f) => {
    const k = Number(f.properties?.zone ?? f.properties?.zone_class);
    const hex = pal[k - 1] ?? "#888888";
    const a = chosen(k) ? 1 : 0.2;
    const [r, g2, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return { ...f, properties: { ...f.properties, color: `rgba(${r},${g2},${b},${a})` } };
  }) };
}

/** Where a class lies without a grid: the share-weighted centre of its zone shapes against the field's bbox. */
export function whereFromShapes(zm: ZoneMapT, field: FieldT, k: (cls: number) => boolean): Where | null {
  if (!zm.geojson) return null;
  const rows = zm.zones.filter((z) => k(z.zone_class));
  const total = zm.zones.reduce((s, z) => s + z.area_ha, 0);
  const ha = rows.reduce((s, z) => s + z.area_ha, 0);
  if (!ha || !total) return null;
  let sx = 0, sy = 0, sw = 0;
  for (const f of zm.geojson.features) {
    if (!k(Number(f.properties?.zone ?? f.properties?.zone_class))) continue;
    const g = f.geometry as GeoJSON.MultiPolygon | GeoJSON.Polygon;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    for (const p of polys) for (const [x, y] of p[0]) { sx += x; sy += y; sw++; }
  }
  if (!sw) return null;
  const [w, s, e, n] = field.bbox;
  const cx = (w + e) / 2, cy = (s + n) / 2, kx = Math.cos((cy * Math.PI) / 180);
  const dx = (sx / sw - cx) * kx, dy = -(sy / sw - cy); // grid-like: y grows southwards
  const r = Math.max((e - w) * kx, n - s) / 2;
  return { ha, pct: (ha / total) * 100, side: sideOf(dx, dy, r, ha / total), patches: rows.length, largestHa: Math.max(...rows.map((z) => z.area_ha)) };
}

/** Area and share of each zone in the view's season (pixel counts), for the table and the season bar. */
export function sharesOf(g: ZoneGrid, season: number): { ha: number; pct: number }[] {
  const zone = season >= 0 && g.seasons[season] ? g.seasons[season].classes : g.classes;
  const counts = new Array(g.n + 1).fill(0);
  let all = 0;
  for (let i = 0; i < zone.length; i++) if (zone[i]) { counts[zone[i]]++; all++; }
  return counts.slice(1).map((c) => ({ ha: c * g.pixelHa, pct: all ? (c / all) * 100 : 0 }));
}

/** Hectares of each stability part, from the grid. */
export function partsOf(g: ZoneGrid): Record<PartId, number> | null {
  if (!g.parts) return null;
  const c = [0, 0, 0, 0, 0];
  for (let i = 0; i < g.parts.length; i++) c[g.parts[i]]++;
  return { high: c[1] * g.pixelHa, mid: c[2] * g.pixelHa, low: c[3] * g.pixelHa, varies: c[4] * g.pixelHa };
}
