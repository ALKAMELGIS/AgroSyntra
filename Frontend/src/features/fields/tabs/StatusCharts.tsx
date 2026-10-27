import { CloudRain, Download, Sun, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Spinner } from "@/design-system/components";
import type { FieldT, Observation } from "@/lib/api";
import { dateShort, daysAgo, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { WeatherMapPanel } from "@/gis/WeatherMapPanel";
import type { FieldWeather } from "@/lib/weather";
import { formatTemp, formatWindMs, windArrow } from "@/lib/weather";

type Wx = {
  current: { temperature_2m: number; precipitation: number; wind_speed_10m: number; wind_direction_10m?: number | null } | null;
  daily: { time: string[]; precipitation_sum: number[]; temperature_2m_max: number[]; temperature_2m_min: number[] };
};
type SeasonWx = { start: string; end: string; precipitation_mm: number; gdd: number; base_temp: number };

export function StatusCharts({ field, ndviObs, latest }: { field: FieldT; ndviObs: Observation[]; latest: Observation | null }) {
  const wx = useApi<Wx>(`/fields/${field.id}/weather`);
  const sowing = field.crops[0]?.sowing_date;
  const season = useApi<SeasonWx>(`/fields/${field.id}/weather/season${sowing ? `?start=${sowing}` : ""}`);

  const ndviRows = useMemo(
    () => [...ndviObs].filter((o) => o.valid_fraction >= 0.4).sort((a, b) => a.date.localeCompare(b.date)).map((o) => ({ date: o.date, ndvi: o.mean })),
    [ndviObs],
  );

  const precipRows = useMemo(() => {
    const d = wx.data?.daily;
    if (!d?.time?.length) return [];
    let cum = 0;
    return d.time.map((date, i) => {
      cum += d.precipitation_sum[i] ?? 0;
      return { date, mm: d.precipitation_sum[i] ?? 0, cum };
    });
  }, [wx.data]);

  const gddRows = useMemo(() => {
    const d = wx.data?.daily;
    const base = season.data?.base_temp ?? 10;
    if (!d?.time?.length) return [];
    let cum = 0;
    return d.time.map((date, i) => {
      const tmax = d.temperature_2m_max[i] ?? 0;
      const tmin = d.temperature_2m_min[i] ?? 0;
      const g = Math.max(0, (tmax + tmin) / 2 - base);
      cum += g;
      return { date, gdd: g, cum };
    });
  }, [wx.data, season.data?.base_temp]);

  const periodLabel = useMemo(() => {
    if (!ndviRows.length) return daysAgo(240) + " – " + new Date().toISOString().slice(0, 10);
    return `${dateShort(ndviRows[0].date)} – ${dateShort(ndviRows[ndviRows.length - 1].date)}`;
  }, [ndviRows]);

  return (
    <section className="fd-chart-section" aria-label="Field trends">
      <div className="fd-chart-toolbar">
        <button type="button" className="fd-chart-period" disabled>Custom period</button>
        <button type="button" className="fd-chart-period fd-chart-period-active">{periodLabel}</button>
      </div>

      <div className="fd-chart-stack">
        <div className="fd-chart-row">
          <div className="fd-chart-main">
            {ndviRows.length >= 2 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={ndviRows} margin={{ left: -12, right: 4, top: 4, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={dateShort} tick={{ fontSize: 10 }} stroke="var(--text-3)" />
                  <YAxis domain={[-0.2, 1]} tick={{ fontSize: 10 }} stroke="var(--text-3)" width={28} />
                  <Tooltip labelFormatter={(d) => dateShort(String(d))} formatter={(v) => num(v as number)} />
                  <Line dataKey="ndvi" name="NDVI" stroke="#099250" strokeWidth={2} dot={{ r: 2, fill: "#FDB022" }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="fd-chart-empty subtle">Build a time series on the Data tab for a full-season NDVI chart.</div>
            )}
          </div>
          <aside className="fd-chart-side">
            <span className="fd-chart-side-label">NDVI</span>
            <strong className="fd-chart-side-val num">{latest?.mean != null ? num(latest.mean) : "—"}</strong>
            <span className="subtle">{latest ? `Updated ${dateShort(latest.date)}` : "No scene yet"}</span>
            <button type="button" className="fd-chart-dl" aria-label="Export NDVI" title="Export">
              <Download size={14} />
            </button>
          </aside>
        </div>

        <div className="fd-chart-row">
          <div className="fd-chart-main">
            {precipRows.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={precipRows} margin={{ left: -12, right: 4, top: 4, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={dateShort} tick={{ fontSize: 10 }} stroke="var(--text-3)" />
                  <YAxis tick={{ fontSize: 10 }} stroke="var(--text-3)" width={32} />
                  <Tooltip labelFormatter={(d) => dateShort(String(d))} />
                  <Area type="stepAfter" dataKey="cum" name="Cumulative mm" fill="#93C5FD" fillOpacity={0.35} stroke="#3B82F6" strokeWidth={1.5} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : wx.loading ? <Spinner /> : <div className="fd-chart-empty subtle">No precipitation data</div>}
          </div>
          <aside className="fd-chart-side">
            <CloudRain size={18} className="fd-chart-side-icon" aria-hidden />
            <strong className="fd-chart-side-val num">{season.data ? num(season.data.precipitation_mm, 0) : "—"} mm</strong>
            <span className="subtle">{season.data ? `${Math.max(1, Math.round((Date.parse(season.data.end) - Date.parse(season.data.start)) / 86400000))} day period` : "Season rain"}</span>
          </aside>
        </div>

        <div className="fd-chart-row">
          <div className="fd-chart-main">
            {gddRows.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={gddRows} margin={{ left: -12, right: 4, top: 4, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={dateShort} tick={{ fontSize: 10 }} stroke="var(--text-3)" />
                  <YAxis tick={{ fontSize: 10 }} stroke="var(--text-3)" width={36} />
                  <Tooltip labelFormatter={(d) => dateShort(String(d))} />
                  <Area dataKey="cum" name="GDD" fill="#FDB022" fillOpacity={0.4} stroke="#F59E0B" strokeWidth={1.5} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : wx.loading ? <Spinner /> : <div className="fd-chart-empty subtle">No temperature series</div>}
          </div>
          <aside className="fd-chart-side">
            <Sun size={18} className="fd-chart-side-icon" aria-hidden />
            <strong className="fd-chart-side-val num">{season.data ? `+${num(season.data.gdd, 0)}°` : "—"}</strong>
            <span className="subtle">Growing degree-days (base {season.data?.base_temp ?? 10}°C)</span>
          </aside>
        </div>
      </div>
    </section>
  );
}

export function StatusWeatherStrip({ fieldId, fieldName }: { fieldId: string; fieldName: string }) {
  const [open, setOpen] = useState(false);
  const wx = useApi<FieldWeather>(`/fields/${fieldId}/weather`);
  const c = wx.data?.current;
  if (!c && wx.loading) return <div className="fd-meta-card fd-meta-weather"><span className="spinner" /></div>;
  if (!c) return null;
  return (
    <>
      <button
        type="button"
        className="fd-meta-card fd-meta-weather num"
        aria-label="Field weather"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <TrendingUp size={14} aria-hidden />
        <span>{formatTemp(c.temperature_2m)}</span>
        <span className="fd-meta-wx-muted">{num(c.precipitation, 1)} mm</span>
        <span className="fd-meta-wx-muted">{windArrow(c.wind_direction_10m)} {formatWindMs(c.wind_speed_10m)}</span>
      </button>
      {open && (
        <div
          className="fd-weather-overlay"
          role="presentation"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <WeatherMapPanel
            fieldName={fieldName}
            data={wx.data}
            loading={wx.loading}
            error={wx.error?.message ?? null}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
    </>
  );
}
