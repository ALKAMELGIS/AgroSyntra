/** Field weather API shape (matches GET /fields/:id/weather). */
export type FieldWeather = {
  location: { lat: number; lon: number };
  provider: string;
  step_hours: number;
  current: {
    time?: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    precipitation: number;
    wind_speed_10m: number;
    wind_direction_10m?: number | null;
    cloud_cover?: number | null;
    description?: string;
    weather_code?: number | null;
  } | null;
  hourly?: {
    time: string[];
    temperature_2m: number[];
    precipitation: number[];
    precipitation_probability?: number[];
    wind_speed_10m: number[];
    relative_humidity_2m?: number[];
    cloud_cover?: number[];
    wind_direction_10m?: number[];
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
    et0_fao_evapotranspiration?: number[];
  };
  spray_windows?: { time: string; suitable: boolean }[];
};

export function dewPointC(tempC: number, rhPct: number): number {
  const a = 17.27;
  const b = 237.7;
  const rh = Math.min(100, Math.max(1, rhPct));
  const alpha = (a * tempC) / (b + tempC) + Math.log(rh / 100);
  return Math.round(((b * alpha) / (a - alpha)) * 10) / 10;
}

export function windArrow(deg: number | null | undefined): string {
  if (deg == null || Number.isNaN(deg)) return "·";
  const dirs = ["↓", "↙", "←", "↖", "↑", "↗", "→", "↘"];
  return dirs[Math.round(deg / 45) % 8];
}

export function formatTemp(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  const n = Math.round(v);
  return `${n > 0 ? "+" : ""}${n}°`;
}

/** API wind_speed_10m is km/h (OWM + Open-Meteo in this app). */
export function formatWindMs(speedKmh: number | null | undefined): string {
  if (speedKmh == null || Number.isNaN(speedKmh)) return "—";
  return `${Math.round(speedKmh / 3.6)} m/s`;
}

function sparkIndices(len: number, n: number): number[] {
  const step = Math.max(1, Math.floor(len / n));
  const idx: number[] = [];
  for (let i = 0; i < len && idx.length < n; i += step) idx.push(i);
  return idx;
}

/** Local time HH:MM from API timestamps (OWM local or ISO). */
export function formatHourlyTime(iso: string): string {
  if (iso.length >= 16) return iso.slice(11, 16);
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return iso;
  }
}

/** Sample hourly values for mini bar charts (up to `n` points). */
export function hourlySpark(hourly: FieldWeather["hourly"], key: keyof NonNullable<FieldWeather["hourly"]>, n = 12): number[] {
  if (!hourly?.time?.length) return [];
  const arr = hourly[key] as number[] | undefined;
  if (!arr) return [];
  const out: number[] = [];
  for (const i of sparkIndices(hourly.time.length, n)) {
    const v = arr[i];
    if (v != null && !Number.isNaN(v)) out.push(v);
  }
  return out;
}

/** First / mid / last time labels aligned with spark sampling. */
export function hourlySparkTimeLabels(hourly: FieldWeather["hourly"], n = 12): [string, string, string] {
  if (!hourly?.time?.length) return ["Now", "—", "—"];
  const idx = sparkIndices(hourly.time.length, n);
  const pick = (i: number) => formatHourlyTime(hourly.time[idx[i] ?? 0] ?? "");
  if (idx.length === 1) return [pick(0), pick(0), pick(0)];
  const mid = Math.floor((idx.length - 1) / 2);
  return [pick(0), pick(mid), pick(idx.length - 1)];
}

/** Dew point series from hourly temp + RH (same indices as other sparks). */
export function hourlyDewSpark(hourly: FieldWeather["hourly"], n = 12): number[] {
  if (!hourly?.time?.length) return [];
  const out: number[] = [];
  for (const i of sparkIndices(hourly.time.length, n)) {
    const t = hourly.temperature_2m?.[i];
    const rh = hourly.relative_humidity_2m?.[i];
    if (t != null && rh != null) out.push(dewPointC(t, rh));
  }
  return out;
}

export const WEATHER_PROVIDER_LABEL: Record<string, string> = {
  openweathermap: "OpenWeatherMap",
  "open-meteo": "Open-Meteo",
  "open-meteo-archive": "Open-Meteo archive",
};
