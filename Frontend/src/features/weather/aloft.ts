import { dominantWind, type Spot } from "./analysis";
import { FORECAST_URL, limitPausedUntil, noteLimit, type ModelId, type Place } from "./openMeteo";

/**
 * Winds aloft: the model's wind on three pressure levels — 850 hPa (about 1.5 km), 700 hPa (about 3 km) and 500 hPa
 * (about 5.5 km) — at up to 16 of the view's points, for the current hour. With the 10 m wind it shows shear (how much
 * stronger the wind is above), which drives dust, spray drift and storm organisation.
 */
export const LEVELS = [850, 700, 500] as const;
export type Level = { hPa: number; heightM: number | null; mean: number; max: Spot; dominant: { from: number; speed: number; steadiness: number } | null };
export type Aloft = { levels: Level[]; shear: number | null; points: number };

const cache = new Map<string, Aloft>();

export async function windsAloft(places: Place[], model: ModelId, signal?: AbortSignal): Promise<Aloft | null> {
  if (!places.length) return null;
  const step = Math.max(1, Math.ceil(places.length / 16));
  const pts = places.filter((_, i) => i % step === 0);
  const vars = LEVELS.flatMap((l) => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]);
  const q = new URLSearchParams({
    latitude: pts.map((p) => p.lat.toFixed(3)).join(","), longitude: pts.map((p) => p.lon.toFixed(3)).join(","),
    hourly: vars.join(","), forecast_days: "1", past_days: "0", timeformat: "unixtime", wind_speed_unit: "kmh",
  });
  if (model !== "best_match") q.set("models", model);
  const url = `${FORECAST_URL}?${q}`;
  const hit = cache.get(url);
  if (hit) return hit;
  if (limitPausedUntil()) return null;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    let reason = `${res.status}`;
    try { reason = (await res.json()).reason ?? reason; } catch { /* not json */ }
    if (noteLimit(res.status, reason)) return null;
    throw new Error(`Open-Meteo: ${reason}`);
  }
  const body = await res.json();
  const raws = (Array.isArray(body) ? body : [body]) as { hourly: Record<string, (number | null)[]> }[];
  const now = Date.now() / 1000;
  const levels = LEVELS.map((l): Level | null => {
    const rows = raws.map((r, k) => {
      const t = (r.hourly.time ?? []) as number[];
      let i = t.findIndex((x) => x > now) - 1;
      if (i < 0) i = 0;
      return { p: pts[k], speed: r.hourly[`wind_speed_${l}hPa`]?.[i] ?? null, from: r.hourly[`wind_direction_${l}hPa`]?.[i] ?? null, z: r.hourly[`geopotential_height_${l}hPa`]?.[i] ?? null };
    }).filter((x) => typeof x.speed === "number" && typeof x.from === "number") as { p: Place; speed: number; from: number; z: number | null }[];
    if (!rows.length) return null;
    const max = rows.reduce((m, x) => (x.speed > m.speed ? x : m));
    const zs = rows.map((x) => x.z).filter((z): z is number => typeof z === "number");
    return {
      hPa: l, heightM: zs.length ? Math.round(zs.reduce((a, b) => a + b, 0) / zs.length) : null,
      mean: rows.reduce((a, x) => a + x.speed, 0) / rows.length, max: { lon: max.p.lon, lat: max.p.lat, v: max.speed },
      dominant: dominantWind(rows.map((x) => ({ speed: x.speed, from: x.from }))),
    };
  }).filter((x): x is Level => !!x);
  if (!levels.length) return null;
  const surface = pts.reduce((a, p) => a + p.current.wind, 0) / pts.length;
  const top = levels.find((x) => x.hPa === 500) ?? levels[levels.length - 1];
  const out = { levels, shear: top ? top.mean - surface : null, points: pts.length };
  cache.set(url, out);
  return out;
}
