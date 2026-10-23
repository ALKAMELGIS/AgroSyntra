import { CloudRain, Droplets, Thermometer, Wind } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Alert, Spinner } from "@/design-system/components";
import type { FieldT } from "@/lib/api";
import { dateShort, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";

type Wx = {
  provider: "openweathermap" | "open-meteo";
  step_hours: number;
  current: { temperature_2m: number; relative_humidity_2m: number; precipitation: number; wind_speed_10m: number; description?: string } | null;
  daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[]; precipitation_probability_max: number[]; et0_fao_evapotranspiration: number[] };
  spray_windows: { time: string; suitable: boolean }[];
};
type Season = { start: string; end: string; precipitation_mm: number; gdd: number; base_temp: number; provider: string };
const PROVIDER: Record<string, string> = { openweathermap: "OpenWeatherMap", "open-meteo": "Open-Meteo", "open-meteo-archive": "Open-Meteo archive" };

export function WeatherTab({ field }: { field: FieldT }) {
  const wx = useApi<Wx>(`/fields/${field.id}/weather`);
  const sowing = field.crops[0]?.sowing_date;
  const season = useApi<Season>(`/fields/${field.id}/weather/season${sowing ? `?start=${sowing}` : ""}`);
  if (wx.loading) return <Spinner label="Loading forecast…" />;
  if (wx.error) return <Alert tone="error">{wx.error.message}</Alert>;
  const d = wx.data!.daily;
  const rows = d.time.map((t, i) => ({ date: t, max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], rain: d.precipitation_sum[i], prob: d.precipitation_probability_max[i], et0: d.et0_fao_evapotranspiration[i] }));
  const c = wx.data!.current;
  const windows = wx.data!.spray_windows;
  const nextOk = windows.find((w) => w.suitable);
  return (
    <>
      {c && (
        <div className="kv">
          <div><span><Thermometer size={12} /> Now{c.description ? ` · ${c.description}` : ""}</span><b>{num(c.temperature_2m, 1)}°C</b></div>
          <div><span><Droplets size={12} /> Humidity</span><b>{Math.round(c.relative_humidity_2m)}%</b></div>
          <div><span><Wind size={12} /> Wind</span><b>{num(c.wind_speed_10m, 0)} km/h</b></div>
        </div>
      )}
      <h3>{rows.length}-day forecast</h3>
      <div style={{ height: 220 }}>
        <ResponsiveContainer>
          <ComposedChart data={rows} margin={{ left: -18, right: 0 }}>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={dateShort} tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <YAxis yAxisId="t" tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} stroke="var(--text-3)" />
            <Tooltip labelFormatter={(v) => dateShort(String(v))} />
            <Bar yAxisId="r" dataKey="rain" name="Rain mm" fill="#3B82F6" radius={[4, 4, 0, 0]} />
            <Line yAxisId="t" dataKey="max" name="Max °C" stroke="#E5484D" strokeWidth={2} dot={false} />
            <Line yAxisId="t" dataKey="min" name="Min °C" stroke="#3BCB7F" strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <h3>Spray windows · next 72 h</h3>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(windows.length, 1)}, 1fr)`, gap: 1, height: 22 }} title="Green = wind < 15 km/h, no rain, rain probability < 30%, 8–28 °C">
        {windows.map((w) => <span key={w.time} style={{ background: w.suitable ? "var(--c-green-400)" : "var(--surface-sunken)", borderRadius: 2 }} title={`${w.time.replace("T", " ")} (+${wx.data!.step_hours} h) ${w.suitable ? "suitable" : "not suitable"}`} />)}
      </div>
      <p className="subtle">{nextOk ? `Next suitable window: ${nextOk.time.replace("T", " ")}` : "No suitable spraying window in the next 72 hours."}</p>
      <h3>Season to date</h3>
      {season.loading ? <Spinner /> : season.error ? <Alert tone="warning">{season.error.message}</Alert> : season.data && (
        <div className="kv">
          <div><span><CloudRain size={12} /> Rain since {dateShort(season.data.start)}</span><b>{num(season.data.precipitation_mm, 0)} mm</b></div>
          <div><span>GDD (base {season.data.base_temp}°C)</span><b>{num(season.data.gdd, 0)}</b></div>
          <div><span>ET₀ forecast ({rows.length} d)</span><b>{num(rows.reduce((s, r) => s + (r.et0 ?? 0), 0), 0)} mm</b></div>
        </div>
      )}
      <p className="subtle">Forecast: {PROVIDER[wx.data!.provider] ?? wx.data!.provider} ({wx.data!.step_hours}-hour steps){season.data ? ` · Season history: ${PROVIDER[season.data.provider] ?? season.data.provider}` : ""} · ET₀ {wx.data!.provider === "openweathermap" ? "estimated with Hargreaves–Samani" : "FAO-56 from provider"}.</p>
    </>
  );
}
