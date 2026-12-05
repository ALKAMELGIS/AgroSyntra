import type { Place } from "./openMeteo";

/**
 * Weather by administrative area: each model point is placed in its country (Natural Earth 1:50m boundaries, public
 * domain, loaded on first use) and the points of each country are summarised. A point-in-polygon test with even–odd
 * rings, so holes and islands are right.
 */
type Ring = [number, number][];
type Country = { name: string; bbox: [number, number, number, number]; polys: Ring[][] };
let countries: Promise<Country[]> | null = null;

async function load(): Promise<Country[]> {
  const [{ feature }, topo] = await Promise.all([import("topojson-client"), import("world-atlas/countries-50m.json")]);
  const t = (topo as { default?: unknown }).default ?? topo;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fc = feature(t as any, (t as any).objects.countries) as unknown as GeoJSON.FeatureCollection;
  return fc.features.flatMap((f) => {
    const g = f.geometry;
    if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return [];
    const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Ring[][];
    let w = 180, s = 90, e = -180, n = -90;
    for (const p of polys) for (const [x, y] of p[0]) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    return [{ name: String(f.properties?.name ?? ""), bbox: [w, s, e, n] as [number, number, number, number], polys }];
  });
}

/** Even–odd ray casting over every ring of a polygon (outer + holes). */
export function inPolygon(x: number, y: number, rings: Ring[]): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export type RegionStat = { name: string; points: number; tMean: number; tMax: number; windMax: number; gustMax: number | null; rain24: number; rain24Max: number };

/** The view's points grouped by country, with each country's temperature, wind and the next 24 h of rain. */
export async function byCountry(places: Place[]): Promise<RegionStat[]> {
  countries ??= load();
  const cs = await countries;
  const groups = new Map<string, Place[]>();
  for (const p of places) {
    const c = cs.find((k) => p.lon >= k.bbox[0] && p.lon <= k.bbox[2] && p.lat >= k.bbox[1] && p.lat <= k.bbox[3] && k.polys.some((poly) => inPolygon(p.lon, p.lat, poly)));
    const name = c?.name ?? "Sea";
    groups.set(name, [...(groups.get(name) ?? []), p]);
  }
  return [...groups.entries()].map(([name, ps]) => {
    const r24 = ps.map((p) => p.hourly.rain.slice(p.nowIndex, p.nowIndex + 24).reduce((a, b) => a + (b ?? 0), 0));
    const gusts = ps.map((p) => p.current.gust).filter((g): g is number => typeof g === "number");
    return {
      name, points: ps.length,
      tMean: ps.reduce((a, p) => a + p.current.t, 0) / ps.length, tMax: Math.max(...ps.map((p) => p.current.t)),
      windMax: Math.max(...ps.map((p) => p.current.wind)), gustMax: gusts.length ? Math.max(...gusts) : null,
      rain24: r24.reduce((a, b) => a + b, 0) / r24.length, rain24Max: Math.max(...r24),
    };
  }).sort((a, b) => b.points - a.points);
}
