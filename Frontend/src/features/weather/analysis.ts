import type { Place } from "./openMeteo";

/**
 * Weather analysis of the area on the map, from the same model grid the layer is drawn from. It answers: where is it
 * hottest / windiest / wettest, when, how strong, how it changes, and what to watch. Everything is computed from model
 * values (Open-Meteo): the hours before now are the model's analysis of what happened, not station observations, and
 * the hours after now are forecast. Each result keeps its place, its time and its unit.
 */
export type Spot = { lon: number; lat: number; v: number; time?: number };
export type Stat = { min: Spot; max: Spot; mean: number };
export type Series = { time: number[]; mean: number[]; max: number[]; min: number[] };
export type RiskKind = "heavy_rain" | "strong_wind" | "heat" | "cold" | "thunder" | "pressure";
export type Risk = { kind: RiskKind; when: "now" | "forecast"; level: 1 | 2; where: Spot; points: number; rule: string };
export type Analysis = {
  points: number;
  missing: string[];
  nowTime: number;
  from: number;
  to: number;
  temp: { now: Stat; next24: { max: Spot; min: Spot }; series: Series };
  wind: { now: Stat; gust24: Spot | null; dominant: { from: number; speed: number; steadiness: number } | null; series: Series };
  rain: { past24: { mean: number; max: Spot }; next24: { mean: number; max: Spot; wetShare: number }; peakHour: Spot | null; series: Series };
  pressure: { now: Stat; change24: { rise: Spot; fall: Spot } } | null;
  humidity: Stat;
  clouds: { mean: number };
  risks: Risk[];
};

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

function stat(ps: Place[], val: (p: Place) => number | null | undefined): Stat | null {
  let lo: Spot | null = null, hi: Spot | null = null, sum = 0, n = 0;
  for (const p of ps) {
    const v = val(p);
    if (!finite(v)) continue;
    sum += v; n++;
    if (!lo || v < lo.v) lo = { lon: p.lon, lat: p.lat, v };
    if (!hi || v > hi.v) hi = { lon: p.lon, lat: p.lat, v };
  }
  return n ? { min: lo!, max: hi!, mean: sum / n } : null;
}

const sum = (a: (number | null)[], i0: number, i1: number) => {
  let s = 0;
  for (let i = Math.max(0, i0); i < Math.min(a.length, i1); i++) s += a[i] ?? 0;
  return s;
};

/** The mean wind of many readings as a vector: where it blows FROM (meteorological degrees), its speed, and how
 *  steady the direction is (1 = all from one direction, 0 = they cancel). */
export function dominantWind(readings: { speed: number; from: number }[]): { from: number; speed: number; steadiness: number } | null {
  const ok = readings.filter((r) => finite(r.speed) && finite(r.from));
  if (!ok.length) return null;
  let u = 0, v = 0, s = 0;
  for (const r of ok) {
    const a = (r.from * Math.PI) / 180; // the wind's own vector points away from where it comes from
    u += -r.speed * Math.sin(a); v += -r.speed * Math.cos(a); s += r.speed;
  }
  u /= ok.length; v /= ok.length; s /= ok.length;
  const speed = Math.hypot(u, v);
  const from = ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
  return { from: Math.round(from) % 360, speed, steadiness: s ? speed / s : 0 };
}

/** The view's mean / max / min of an hourly variable over hours [i0, i1). */
function series(ps: Place[], key: (p: Place) => (number | null)[], i0: number, i1: number): Series {
  const t = ps[0].hourly.time;
  const out: Series = { time: [], mean: [], max: [], min: [] };
  for (let i = Math.max(0, i0); i < Math.min(t.length, i1); i++) {
    const vs = ps.map((p) => key(p)[i]).filter(finite);
    if (!vs.length) continue;
    out.time.push(t[i]);
    out.mean.push(vs.reduce((a, b) => a + b, 0) / vs.length);
    out.max.push(Math.max(...vs));
    out.min.push(Math.min(...vs));
  }
  return out;
}

export const RULES = {
  heavy_rain: "≥ 10 mm in 24 h at a point (≥ 25 mm severe), or ≥ 5 mm in one hour",
  strong_wind: "gusts ≥ 50 km/h (≥ 75 severe)",
  heat: "air ≥ 45 °C (≥ 48 severe)",
  cold: "air ≤ 2 °C (≤ 0 severe)",
  thunder: "a thunderstorm in the model (weather code ≥ 95) or CAPE ≥ 1,000 J/kg (≥ 2,500 strong)",
  pressure: "pressure changed ≥ 6 hPa in the last 24 h (≥ 10 marked)",
};

