/**
 * Open-Meteo (free, no key): many places in one request, one chosen model; each place cached for 30 minutes.
 * Air values are the model cell's (a few km): neighbouring fields share them.
 * Note: the free API is for non-commercial use; a commercial plan (customer-api.open-meteo.com + key) is needed before launch.
 */

export const FORECAST_URL = (import.meta.env.VITE_OPEN_METEO_URL as string | undefined) || "https://api.open-meteo.com/v1/forecast";

export type ModelId = "best_match" | "ecmwf_ifs025" | "gfs_seamless" | "icon_seamless";
export const MODELS: { id: ModelId; en: string; ar: string }[] = [
  { id: "best_match", en: "Best match", ar: "أفضل تطابق" },
  { id: "ecmwf_ifs025", en: "ECMWF IFS 0.25°", ar: "ECMWF IFS 0.25°" },
  { id: "gfs_seamless", en: "GFS", ar: "GFS" },
  { id: "icon_seamless", en: "ICON", ar: "ICON" },
];
const MODEL_KEY = "ags.wx.model";
export function savedModel(): ModelId {
  try { const m = localStorage.getItem(MODEL_KEY) as ModelId | null; return MODELS.some((x) => x.id === m) ? m! : "best_match"; } catch { return "best_match"; }
}
export function saveModel(m: ModelId) { try { localStorage.setItem(MODEL_KEY, m); } catch { /* private mode */ } }

const CURRENT = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "precipitation", "weather_code", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "is_day", "pressure_msl"];
const HOURLY = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "precipitation", "precipitation_probability", "weather_code", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "et0_fao_evapotranspiration", "pressure_msl", "cape"];
const DAILY = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_sum", "precipitation_probability_max", "et0_fao_evapotranspiration"];

export type Current = { time: number; t: number; feels: number; rh: number; rain: number; code: number; cloud: number; wind: number; dir: number; gust: number | null; isDay: boolean; pressure: number | null };
export type Hourly = { time: number[]; t: number[]; feels: number[]; rh: number[]; rain: number[]; prob: (number | null)[]; code: number[]; cloud: number[]; wind: number[]; dir: number[]; gust: (number | null)[]; et0: number[]; pressure: (number | null)[]; cape: (number | null)[] };
export type Daily = { time: number[]; code: number[]; tmax: number[]; tmin: number[]; rain: number[]; prob: (number | null)[]; et0: number[] };
export type Place = { lat: number; lon: number; utcOffset: number; current: Current; hourly: Hourly; daily: Daily; nowIndex: number };

type Raw = { latitude: number; longitude: number; utc_offset_seconds: number; current: Record<string, number>; hourly: Record<string, (number | null)[]>; daily: Record<string, (number | null)[]> };
const z = (a: (number | null)[] | undefined) => (a ?? []).map((v) => v ?? 0);

function parse(r: Raw): Place {
  const c = r.current ?? {};
  const h = r.hourly ?? {};
  const d = r.daily ?? {};
  const hourly: Hourly = {
    time: z(h.time), t: z(h.temperature_2m), feels: z(h.apparent_temperature), rh: z(h.relative_humidity_2m), rain: z(h.precipitation),
    prob: h.precipitation_probability ?? [], code: z(h.weather_code), cloud: z(h.cloud_cover), wind: z(h.wind_speed_10m), dir: z(h.wind_direction_10m),
    gust: h.wind_gusts_10m ?? [], et0: z(h.et0_fao_evapotranspiration), pressure: h.pressure_msl ?? [], cape: h.cape ?? [],
  };
  const now = c.time ?? Date.now() / 1000;
  let nowIndex = hourly.time.findIndex((t) => t > now) - 1;
  if (nowIndex < 0) nowIndex = Math.max(0, hourly.time.length ? (hourly.time[0] > now ? 0 : hourly.time.length - 1) : 0);
  return {
    lat: r.latitude, lon: r.longitude, utcOffset: r.utc_offset_seconds ?? 0, nowIndex,
    current: { time: now, t: c.temperature_2m, feels: c.apparent_temperature, rh: c.relative_humidity_2m, rain: c.precipitation ?? 0, code: c.weather_code, cloud: c.cloud_cover ?? 0,
      wind: c.wind_speed_10m, dir: c.wind_direction_10m, gust: c.wind_gusts_10m ?? null, isDay: c.is_day !== 0, pressure: c.pressure_msl ?? null },
    hourly,
    daily: { time: z(d.time), code: z(d.weather_code), tmax: z(d.temperature_2m_max), tmin: z(d.temperature_2m_min), rain: z(d.precipitation_sum), prob: d.precipitation_probability_max ?? [], et0: z(d.et0_fao_evapotranspiration) },
  };
}

const cache = new Map<string, { at: number; data: Place }>();
const TTL = 30 * 60_000;
const CHUNK = 100;

