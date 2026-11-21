import "./gis.css";
import "./weather-panel.css";
import { ChevronLeft, ChevronRight, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplet, Droplets, Eye, Gauge, Leaf, Moon, Sprout, Sun, SunMedium, Sunrise, Thermometer, Wind, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Spinner } from "@/design-system/components";
import { currentLang } from "@/lib/i18n";
import type { FieldWeather } from "@/lib/weather";
import { WEATHER_PROVIDER_LABEL, dewPointC, formatTemp, formatWindMs, windArrow } from "@/lib/weather";
import { num } from "@/lib/format";

/**
 * Field weather, read from one Open-Meteo forecast (hourly, 16 days, in the field's own time zone).
 * Top: the sky now. Then the next 48 hours as one chart (temperature line over rain bars, hover for the hour),
 * the spraying hours, every reading of the hour as quiet tiles, and the week as rows.
 * Readings the provider does not give (OpenWeatherMap has no soil, UV or gusts) are simply left out.
 */

type Kind = "clear" | "partly" | "cloud" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather code → the kind of sky (https://open-meteo.com/en/docs, "WMO Weather interpretation codes"). */
function skyKind(code: number | null | undefined, rainMm = 0, cloud: number | null = null): Kind {
  if (code == null) return rainMm > 0.5 ? "rain" : (cloud ?? 0) >= 60 ? "cloud" : (cloud ?? 0) >= 25 ? "partly" : "clear";
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code === 45 || code === 48) return "fog";
  if (code === 3) return "cloud";
  if (code === 1 || code === 2) return "partly";
  return "clear";
}
const SKY_WORDS: Record<Kind, string> = {
  clear: "Clear sky", partly: "Partly cloudy", cloud: "Overcast", fog: "Fog", drizzle: "Drizzle", rain: "Rain", snow: "Snow", storm: "Thunderstorm",
};
function SkyIcon({ kind, night, size = 20 }: { kind: Kind; night?: boolean; size?: number }) {
  const p = { size, "aria-hidden": true, strokeWidth: 1.5 } as const;
  const icon: Record<Kind, ReactNode> = {
    clear: night ? <Moon {...p} /> : <Sun {...p} />, partly: <CloudSun {...p} />, cloud: <Cloud {...p} />, fog: <CloudFog {...p} />,
    drizzle: <CloudDrizzle {...p} />, rain: <CloudRain {...p} />, snow: <CloudSnow {...p} />, storm: <CloudLightning {...p} />,
  };
  return <span className={`wxp-sky wxp-sky-${kind}${night && kind === "clear" ? " is-night" : ""}`}>{icon[kind]}</span>;
}

/** Left-to-right isolate: signs, units and times keep their order inside Arabic text. */
const ltr = (x: string) => `\u2066${x}\u2069`;
const temp = (v: number | null | undefined) => ltr(formatTemp(v));
const wind = (v: number | null | undefined) => ltr(formatWindMs(v));
const locale = () => (currentLang() === "ar" ? "ar" : "en-GB");
const hourOf = (iso: string) => iso.slice(11, 16);
const dayName = (iso: string, i: number) =>
  i === 0 ? "Today" : new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(locale(), { weekday: "short" });
const dayDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(locale(), { day: "numeric", month: "short" });
const mm = (v: number | null | undefined) => `${(v ?? 0) < 0.05 ? "0" : num(v ?? 0, 1)} mm`;
const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}%`);
const sum = (a: (number | null | undefined)[]) => a.reduce<number>((s, v) => s + (v ?? 0), 0);
const max = (a: (number | null | undefined)[]) => a.reduce<number>((m, v) => Math.max(m, v ?? 0), 0);
function uvWord(uv: number) {
  return uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";
}

/** The next 48 hours: temperature as a line over rain bars, one column per hour, hover or tap for the hour. */
function HoursChart({ h, from, hours }: { h: NonNullable<FieldWeather["hourly"]>; from: number; hours: number }) {
  const idx = Array.from({ length: Math.min(hours, h.time.length - from) }, (_, k) => from + k);
  const [hover, setHover] = useState<number | null>(null);
  if (idx.length < 2) return null;
  const temps = idx.map((i) => h.temperature_2m[i]);
  const tLo = Math.min(...temps), tHi = Math.max(...temps), span = tHi - tLo || 1;
  const rainMax = Math.max(1, ...idx.map((i) => h.precipitation[i] ?? 0));
  const n = idx.length;
  const x = (k: number) => ((k + 0.5) / n) * 100;
  const y = (t: number) => 8 + (1 - (t - tLo) / span) * 52; // the line lives in the top 60% of the box
  const line = temps.map((t, k) => `${x(k)},${y(t)}`).join(" ");
  const hi = temps.indexOf(tHi), lo = temps.indexOf(tLo);
  const at = hover ?? null;
  const ticks = idx.map((i, k) => ({ k, t: h.time[i] })).filter(({ t }, k) => k >= Math.ceil(n / 12) && Number(t.slice(11, 13)) % 6 === 0);
  return (
    <div className="wxp-chart" onMouseLeave={() => setHover(null)}>
      <div className="wxp-chart-plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {ticks.filter(({ t }) => t.slice(11, 13) === "00").map(({ k }) => <line key={k} x1={x(k) - 50 / n} x2={x(k) - 50 / n} y1="0" y2="100" className="wxp-chart-day" />)}
          <polyline points={line} className="wxp-chart-line" />
          {at != null && <line x1={x(at)} x2={x(at)} y1="0" y2="100" className="wxp-chart-cursor" />}
        </svg>
        <div className="wxp-chart-bars" aria-hidden>
          {idx.map((i, k) => (
            <span key={k} style={{ height: `${((h.precipitation[i] ?? 0) / rainMax) * 34}%` }} />
          ))}
        </div>
        <div className="wxp-chart-hit">
          {idx.map((_, k) => (
            <button key={k} type="button" tabIndex={-1} aria-hidden onMouseEnter={() => setHover(k)} onFocus={() => setHover(k)} onClick={() => setHover(k)} />
          ))}
        </div>
        <span className="wxp-chart-mark" style={{ left: `${x(hi)}%`, top: `${y(tHi)}%` }}>{temp(tHi)}</span>
        {lo !== hi && <span className="wxp-chart-mark is-low" style={{ left: `${x(lo)}%`, top: `${y(tLo)}%` }}>{temp(tLo)}</span>}
        {at != null && (
          <div className={`wxp-tip${x(at) > 70 ? " is-left" : ""}`} style={{ left: `${x(at)}%` }}>
            <b>{h.time[idx[at]].slice(0, 10) === h.time[from].slice(0, 10) ? "Today" : dayDate(h.time[idx[at]])} · {ltr(hourOf(h.time[idx[at]]))}</b>
            <span>{temp(h.temperature_2m[idx[at]])}</span>
            <span>{mm(h.precipitation[idx[at]])}{h.precipitation_probability ? ` · ${pct(h.precipitation_probability[idx[at]])}` : ""}</span>
            <span>{windArrow(h.wind_direction_10m?.[idx[at]])} {wind(h.wind_speed_10m[idx[at]])}</span>
          </div>
        )}
      </div>
      <div className="wxp-chart-axis" aria-hidden>
        <span style={{ left: `${x(0)}%` }}>Now</span>
        {ticks.map(({ k, t }) => <span key={k} style={{ left: `${x(k)}%` }}>{t.slice(11, 13) === "00" ? dayDate(t) : hourOf(t)}</span>)}
      </div>
    </div>
  );
}

/** One line icon per reading, in the label's colour (one set, one size, one stroke). */
const TILE_ICON: Record<string, LucideIcon> = {
  Wind: Wind, Humidity: Droplets, "Rain next 24 h": CloudRain, "Cloud cover": Cloud,
  Pressure: Gauge, "UV index": SunMedium, "ET₀ today": Sprout, VPD: Leaf,
  "Soil temperature": Thermometer, "Soil moisture": Droplet, Daylight: Sunrise, Visibility: Eye,
};

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  const Icon = TILE_ICON[label] ?? Gauge;
  return (
    <div className="wxp-tile">
      <span className="wxp-tile-head">
        <span className="wxp-tile-icon" aria-hidden><Icon size={15} strokeWidth={1.5} /></span>
        <span className="wxp-tile-label">{label}</span>
      </span>
      <b className="wxp-tile-value num">{value}</b>
      {sub != null && <span className="wxp-tile-sub">{sub}</span>}
    </div>
  );
}

/** Colour of a temperature on the day bars: cold blue → teal → warm brown → hot orange (fixed by degrees,
    so 30° is the same colour on every day and every field). */
const TEMP_STOPS: [number, string][] = [[-5, "#3B6FD4"], [8, "#1F7FA8"], [16, "#13808A"], [22, "#7C6B48"], [28, "#C2601E"], [36, "#D9480F"]];
function tempColor(t: number) {
  if (t <= TEMP_STOPS[0][0]) return TEMP_STOPS[0][1];
  for (let k = 1; k < TEMP_STOPS.length; k++) {
    const [t1, c1] = TEMP_STOPS[k], [t0, c0] = TEMP_STOPS[k - 1];
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0), a = parseInt(c0.slice(1), 16), b = parseInt(c1.slice(1), 16);
      const mix = (sh: number) => Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f);
      return `rgb(${mix(16)},${mix(8)},${mix(0)})`;
    }
  }
  return TEMP_STOPS[TEMP_STOPS.length - 1][1];
}
function tempGradient(lo: number, hi: number) {
  const n = 4;
  return `linear-gradient(${currentLang() === "ar" ? "to left" : "to right"}, ${Array.from({ length: n + 1 }, (_, k) => tempColor(lo + ((hi - lo) * k) / n)).join(", ")})`;
}

/** Weather icons that move a little: the sun turns slowly, clouds drift, rain and snow fall, lightning flashes.
    One line style (24 grid, 1.5 stroke); still with prefers-reduced-motion. */
function AnimatedSky({ kind, night, size = 24 }: { kind: Kind; night?: boolean; size?: number }) {
  const cloud = "M7 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 12 3.25 3.25 0 0 0 7 18.5Z";
  const smallCloud = "M9 19h8a3.5 3.5 0 0 0 .5-6.96A4.8 4.8 0 0 0 8.6 13.1 2.95 2.95 0 0 0 9 19Z";
  const sun = (cx: number, cy: number, r: number, ray: number) => (
    <g className="wxa-sun">
      <circle cx={cx} cy={cy} r={r} />
      <g className="wxa-rays" style={{ transformOrigin: `${cx}px ${cy}px` }}>
        {Array.from({ length: 8 }, (_, k) => {
          const a = (k * Math.PI) / 4, r1 = r + 2, r2 = r + 2 + ray;
          return <line key={k} x1={cx + Math.cos(a) * r1} y1={cy + Math.sin(a) * r1} x2={cx + Math.cos(a) * r2} y2={cy + Math.sin(a) * r2} />;
        })}
      </g>
    </g>
  );
  const moon = (cx: number, cy: number, s: number) => <path className="wxa-moon" transform={`translate(${cx - 12 * s} ${cy - 12 * s}) scale(${s})`} d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />;
  const drops = (cls: string, n: number) => (
    <g className={cls}>{Array.from({ length: n }, (_, k) => <line key={k} x1={9 + k * 3.5} y1={20.5} x2={8.2 + k * 3.5} y2={22.5} style={{ animationDelay: `${k * 0.25}s` }} />)}</g>
  );
  const body: Record<Kind, ReactNode> = {
    clear: night ? moon(12, 12, 0.9) : sun(12, 12, 4.2, 2.6),
    partly: <>{night ? moon(9, 8, 0.6) : sun(8.5, 8, 3, 1.8)}<path className="wxa-cloud wxa-drift" d={smallCloud} /></>,
    cloud: <><path className="wxa-cloud wxa-back" d="M13 10.5a4.5 4.5 0 0 1 8.4 2.3" /><path className="wxa-cloud wxa-drift" d={cloud} /></>,
    fog: <><path className="wxa-cloud" d="M7 14h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 7.5" /><g className="wxa-fog"><line x1="4" y1="17" x2="20" y2="17" /><line x1="6" y1="20.5" x2="18" y2="20.5" /></g></>,
    drizzle: <><path className="wxa-cloud" d="M7 16.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 10 3.25 3.25 0 0 0 7 16.5Z" />{drops("wxa-rain wxa-slow", 3)}</>,
    rain: <><path className="wxa-cloud" d="M7 16.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 10 3.25 3.25 0 0 0 7 16.5Z" />{drops("wxa-rain", 3)}</>,
    snow: <><path className="wxa-cloud" d="M7 16.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 10 3.25 3.25 0 0 0 7 16.5Z" /><g className="wxa-snow">{[9, 12.5, 16].map((x, k) => <circle key={k} cx={x} cy={20.5} r={0.7} style={{ animationDelay: `${k * 0.4}s` }} />)}</g></>,
    storm: <><path className="wxa-cloud" d="M7 15.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 9 3.25 3.25 0 0 0 7 15.5Z" /><path className="wxa-bolt" d="M12.5 14.5 10.5 18h3l-2 3.5" /></>,
  };
  return (
    <span className={`wxa wxa-${kind}${night ? " is-night" : ""}`} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">{body[kind]}</svg>
    </span>
  );
}

export function WeatherMapPanel({ fieldName, data, loading, error, onClose }: {
  fieldName: string; data: FieldWeather | undefined; loading: boolean; error: string | null; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const c = data?.current ?? null;
  const h = data?.hourly;
  const d = data?.daily;
  const step = data?.step_hours ?? 1;
  // hourly data starts at local midnight: the charts and sums start at the current hour
  const now = useMemo(() => {
    if (!h?.time?.length) return 0;
    const key = (c?.time ?? "").slice(0, 13);
    const i = key ? h.time.findIndex((t) => t.slice(0, 13) >= key) : 0;
    return Math.max(0, i);
  }, [h, c?.time]);
  const at = <K extends keyof NonNullable<FieldWeather["hourly"]>>(k: K): number | null => {
    const a = h?.[k] as (number | null)[] | undefined;
    return a?.[now] ?? null;
  };
  const next24 = (k: keyof NonNullable<FieldWeather["hourly"]>) => ((h?.[k] as (number | null)[] | undefined) ?? []).slice(now, now + Math.ceil(24 / step));

  const kind = skyKind(c?.weather_code, c?.precipitation ?? 0, c?.cloud_cover ?? null);
  const night = c?.is_day === 0;
  const feels = c?.apparent_temperature ?? at("apparent_temperature");
  const dew = c?.dew_point_2m ?? at("dew_point_2m") ?? (c ? dewPointC(c.temperature_2m, c.relative_humidity_2m) : null);
  const gust = c?.wind_gusts_10m ?? at("wind_gusts_10m");
  const uv = c?.uv_index ?? at("uv_index");
  const rain24 = sum(next24("precipitation"));
  const pop24 = h?.precipitation_probability ? max(next24("precipitation_probability")) : null;
  const vpd = at("vapour_pressure_deficit");
  const soilT0 = at("soil_temperature_0cm"), soilT6 = at("soil_temperature_6cm");
  const soilM1 = at("soil_moisture_0_to_1cm"), soilM9 = at("soil_moisture_3_to_9cm");
  const sunrise = d?.sunrise?.[0], sunset = d?.sunset?.[0];
  const daylight = sunrise && sunset ? (Date.parse(sunset) - Date.parse(sunrise)) / 36e5 : null;

  // spraying: the backend's verdict per hour (wind, rain, heat) for the next 24 hours
  const spray = (data?.spray_windows ?? []).slice(0, 24);
  const firstGood = spray.find((w) => w.suitable);

  const week = useMemo(() => {
    if (!d?.time?.length) return { rows: [], lo: 0, hi: 1 };
    const rows = d.time.slice(0, 16).map((day, i) => ({
      day, i,
      kind: skyKind(d.weather_code?.[i], d.precipitation_sum[i] ?? 0, null),
      lo: d.temperature_2m_min[i], hi: d.temperature_2m_max[i],
      rain: d.precipitation_sum[i] ?? 0, pop: d.precipitation_probability_max?.[i],
      wind: d.wind_speed_10m_max?.[i], gust: d.wind_gusts_10m_max?.[i], dir: d.wind_direction_10m_dominant?.[i],
      et0: d.et0_fao_evapotranspiration?.[i],
    }));
    return { rows, lo: Math.min(...rows.map((r) => r.lo)), hi: Math.max(...rows.map((r) => r.hi)) };
  }, [d]);
  const wspan = week.hi - week.lo || 1;
  const provider = data ? (WEATHER_PROVIDER_LABEL[data.provider] ?? data.provider) : "";

  // the card's own numbers: plain degrees (21°), wind in km/h, rain chance only when it matters
  const deg = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? "—" : ltr(`${Math.round(v) === 0 ? 0 : Math.round(v)}°`));
  const kmh = (v: number | null | undefined) => (v == null ? "—" : ltr(`${Math.round(v)} km/h`));
  const hours = useMemo(() => {
    if (!h?.time?.length) return [];
    const per = Math.max(1, Math.round(1 / step)); // one column per hour (or per step of a coarser provider)
    return Array.from({ length: 6 }, (_, k) => now + k * per).filter((i) => i < h.time.length).map((i, k) => ({
      key: h.time[i], label: k === 0 ? "Now" : hourOf(h.time[i]),
      kind: skyKind(h.weather_code?.[i], h.precipitation[i] ?? 0, h.cloud_cover?.[i] ?? null),
      night: (h.is_day?.[i] ?? 1) === 0, t: h.temperature_2m[i], pop: h.precipitation_probability?.[i] ?? null,
    }));
  }, [h, now, step]);
  const days = week.rows.slice(0, 4); // today and the next three days, like a phone's weather card
  const dLo = days.length ? Math.min(...days.map((r) => r.lo)) : 0, dHi = days.length ? Math.max(...days.map((r) => r.hi)) : 1, dSpan = dHi - dLo || 1;
  const [more, setMore] = useState(false);

  return (
    <div className="gis-weather-panel wxc" role="dialog" aria-modal="true" aria-label="Field weather">
      <button type="button" className="wxc-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
      {loading && !data && <div className="wxc-wait"><Spinner label="Loading weather…" /></div>}
      {error && <p className="wx-error wxc-wait">{error}</p>}
      {data && (
        <div className="wxc-scroll">
          {!more && <>
          <header className="wxc-head">
            <div className="wxc-now">
              <p className="wxc-place"><b data-no-i18n>{fieldName}</b>{c?.time && <span><span>Updated</span> <span className="num">{ltr(hourOf(c.time))}</span></span>}</p>
              <p className="wxc-temp num">{c ? <>{Math.round(c.temperature_2m) === 0 ? 0 : Math.round(c.temperature_2m)}<sup>°C</sup></> : "—"}</p>
              <p className="wxc-cond">
                <span>{c?.description && data.provider !== "open-meteo" ? c.description.charAt(0).toUpperCase() + c.description.slice(1) : SKY_WORDS[kind]}</span>
                {d?.time?.length ? <span className="num wxc-hl"><span>H</span> {deg(d.temperature_2m_max[0])} <span>L</span> {deg(d.temperature_2m_min[0])}</span> : null}
              </p>
            </div>
            <div className="wxc-side">
              <AnimatedSky kind={kind} night={night} size={52} />
              {feels != null && <span><span>Feels like</span> <span className="num">{deg(feels)}</span></span>}
              {c?.relative_humidity_2m != null && <span className="num"><Droplet size={13} strokeWidth={1.5} aria-hidden /> {pct(c.relative_humidity_2m)}</span>}
              <span className="num"><Wind size={13} strokeWidth={1.5} aria-hidden /> {kmh(c?.wind_speed_10m)}</span>
            </div>
          </header>

          {hours.length > 0 && (
            <ol className={`wxc-hours${hours.some((x) => x.pop != null && x.pop >= 20) ? " has-pop" : ""}`} aria-label="Next hours">
              {hours.map((x) => (
                <li key={x.key}>
                  <span className="wxc-hr num">{x.label === "Now" ? "Now" : ltr(x.label)}</span>
                  <AnimatedSky kind={x.kind} night={x.night} size={20} />
                  <b className="num">{deg(x.t)}</b>
                  <span className="wxc-pop num">{x.pop != null && x.pop >= 20 ? pct(x.pop) : ""}</span>
                </li>
              ))}
            </ol>
          )}

          {days.length > 0 && (
            <ul className="wxc-days" aria-label="Next days">
              {days.map((r) => {
                const a = ((r.lo - dLo) / dSpan) * 100, w = Math.max(4, ((r.hi - r.lo) / dSpan) * 100);
                const dot = r.i === 0 && c ? ((Math.min(Math.max(c.temperature_2m, r.lo), r.hi) - r.lo) / (r.hi - r.lo || 1)) * 100 : null;
                return (
                  <li key={r.day}>
                    <span className="wxc-day">{dayName(r.day, r.i)}</span>
                    <AnimatedSky kind={r.kind} size={18} />
                    <span className="wxc-pop num">{r.pop != null && r.pop >= 20 ? pct(r.pop) : ""}</span>
                    <span className="wxc-lo num">{deg(r.lo)}</span>
                    <span className="wxc-bar"><i style={{ insetInlineStart: `${a}%`, width: `${w}%`, background: tempGradient(r.lo, r.hi) }}>{dot != null && <em style={{ insetInlineStart: `${dot}%` }} />}</i></span>
                    <span className="wxc-hi num">{deg(r.hi)}</span>
                  </li>
                );
              })}
            </ul>
          )}

          </>}
          {h?.time?.length ? (
            <section className={`wxc-more${more ? " is-open" : ""}`}>
              <button type="button" className="wxc-more-btn" aria-expanded={more} onClick={() => setMore((v) => !v)}>
                {more && <ChevronLeft size={15} aria-hidden className="wxc-back" />}
                <span>Farm details</span>
                <span className="wxc-more-sum num">
                  {firstGood ? <><span>{spray[0]?.suitable ? "Spray now" : "Spray at"}</span>{!spray[0]?.suitable && <> {ltr(hourOf(firstGood.time))}</>}</> : spray.length ? <span>No spray hour</span> : null}
                  {d?.et0_fao_evapotranspiration?.[0] != null && <><span className="wxp-dot" aria-hidden>·</span>ET₀ {ltr(`${num(d.et0_fao_evapotranspiration[0], 1)} mm`)}</>}
                </span>
                {!more && <ChevronRight size={15} aria-hidden className="wxc-chev" />}
              </button>
              {more && (
                <div className="wxp wxc-more-body">
                  <section className="wxp-card">
                    <div className="wxp-card-head">
                      <h3>Next 48 hours</h3>
                      <span className="wxp-key"><i className="wxp-key-line" />Temperature<i className="wxp-key-bar" />Rain</span>
                    </div>
                    <HoursChart h={h} from={now} hours={Math.ceil(48 / step)} />
                  </section>
                  {spray.length > 0 && (
                    <section className="wxp-card wxp-spray">
                      <div className="wxp-card-head">
                        <h3>Spraying</h3>
                        <span className="wxp-spray-verdict">
                          {spray[0]?.suitable ? <span className="is-good">Good now</span>
                            : firstGood ? <><span>Next good hour</span> <b className="num">{hourOf(firstGood.time)}</b></>
                            : <span>No good hour in the next 24 h</span>}
                        </span>
                      </div>
                      <div className="wxp-spray-strip" role="img" aria-label="Spraying hours in the next 24 hours">
                        {spray.map((w) => <span key={w.time} className={w.suitable ? "is-good" : undefined} title={hourOf(w.time)} />)}
                      </div>
                      <div className="wxp-spray-axis num" aria-hidden><span>{hourOf(spray[0].time)}</span><span>{hourOf(spray[Math.floor(spray.length / 2)].time)}</span><span>{hourOf(spray[spray.length - 1].time)}</span></div>
                    </section>
                  )}
                  <section className="wxp-tiles" aria-label="Now">
                    <Tile label="Wind" value={<>{windArrow(c?.wind_direction_10m)} {wind(c?.wind_speed_10m)}</>}
                      sub={gust != null ? <><span>Gusts</span> {wind(gust)}</> : undefined} />
                    <Tile label="Humidity" value={pct(c?.relative_humidity_2m)} sub={dew != null ? <><span>Dew point</span> {temp(dew)}</> : undefined} />
                    <Tile label="Rain next 24 h" value={mm(rain24)} sub={pop24 != null ? <><span>Chance up to</span> {pct(pop24)}</> : undefined} />
                    <Tile label="Cloud cover" value={pct(c?.cloud_cover)} />
                    {c?.pressure_msl != null && <Tile label="Pressure" value={`${Math.round(c.pressure_msl)} hPa`} />}
                    {uv != null && <Tile label="UV index" value={num(uv, 1)} sub={<span>{uvWord(uv)}</span>} />}
                    {d?.et0_fao_evapotranspiration?.[0] != null && <Tile label="ET₀ today" value={`${num(d.et0_fao_evapotranspiration[0], 1)} mm`} sub={<span>Crop water use reference</span>} />}
                    {vpd != null && <Tile label="VPD" value={`${num(vpd, 2)} kPa`} sub={<span>{vpd > 1.6 ? "Plants under stress" : vpd < 0.4 ? "Disease risk" : "Comfortable"}</span>} />}
                    {soilT0 != null && <Tile label="Soil temperature" value={temp(soilT0)} sub={soilT6 != null ? <><span>{ltr("6 cm")}</span> {temp(soilT6)}</> : undefined} />}
                    {soilM1 != null && <Tile label="Soil moisture" value={pct(soilM1 * 100)} sub={soilM9 != null ? <><span>{ltr("3–9 cm")}</span> {pct(soilM9 * 100)}</> : undefined} />}
                    {daylight != null && <Tile label="Daylight" value={`${num(daylight, 1)} h`} />}
                    {c?.visibility != null && <Tile label="Visibility" value={`${num(c.visibility / 1000, 0)} km`} />}
                  </section>
                  {week.rows.length > 7 && (
                    <section className="wxp-card">
                      <div className="wxp-card-head"><h3>{week.rows.length} days</h3><span className="wxp-key">{dayDate(week.rows[0].day)} – {dayDate(week.rows[week.rows.length - 1].day)}</span></div>
                      <ul className="wxp-week">
                        <li className="wxp-week-head" aria-hidden>
                          <span /><span /><span>Temperature</span><span>Rain</span><span>Wind</span><span className="wxp-opt">ET₀</span>
                        </li>
                        {week.rows.map((r) => (
                          <li key={r.day}>
                            <span className="wxp-week-day"><b>{dayName(r.day, r.i)}</b><small>{dayDate(r.day)}</small></span>
                            <SkyIcon kind={r.kind} />
                            <span className="wxp-week-temp num">
                              <span className="wxp-week-lo">{temp(r.lo)}</span>
                              <span className="wxp-week-bar"><i style={{ insetInlineStart: `${((r.lo - week.lo) / wspan) * 100}%`, width: `${Math.max(4, ((r.hi - r.lo) / wspan) * 100)}%` }} /></span>
                              <span>{temp(r.hi)}</span>
                            </span>
                            <span className={`num${r.rain >= 0.1 ? " wxp-wet" : ""}`}>{mm(r.rain)}{r.pop != null && r.pop > 0 ? <small> {pct(r.pop)}</small> : null}</span>
                            <span className="num">{r.wind != null ? <>{windArrow(r.dir)} {wind(r.wind)}</> : "—"}{r.gust != null && <small className="wxp-opt"> ↑{wind(r.gust)}</small>}</span>
                            <span className="num wxp-opt">{r.et0 != null ? `${num(r.et0, 1)} mm` : "—"}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <p className="wxp-foot">
                    <span>{provider}</span>
                    {step === 1 ? <span>hourly</span> : <span>{step}-hour steps</span>}
                    {data.timezone && <span>{data.timezone}</span>}
                  </p>
                </div>
              )}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