/** Analyse the places inside the view. `places` share one hourly time line (Open-Meteo, unixtime). */
export function analyse(places: Place[]): Analysis | null {
  const ps = places.filter((p) => p.hourly.time.length && finite(p.current.t));
  if (!ps.length) return null;
  const n = ps[0].nowIndex;
  const t = ps[0].hourly.time;
  const H = 24;
  const missing: string[] = [];

  const tNow = stat(ps, (p) => p.current.t)!;
  const t24 = { max: { lon: 0, lat: 0, v: -Infinity } as Spot, min: { lon: 0, lat: 0, v: Infinity } as Spot };
  for (const p of ps) for (let i = n; i < Math.min(t.length, n + H); i++) {
    const v = p.hourly.t[i];
    if (!finite(v)) continue;
    if (v > t24.max.v) t24.max = { lon: p.lon, lat: p.lat, v, time: t[i] };
    if (v < t24.min.v) t24.min = { lon: p.lon, lat: p.lat, v, time: t[i] };
  }

  const wNow = stat(ps, (p) => p.current.wind)!;
  let gust: Spot | null = null;
  for (const p of ps) for (let i = n; i < Math.min(t.length, n + H); i++) {
    const g = p.hourly.gust[i];
    if (finite(g) && (!gust || g > gust.v)) gust = { lon: p.lon, lat: p.lat, v: g, time: t[i] };
  }
  if (!gust) missing.push("wind gusts");
  const dominant = dominantWind(ps.map((p) => ({ speed: p.current.wind, from: p.current.dir })));

  const past = ps.map((p) => ({ p, v: sum(p.hourly.rain, n - H, n) }));
  const next = ps.map((p) => ({ p, v: sum(p.hourly.rain, n, n + H) }));
  const top = (a: { p: Place; v: number }[]) => a.reduce((m, x) => (x.v > m.v ? x : m));
  const pt = top(past), nt = top(next);
  let peak: Spot | null = null;
  for (const p of ps) for (let i = n; i < Math.min(t.length, n + H); i++) {
    const r = p.hourly.rain[i];
    if (finite(r) && r > 0 && (!peak || r > peak.v)) peak = { lon: p.lon, lat: p.lat, v: r, time: t[i] };
  }

  const pNow = stat(ps, (p) => p.current.pressure);
  let pressure: Analysis["pressure"] = null;
  if (pNow && n >= H) {
    let rise: Spot | null = null, fall: Spot | null = null;
    for (const p of ps) {
      const a = p.hourly.pressure[n - H], b = p.hourly.pressure[n];
      if (!finite(a) || !finite(b)) continue;
      const d = b - a;
      if (!rise || d > rise.v) rise = { lon: p.lon, lat: p.lat, v: d };
      if (!fall || d < fall.v) fall = { lon: p.lon, lat: p.lat, v: d };
    }
    if (rise && fall) pressure = { now: pNow, change24: { rise, fall } };
  }
  if (!pressure) missing.push("pressure");

  const risks: Risk[] = [];
  const add = (kind: RiskKind, when: Risk["when"], level: 1 | 2, where: Spot, count: number) => risks.push({ kind, when, level, where, points: count, rule: RULES[kind] });
  // heavy rain: the next 24 h at each point, or one wet hour
  const wet = next.filter((x) => x.v >= 10);
  if (wet.length) add("heavy_rain", "forecast", nt.v >= 25 ? 2 : 1, { lon: nt.p.lon, lat: nt.p.lat, v: nt.v }, wet.length);
  else if (peak && peak.v >= 5) add("heavy_rain", "forecast", 1, peak, 1);
  const rainNow = stat(ps, (p) => p.current.rain);
  if (rainNow && rainNow.max.v >= 5) add("heavy_rain", "now", rainNow.max.v >= 10 ? 2 : 1, rainNow.max, ps.filter((p) => p.current.rain >= 5).length);
  // wind
  const gustNow = stat(ps, (p) => p.current.gust);
  if (gustNow && gustNow.max.v >= 50) add("strong_wind", "now", gustNow.max.v >= 75 ? 2 : 1, gustNow.max, ps.filter((p) => (p.current.gust ?? 0) >= 50).length);
  else if (gust && gust.v >= 50) add("strong_wind", "forecast", gust.v >= 75 ? 2 : 1, gust, ps.filter((p) => p.hourly.gust.slice(n, n + H).some((g) => (g ?? 0) >= 50)).length);
  // heat and cold
  if (tNow.max.v >= 45) add("heat", "now", tNow.max.v >= 48 ? 2 : 1, tNow.max, ps.filter((p) => p.current.t >= 45).length);
  else if (t24.max.v >= 45) add("heat", "forecast", t24.max.v >= 48 ? 2 : 1, t24.max, ps.filter((p) => p.hourly.t.slice(n, n + H).some((v) => v >= 45)).length);
  if (tNow.min.v <= 2) add("cold", "now", tNow.min.v <= 0 ? 2 : 1, tNow.min, ps.filter((p) => p.current.t <= 2).length);
  else if (t24.min.v <= 2) add("cold", "forecast", t24.min.v <= 0 ? 2 : 1, t24.min, ps.filter((p) => p.hourly.t.slice(n, n + H).some((v) => v <= 2)).length);
  // thunder: the model's own thunderstorm code now or ahead, or strong instability (CAPE)
  const stormNow = ps.filter((p) => p.current.code >= 95);
  if (stormNow.length) add("thunder", "now", 2, { lon: stormNow[0].lon, lat: stormNow[0].lat, v: stormNow[0].current.code }, stormNow.length);
  else {
    let cape: Spot | null = null, count = 0;
    for (const p of ps) {
      let hit = false;
      for (let i = n; i < Math.min(t.length, n + H); i++) {
        const c = p.hourly.cape[i], code = p.hourly.code[i];
        const v = code >= 95 ? Math.max(c ?? 0, 2500) : c;
        if (finite(v) && v >= 1000) { hit = true; if (!cape || v > cape.v) cape = { lon: p.lon, lat: p.lat, v, time: t[i] }; }
      }
      if (hit) count++;
    }
    if (cape) add("thunder", "forecast", cape.v >= 2500 ? 2 : 1, cape, count);
  }
  if (pressure) {
    const big = Math.abs(pressure.change24.fall.v) >= Math.abs(pressure.change24.rise.v) ? pressure.change24.fall : pressure.change24.rise;
    if (Math.abs(big.v) >= 6) add("pressure", "now", Math.abs(big.v) >= 10 ? 2 : 1, big, ps.filter((p) => Math.abs((p.hourly.pressure[n] ?? 0) - (p.hourly.pressure[n - H] ?? 0)) >= 6).length);
  }

  return {
    points: ps.length, missing, nowTime: t[n], from: t[Math.max(0, n - H)], to: t[Math.min(t.length - 1, n + H)],
    temp: { now: tNow, next24: t24, series: series(ps, (p) => p.hourly.t, n - H, n + H + 1) },
    wind: { now: wNow, gust24: gust, dominant, series: series(ps, (p) => p.hourly.wind, n - H, n + H + 1) },
    rain: {
      past24: { mean: past.reduce((a, x) => a + x.v, 0) / past.length, max: { lon: pt.p.lon, lat: pt.p.lat, v: pt.v } },
      next24: { mean: next.reduce((a, x) => a + x.v, 0) / next.length, max: { lon: nt.p.lon, lat: nt.p.lat, v: nt.v }, wetShare: next.filter((x) => x.v >= 1).length / next.length },
      peakHour: peak, series: series(ps, (p) => p.hourly.rain, n - H, n + H + 1),
    },
    pressure,
    humidity: stat(ps, (p) => p.current.rh)!,
    clouds: { mean: ps.reduce((a, p) => a + (p.current.cloud ?? 0), 0) / ps.length },
    risks: risks.sort((a, b) => b.level - a.level),
  };
}