/** The free plan counts every place in a request as a call; past the hourly limit Open-Meteo answers 429 until the next hour. */
export class LimitError extends Error { constructor(public until: number) { super("Open-Meteo: hourly request limit reached"); } }
let pausedUntil = 0;
export const limitPausedUntil = () => (Date.now() < pausedUntil ? pausedUntil : 0);
/** Called by other Open-Meteo requests (winds aloft) so one limit pauses them all. */
export function noteLimit(status: number, reason: string): LimitError | null {
  if (status !== 429 && !/limit exceeded/i.test(reason)) return null;
  const now = new Date();
  pausedUntil = /daily/i.test(reason) ? now.getTime() + 6 * 3600_000 : new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 1).getTime();
  return new LimitError(pausedUntil);
}
/** Marker passed to the UI in place of the raw message. */
export const LIMIT = "__open_meteo_limit__";
export function limitText(L: (en: string, ar: string) => string): string {
  const u = limitPausedUntil();
  const at = u ? new Date(u).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  return u ? L(`Weather requests are paused until ${at} (hourly limit of the weather service).`, `طلبات الطقس متوقفة حتى ${at} (الحد الساعي لخدمة الطقس).`)
    : L("The weather service's hourly limit was reached. Try again shortly.", "بلغت خدمة الطقس حدها الساعي. أعد المحاولة بعد قليل.");
}
export const isLimitError = (e: unknown) => e instanceof LimitError || /limit (reached|exceeded)/i.test(String((e as Error)?.message ?? e));

/** Forecast for points ([lon, lat]); each place is cached on its own, so a pan asks only for the new ones. */
export async function forecast(points: [number, number][], model: ModelId, opt: { pastDays?: number; days?: number; signal?: AbortSignal; maxAgeMs?: number } = {}): Promise<Place[]> {
  if (!points.length) return [];
  const pd = opt.pastDays ?? 1, days = opt.days ?? 4, maxAge = opt.maxAgeMs ?? TTL;
  const key = (p: [number, number]) => `${model}|${pd}|${days}|${p[1].toFixed(3)}|${p[0].toFixed(3)}`;
  const keys = points.map(key);
  const fresh = (k: string) => { const h = cache.get(k); return h && Date.now() - h.at < maxAge; };
  const missing = [...new Set(keys.filter((k) => !fresh(k)))];
  const stale = () => {
    if (!keys.every((k) => cache.has(k))) return null;
    return keys.map((k) => cache.get(k)!.data);
  };
  if (missing.length && limitPausedUntil()) {
    const s = stale(); if (s) return s;
    throw new LimitError(pausedUntil);
  }
  const byKey = new Map(points.map((p, i) => [keys[i], p] as const));
  for (let i = 0; i < missing.length; i += CHUNK) {
    const part = missing.slice(i, i + CHUNK).map((k) => byKey.get(k)!);
    const q = new URLSearchParams({
      latitude: part.map((p) => p[1].toFixed(3)).join(","), longitude: part.map((p) => p[0].toFixed(3)).join(","),
      current: CURRENT.join(","), hourly: HOURLY.join(","), daily: DAILY.join(","), timezone: "auto", timeformat: "unixtime",
      past_days: String(pd), forecast_days: String(days), wind_speed_unit: "kmh",
    });
    if (model !== "best_match") q.set("models", model);
    const res = await fetch(`${FORECAST_URL}?${q}`, { signal: opt.signal });
    if (!res.ok) {
      let reason = `${res.status}`;
      try { reason = (await res.json()).reason ?? reason; } catch { /* not json */ }
      const lim = noteLimit(res.status, reason);
      if (lim) { const s = stale(); if (s) return s; throw lim; }
      throw new Error(`Open-Meteo: ${reason}`);
    }
    const body = (await res.json()) as Raw | Raw[];
    const at = Date.now();
    (Array.isArray(body) ? body : [body]).map(parse).forEach((d, j) => cache.set(key(part[j]), { at, data: d }));
  }
  return keys.map((k) => cache.get(k)!.data);
}

/** The hours around now as rule inputs. */
export const hourAt = (p: Place, i: number) => ({ t: p.hourly.t[i], rh: p.hourly.rh[i], rain: p.hourly.rain[i], wind: p.hourly.wind[i], gust: p.hourly.gust[i] ?? null });

/** WMO weather code → sky words and a kind for the icon. */
export type Sky = "clear" | "partly" | "cloud" | "fog" | "drizzle" | "rain" | "snow" | "storm";
export function skyOf(code: number): Sky {
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code === 45 || code === 48) return "fog";
  if (code === 3) return "cloud";
  if (code === 1 || code === 2) return "partly";
  return "clear";
}
export const SKY_WORDS: Record<Sky, [string, string]> = {
  clear: ["Clear", "صافٍ"], partly: ["Partly cloudy", "غائم جزئياً"], cloud: ["Overcast", "غائم"], fog: ["Fog", "ضباب"],
  drizzle: ["Drizzle", "رذاذ"], rain: ["Rain", "مطر"], snow: ["Snow", "ثلج"], storm: ["Thunderstorm", "عاصفة رعدية"],
};
