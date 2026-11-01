import "./gis.css";
import { Cloud, CloudRain, CloudSun, Droplets, FlaskConical, Leaf, Sun, Thermometer, Wind, X } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { Spinner } from "@/design-system/components";
import type { FieldWeather } from "@/lib/weather";
import {
  WEATHER_PROVIDER_LABEL,
  dewPointC,
  formatTemp,
  formatWindMs,
  hourlyDewSpark,
  hourlySpark,
  hourlySparkTimeLabels,
  windArrow,
} from "@/lib/weather";
import { dateShort, num } from "@/lib/format";

function SparkBars({ values, tone = "neutral" }: { values: number[]; tone?: "warm" | "neutral" | "blue" }) {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return (
    <div className="wx-spark" aria-hidden>
      {values.map((v, i) => (
        <span
          key={i}
          className={`wx-spark-bar wx-spark-${tone}`}
          style={{ height: `${Math.max(14, ((v - min) / span) * 100)}%` }}
        />
      ))}
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  hint,
  spark,
  sparkTone,
  sparkLabels,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string;
  spark?: number[];
  sparkTone?: "warm" | "neutral" | "blue";
  sparkLabels?: [string, string, string];
}) {
  const showChart = spark && spark.length > 0;
  return (
    <div className="wx-metric">
      <div className="wx-metric-top">
        <div className="wx-metric-head">
          {icon}
          <span>{label}</span>
        </div>
        <b className="wx-metric-val">{value}</b>
      </div>
      {hint && !showChart && <p className="wx-metric-hint">{hint}</p>}
      {showChart && (
        <div className="wx-metric-chart">
          <SparkBars values={spark!} tone={sparkTone} />
          <div className="wx-spark-labels">
            <span>{sparkLabels?.[0] ?? "Now"}</span>
            <span>{sparkLabels?.[1] ?? "—"}</span>
            <span>{sparkLabels?.[2] ?? "—"}</span>
          </div>
        </div>
      )}
      {hint && showChart && <p className="wx-metric-hint">{hint}</p>}
    </div>
  );
}

function dayHourIndices(hourly: FieldWeather["hourly"], dayIso: string): number[] {
  if (!hourly?.time?.length) return [];
  return hourly.time.map((t, i) => (t.startsWith(dayIso) ? i : -1)).filter((i) => i >= 0);
}

function avg(arr: number[]): number | null {
  if (!arr.length) return null;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function forecastWeatherIcon(precipMm: number, cloudPct: number | null) {
  if (precipMm > 0.5) return <CloudRain size={20} className="wx-f-icon wx-f-icon-rain" aria-hidden />;
  if ((cloudPct ?? 0) >= 55) return <Cloud size={20} className="wx-f-icon wx-f-icon-cloud" aria-hidden />;
  if ((cloudPct ?? 0) >= 25) return <CloudSun size={20} className="wx-f-icon wx-f-icon-mix" aria-hidden />;
  return <Sun size={20} className="wx-f-icon wx-f-icon-sun" aria-hidden />;
}

function relativeUpdated(iso?: string): string {
  if (!iso) return "Updated recently";
  const h = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3600000));
  if (h < 1) return "Updated just now";
  return `Updated ${h} hour${h === 1 ? "" : "s"} ago`;
}

function formatPrecipMm(v: number | null | undefined): string {
  const n = v ?? 0;
  return `${n < 0.05 ? "0" : num(n, 1)} mm`;
}

function forecastDayHeader(dayIso: string, index: number): { title: string; date: string } {
  const date = dateShort(dayIso);
  if (index === 0) return { title: "Today", date };
  const d = new Date(`${dayIso}T12:00:00`);
  const title = d.toLocaleDateString(undefined, { weekday: "short" });
  return { title, date };
}