/** Compass point of a "from" direction (16 points). */
export function compass(deg: number, ar = false): string {
  const en = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const a = ["شمال", "شمال-شمال شرق", "شمال شرق", "شرق-شمال شرق", "شرق", "شرق-جنوب شرق", "جنوب شرق", "جنوب-جنوب شرق", "جنوب", "جنوب-جنوب غرب", "جنوب غرب", "غرب-جنوب غرب", "غرب", "غرب-شمال غرب", "شمال غرب", "شمال-شمال غرب"];
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return (ar ? a : en)[i];
}

/** Where a spot sits in the area, in words (north-west, centre, …). */
export function sideOf(s: Spot, b: { west: number; south: number; east: number; north: number }, ar = false): string {
  const fx = (s.lon - b.west) / (b.east - b.west || 1), fy = (s.lat - b.south) / (b.north - b.south || 1);
  const ns = fy > 0.66 ? (ar ? "شمال" : "north") : fy < 0.33 ? (ar ? "جنوب" : "south") : "";
  const ew = fx > 0.66 ? (ar ? "شرق" : "east") : fx < 0.33 ? (ar ? "غرب" : "west") : "";
  if (!ns && !ew) return ar ? "الوسط" : "centre";
  return ar ? [ns, ew].filter(Boolean).join(" ") : [ns, ew].filter(Boolean).join("-");
}