export function WeatherMapPanel({
  fieldName,
  data,
  loading,
  error,
  onClose,
}: {
  fieldName: string;
  data: FieldWeather | undefined;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const c = data?.current;
  const h = data?.hourly;
  const d = data?.daily;
  const stepH = data?.step_hours ?? 3;
  const sparkTimes = hourlySparkTimeLabels(h);
  const dew = c ? dewPointC(c.temperature_2m, c.relative_humidity_2m) : null;
  const slots24 = Math.ceil(24 / stepH);
  const rainNext24 = h?.precipitation?.slice(0, slots24).reduce((s, v) => s + (v ?? 0), 0) ?? 0;
  const popNext24 = h?.precipitation_probability?.slice(0, slots24).reduce((m, v) => Math.max(m, v ?? 0), 0) ?? 0;
  const precipSpark =
    rainNext24 >= 0.05
      ? hourlySpark(h, "precipitation")
      : hourlySpark(h, "precipitation_probability");
  const precipHint =
    rainNext24 < 0.1
      ? popNext24 >= 15
        ? `Up to ${Math.round(popNext24)}% chance of rain in the next 24 hours (OpenWeatherMap forecast).`
        : "Precipitation is not expected in the next 24 hours."
      : undefined;
  const providerLabel = data ? (WEATHER_PROVIDER_LABEL[data.provider] ?? data.provider) : "";

  const forecastDays = useMemo(() => {
    if (!d?.time?.length || !data) return [];
    return d.time.slice(0, 7).map((day, i) => {
      const idxs = dayHourIndices(h, day);
      const clouds = idxs.map((j) => h?.cloud_cover?.[j]).filter((v): v is number => v != null);
      const hums = idxs.map((j) => h?.relative_humidity_2m?.[j]).filter((v): v is number => v != null);
      const temps = idxs.map((j) => h?.temperature_2m?.[j]).filter((v): v is number => v != null);
      const windDir = idxs.map((j) => h?.wind_direction_10m?.[j]).find((v) => v != null);
      const cloudAvg = avg(clouds);
      const humAvg = avg(hums);
      const tempAvg = avg(temps);
      const dewDay = tempAvg != null && humAvg != null ? dewPointC(tempAvg, humAvg) : null;
      const precip = d.precipitation_sum[i] ?? 0;
      return {
        day,
        i,
        precip,
        tMin: d.temperature_2m_min[i],
        tMax: d.temperature_2m_max[i],
        windMax: d.wind_speed_10m_max?.[i],
        windDir,
        cloudAvg,
        humAvg,
        dewDay,
      };
    });
  }, [d, h, data]);

  return (
    <div className="gis-weather-panel" role="dialog" aria-modal="true" aria-label="Field weather">
      <header className="wx-panel-head">
        <div>
          <h2>Weather</h2>
          <p className="wx-panel-sub">
            {fieldName}
            {c?.description ? ` · ${c.description.charAt(0).toUpperCase()}${c.description.slice(1)}` : ""}
          </p>
        </div>
        <button type="button" className="wx-panel-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </header>
      {loading && !data && <div className="wx-panel-body center"><Spinner label="Loading weather…" /></div>}
      {error && <div className="wx-panel-body"><p className="wx-error">{error}</p></div>}
      {data && (
        <div className="wx-panel-body">
          <div className="wx-grid">
            <MetricCard
              icon={<Thermometer size={15} strokeWidth={2} />}
              label="Temperature"
              value={formatTemp(c?.temperature_2m)}
              spark={hourlySpark(h, "temperature_2m")}
              sparkTone="warm"
              sparkLabels={sparkTimes}
            />
            <MetricCard
              icon={<FlaskConical size={15} strokeWidth={2} />}
              label="Precipitation"
              value={
                popNext24 > 0 && rainNext24 < 0.05
                  ? `${formatPrecipMm(c?.precipitation)} · ${Math.round(h?.precipitation_probability?.[0] ?? popNext24)}%`
                  : formatPrecipMm(c?.precipitation)
              }
              hint={precipHint}
              spark={precipSpark}
              sparkTone="blue"
              sparkLabels={sparkTimes}
            />
            <MetricCard
              icon={<Wind size={15} strokeWidth={2} />}
              label="Wind"
              value={`${windArrow(c?.wind_direction_10m)} ${formatWindMs(c?.wind_speed_10m)}`}
              spark={hourlySpark(h, "wind_speed_10m")}
              sparkLabels={sparkTimes}
            />
            <MetricCard
              icon={<Cloud size={15} strokeWidth={2} />}
              label="Cloud cover"
              value={`${Math.round(c?.cloud_cover ?? 0)}%`}
              spark={hourlySpark(h, "cloud_cover")}
              sparkLabels={sparkTimes}
            />
            <MetricCard
              icon={<Droplets size={15} strokeWidth={2} />}
              label="Humidity"
              value={`${Math.round(c?.relative_humidity_2m ?? 0)}%`}
              spark={hourlySpark(h, "relative_humidity_2m")}
              sparkLabels={sparkTimes}
            />
            <MetricCard
              icon={<Leaf size={15} strokeWidth={2} />}
              label="Dew point"
              value={formatTemp(dew ?? undefined)}
              spark={hourlyDewSpark(h)}
              sparkLabels={sparkTimes}
            />
          </div>

          <h3 className="wx-forecast-title">Forecast</h3>
          <div className="wx-forecast-card">
            <div className="wx-forecast-wrap">
              <table className="wx-forecast">
                <thead>
                  <tr>
                    <th className="wx-f-corner" aria-hidden />
                    {forecastDays.map(({ day, i, precip, cloudAvg }) => {
                      const hdr = forecastDayHeader(day, i);
                      return (
                        <th key={day}>
                          <span className="wx-f-day">{hdr.title}</span>
                          <span className="wx-f-date">{hdr.date}</span>
                          <span className="wx-f-head-icon">{forecastWeatherIcon(precip, cloudAvg)}</span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th className="wx-f-row-label">Temperature</th>
                    {forecastDays.map(({ day, tMin, tMax }) => (
                      <td key={`t-${day}`}>{formatTemp(tMin)} … {formatTemp(tMax)}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="wx-f-row-label">Precipitation</th>
                    {forecastDays.map(({ day, precip }) => (
                      <td key={`p-${day}`}>{formatPrecipMm(precip)}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="wx-f-row-label">Wind</th>
                    {forecastDays.map(({ day, windMax, windDir }) => (
                      <td key={`w-${day}`}>
                        {windMax != null ? `${formatWindMs(windMax)} ${windArrow(windDir)}` : "—"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="wx-f-row-label">Cloud cover</th>
                    {forecastDays.map(({ day, cloudAvg }) => (
                      <td key={`c-${day}`}>{cloudAvg != null ? `${Math.round(cloudAvg)}%` : "—"}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="wx-f-row-label">Humidity</th>
                    {forecastDays.map(({ day, humAvg }) => (
                      <td key={`h-${day}`}>{humAvg != null ? `${Math.round(humAvg)}%` : "—"}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="wx-f-row-label">Dew point</th>
                    {forecastDays.map(({ day, dewDay }) => (
                      <td key={`d-${day}`}>{dewDay != null ? formatTemp(dewDay) : "—"}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <p className="wx-updated">
            {relativeUpdated(c?.time)}
            {providerLabel ? ` · ${providerLabel} (${stepH}h steps)` : ""}
          </p>
        </div>
      )}
    </div>
  );
}
