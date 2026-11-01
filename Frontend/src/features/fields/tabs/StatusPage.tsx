import { ChevronLeft, ChevronRight, CloudRain, CloudSun, Download, RefreshCw, Sprout, Sun, Wind } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Spinner, useToast } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { WeatherMapPanel } from "@/gis/WeatherMapPanel";
import { api, imageUrl, releaseImageUrl, type FieldT, type Job, type Observation, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, iso, num } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { formatTemp, formatWindMs, windArrow, type FieldWeather } from "@/lib/weather";
import { IndexPicker } from "../IndexDock";
import { INDEX_INFO, indexRampCss, observationImage, observationMapReady } from "../indices";
import { useFieldIndexObservations } from "../useFieldIndexObservations";
import { isIndexLayer, mapLayerForIndex, useWorkspace } from "../workspace";
import { VraCard } from "./Vra";

type SeasonWx = {
  start: string; end: string; precipitation_mm: number; gdd: number; base_temp: number;
  days: { date: string; tmax: number; tmin: number; precipitation: number | null; gdd_cum: number; rain_cum: number }[];
};
type PeriodId = "season" | "12m" | "year";
const DAY = 864e5;
const CLEAR = 0.3;
const historyRequested = new Set<string>();

function usePeriod(field: FieldT, id: PeriodId): { start: string; end: string; label: string } {
  return useMemo(() => {
    const today = new Date();
    const end = iso(today);
    const crop = field.crops[0];
    if (id === "season" && crop?.sowing_date && Date.parse(crop.sowing_date) > Date.now() - 395 * DAY) {
      const hv = crop.harvest_date && Date.parse(crop.harvest_date) < Date.now() ? crop.harvest_date : end;
      return { start: crop.sowing_date, end: hv, label: "This season" };
    }
    if (id === "12m") return { start: iso(new Date(Date.now() - 365 * DAY)), end, label: "Last 12 months" };
    return { start: `${today.getFullYear()}-01-01`, end, label: `${today.getFullYear()}` };
  }, [field.crops, id]);
}

function monthTicks(start: string, end: string): number[] {
  const out: number[] = [];
  const d = new Date(`${start}T00:00:00`);
  d.setDate(1);
  if (d.getTime() < Date.parse(`${start}T00:00:00`)) d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= Date.parse(`${end}T00:00:00`)) { out.push(d.getTime()); d.setMonth(d.getMonth() + 1); }
  return out;
}
const monthFmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short" });

function usePath(path: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src;
}

/** Right preview: true-colour Sentinel-2 of the same date (computed once per scene, then cached server-side). */
function TruecolorPreview({ field, obs, neighbours }: { field: FieldT; obs: Observation | null; neighbours: GeoJSON.FeatureCollection }) {
  const { can } = useAuth();
  const [tc, setTc] = useState<Observation | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sid = obs?.scene_id;
  useEffect(() => {
    setTc(null);
    if (!sid) return;
    let live = true;
    setLoading(true);
    (async () => {
      try {
        const list = await api<Observation[]>(`/fields/${field.id}/observations?index=truecolor`);
        let o = list.find((x) => x.scene_id === sid) ?? null;
        if (!o?.image_url && can("analysis:run")) o = await api<Observation>(`/fields/${field.id}/analysis`, { body: { scene_id: sid, index: "truecolor", stretch: "absolute" } });
        if (live) setTc(o);
      } catch { /* optional preview */ } finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [field.id, sid, can]);
  const src = usePath(tc?.image_url ?? null);
  return (
    <FieldScenePreview field={field} neighbours={neighbours} label={`Satellite image${obs ? `, ${date(obs.date)}` : ""}`} overlayUrl={src} corners={tc?.corners ?? obs?.corners ?? null}
      overlayOpacity={0.95} expanded={expanded} onExpand={() => setExpanded(true)} onCloseExpand={() => setExpanded(false)}
      placeholder={loading ? <span className="spinner" /> : undefined} />
  );
}

/** OneSoil-style field Status page: crop · VRA potential · weather, satellite data for a date, season charts. */
export function StatusPage({ field, fields, zoneMaps, onEditCrop, onCreateRx, onShowMap }: {
  field: FieldT; fields: FieldT[]; zoneMaps: ZoneMapT[] | undefined; onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const { activeIndex: ix, activeObservation, setActiveObservation, mapLayer, setMapLayer, setIndexLayerVisible, contrast } = useWorkspace();
  const info = INDEX_INFO[ix];
  const obs = useFieldIndexObservations(field.id);
  const wx = useApi<FieldWeather>(`/fields/${field.id}/weather`, [field.id]);
  const [wxOpen, setWxOpen] = useState(false);
  const running = (() => { const c = field.crops[0]; return !!c?.sowing_date && Date.parse(c.sowing_date) <= Date.now() && (!c.harvest_date || Date.parse(c.harvest_date) >= Date.now()); })();
  const [periodId, setPeriodId] = useState<PeriodId>(running ? "season" : "year");
  const period = usePeriod(field, periodId);
  const season = useApi<SeasonWx>(`/fields/${field.id}/weather/season?start=${period.start}`, [field.id, period.start]);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId, (j) => { setJobId(null); void obs.all.reloadSilent(); if (j.status !== "succeeded") toast(j.error ?? "History update failed", true); }, 1500);
  useEffect(() => { if (jobId && job?.status === "running") void obs.all.reloadSilent(); }, [jobId, job?.progress]); // eslint-disable-line react-hooks/exhaustive-deps

  // the page shows an index: make sure the map layer is one (the map drives hydration of the selected date)
  useEffect(() => { if (!isIndexLayer(mapLayer)) { setMapLayer(mapLayerForIndex(ix)); setIndexLayerVisible(true); } }, [field.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const neighbours = useMemo<GeoJSON.FeatureCollection>(() => ({
    type: "FeatureCollection",
    features: fields.filter((f) => f.id !== field.id).map((f) => ({ type: "Feature", geometry: f.geometry, properties: {} })),
  }), [fields, field.id]);

  const list = useMemo(() => (obs.pick(ix).data ?? []).filter((o) => o.mean != null && o.valid_fraction >= CLEAR).sort((a, b) => a.date.localeCompare(b.date)), [obs, ix]);
  const cur = activeObservation && activeObservation.index === ix ? activeObservation : list[list.length - 1] ?? null;
  const at = cur ? list.findIndex((o) => o.scene_id === cur.scene_id) : -1;
  const go = (d: -1 | 1) => { const n = list[at + d]; if (n) { setActiveObservation(n); setIndexLayerVisible(true); } };
  const idxSrc = usePath(cur && observationMapReady(cur) ? observationImage(cur, contrast) : null);

  const inPeriod = useMemo(() => list.filter((o) => o.date >= period.start && o.date <= period.end), [list, period]);
  const startHistory = async (auto: boolean) => {
    const key = `${field.id}:${ix}:${period.start}`;
    if (auto && historyRequested.has(key)) return;
    historyRequested.add(key);
    try {
      const j = await api<Job>(`/fields/${field.id}/timeseries`, { body: { start: period.start, end: period.end, indices: [ix], max_cloud: 60, max_scenes: 80, images: true } });
      setJobId(j.id);
    } catch (e) { if (!auto) toast(errorMessage(e), true); }
  };
  // OneSoil fills the season curve by itself: one background job per field / index / period
  useEffect(() => {
    if (!obs.all.data || jobId || !can("analysis:run")) return;
    if (inPeriod.length < 4) void startHistory(true);
  }, [obs.all.data, ix, period.start]); // eslint-disable-line react-hooks/exhaustive-deps

  const t0 = Date.parse(`${period.start}T00:00:00`), t1 = Date.parse(`${period.end}T00:00:00`);
  const ticks = useMemo(() => monthTicks(period.start, period.end), [period]);
  const rows = useMemo(() => inPeriod.map((o) => ({
    t: Date.parse(`${o.date}T00:00:00`), date: o.date, mean: o.mean, band: [o.p10 ?? o.min ?? o.mean, o.p90 ?? o.max ?? o.mean] as [number, number], o,
  })), [inPeriod]);
  const [lo, hi] = [Number(info.range[0]), Number(info.range[1])];
  const yDomain: [number, number] = [Math.min(lo, ...rows.map((r) => r.band[0] ?? lo)), Math.max(hi, ...rows.map((r) => r.band[1] ?? hi))];
  const gradId = `ix-grad-${ix}`;

  const wxRows = useMemo(() => (season.data?.days ?? []).map((d) => ({ t: Date.parse(`${d.date}T00:00:00`), rain: d.rain_cum, gdd: d.gdd_cum })), [season.data]);
  const days = season.data?.days.length ?? 0;
  const mildDays = season.data?.days.filter((d) => { const m = (d.tmax + d.tmin) / 2; return m >= 10 && m <= 30; }).length ?? 0;

  const exportCsv = () => {
    const csv = ["date,scene_id,index,mean,p10,p90,min,max,clear_fraction", ...inPeriod.map((o) => [o.date, o.scene_id, ix, o.mean, o.p10, o.p90, o.min, o.max, o.valid_fraction].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `${field.name}-${ix}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const crop = field.crops[0];
  const c = wx.data?.current;
  const sownDays = crop?.sowing_date ? Math.floor((Date.now() - Date.parse(crop.sowing_date)) / DAY) : null;

  return (
    <div className="fp">
      <div className="fp-cards">
        {crop ? (
          <button type="button" className="fp-card fp-card--crop" onClick={onEditCrop}>
            <Sprout size={18} />
            <span className="fp-card-main"><b>{crop.crop}{crop.variety ? ` · ${crop.variety}` : ""}</b>
              <small>{crop.sowing_date ? `Sown ${date(crop.sowing_date)}${running && sownDays != null ? ` · day ${sownDays}` : ""}` : "Add sowing date"}{crop.harvest_date ? ` · harvest ${date(crop.harvest_date)}` : ""}</small></span>
          </button>
        ) : (
          <button type="button" className="fp-card fp-card--add" onClick={onEditCrop}><Sprout size={16} /> Add crop</button>
        )}
        <VraCard field={field} zoneMaps={zoneMaps} latest={(obs.pick("ndvi").data ?? []).filter((o) => o.valid_fraction >= 0.6).pop() ?? null} onCreateRx={onCreateRx} />
        <button type="button" className="fp-card fp-card--wx" onClick={() => setWxOpen(true)} disabled={!c}>
          {wx.loading ? <span className="spinner" /> : c ? (
            <>
              {(c.cloud_cover ?? 0) > 40 ? <CloudSun size={30} className="fp-wx-ico" /> : <Sun size={30} className="fp-wx-ico fp-wx-sun" />}
              <b className="fp-wx-temp num">{formatTemp(c.temperature_2m)}</b>
              <span className="fp-wx-side num"><span><CloudRain size={13} /> {num(c.precipitation, 0)} mm</span><span><Wind size={13} /> {formatWindMs(c.wind_speed_10m)} {windArrow(c.wind_direction_10m)}</span></span>
              <ChevronRight size={16} className="fp-card-go" />
            </>
          ) : <span className="subtle">Weather unavailable{wx.error ? ` · ${wx.error.message}` : ""}</span>}
        </button>
      </div>

      <div className="fp-sat-head">
        <h3>Satellite data</h3>
        <div className="fp-pager" role="group" aria-label="Satellite date">
          <button type="button" aria-label="Previous date" disabled={at <= 0} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <b className="num">{cur ? date(cur.date) : "No clear date yet"}</b>
          <button type="button" aria-label="Next date" disabled={at < 0 || at >= list.length - 1} onClick={() => go(1)}><ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="fd-preview-row fp-previews">
        <FieldScenePreview field={field} neighbours={neighbours} label={`${info.label}${cur ? `, ${date(cur.date)}` : ""}`}
          topLeft={<IndexPicker variant="dark" up={false} />} overlayUrl={idxSrc} corners={cur?.corners ?? null}
          ramp={indexRampCss(ix)} rampLabels={contrast ? ["Min", "Max"] : info.range} showLegend overlayOpacity={1}
          placeholder={cur && !idxSrc ? <span className="spinner" /> : undefined} onExpand={onShowMap} />
        <TruecolorPreview field={field} obs={cur} neighbours={neighbours} />
      </div>

      <div className="fp-period">
        <label className="wx-select">
          <select value={periodId} onChange={(e) => setPeriodId(e.target.value as PeriodId)} aria-label="Period">
            {field.crops[0]?.sowing_date && <option value="season">This season</option>}
            <option value="year">{new Date().getFullYear()}</option>
            <option value="12m">Last 12 months</option>
          </select>
        </label>
        <span className="fp-period-range num">{date(period.start)} – {date(period.end)}</span>
      </div>

      <section className="fp-chart">
        <div className="fp-chart-plot">
          {rows.length >= 2 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ left: -6, right: 8, top: 8, bottom: 0 }}
                onClick={(e) => { const r = (e?.activePayload?.[0]?.payload as { o?: Observation } | undefined)?.o; if (r) { setActiveObservation(r); setIndexLayerVisible(true); } }}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="1" x2="0" y2="0">
                    {info.colors.map((col, i) => {
                      const v = lo + ((hi - lo) * i) / (info.colors.length - 1);
                      return <stop key={i} offset={`${Math.max(0, Math.min(1, (v - yDomain[0]) / (yDomain[1] - yDomain[0]))) * 100}%`} stopColor={col} />;
                    })}
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={monthFmt} tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" />
                <YAxis domain={yDomain} tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" width={40} tickFormatter={(v: number) => v.toFixed(2)} />
                <Tooltip labelFormatter={(t) => date(iso(new Date(Number(t))))}
                  formatter={(v: number | number[], n: string) => (Array.isArray(v) ? [`${num(v[0])} – ${num(v[1])}`, "P10–P90"] : [num(v), n])}
                  contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
                <Area dataKey="band" stroke="none" fill="var(--text-3)" fillOpacity={0.12} isAnimationActive={false} name="P10–P90" />
                {cur && <ReferenceLine x={Date.parse(`${cur.date}T00:00:00`)} stroke="var(--text-2)" strokeDasharray="3 3" />}
                <Line dataKey="mean" name={info.label} stroke={`url(#${gradId})`} strokeWidth={2.4} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <div className="fp-chart-empty subtle">{jobId ? `Reading Sentinel-2 history… ${Math.round((job?.progress ?? 0) * 100)}%` : `Not enough clear ${info.label} observations in this period yet.`}</div>
          )}
        </div>
        <aside className="fp-chart-side">
          <b>{info.label}</b>
          <span className="fp-chart-big num">{cur?.mean != null ? num(cur.mean) : "—"}</span>
          <small className="subtle">{inPeriod.length} clear dates</small>
          <span className="fp-chart-actions">
            {can("analysis:run") && (
              <button type="button" className="wx-icon-btn" title="Update history from Sentinel-2" aria-label="Update history" onClick={() => void startHistory(false)} disabled={!!jobId}>
                <RefreshCw size={15} className={jobId ? "ixd-spin-inline" : undefined} />
              </button>
            )}
            <button type="button" className="wx-icon-btn" title="Export CSV" aria-label="Export CSV" onClick={exportCsv} disabled={!inPeriod.length}><Download size={15} /></button>
          </span>
        </aside>
      </section>

      <section className="fp-chart">
        <div className="fp-chart-plot fp-chart-plot--sm">
          {wxRows.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={wxRows} margin={{ left: -6, right: 8, top: 8, bottom: 0 }}>
                <defs><linearGradient id="fp-rain" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#60A5FA" stopOpacity={0.55} /><stop offset="100%" stopColor="#60A5FA" stopOpacity={0.04} /></linearGradient></defs>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={monthFmt} tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" />
                <YAxis tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" width={40} />
                <Tooltip labelFormatter={(t) => date(iso(new Date(Number(t))))} formatter={(v: number) => [`${num(v, 1)} mm`, "Accumulated"]} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Area type="stepAfter" dataKey="rain" stroke="#3B82F6" strokeWidth={2} fill="url(#fp-rain)" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          ) : <div className="fp-chart-empty subtle">{season.loading ? <Spinner /> : season.error ? `Weather history unavailable · ${season.error.message}` : "No weather history"}</div>}
        </div>
        <aside className="fp-chart-side">
          <b>Accumulated precipitation</b>
          <span className="fp-chart-big num"><CloudRain size={22} className="fp-rain-ico" /> {season.data ? num(season.data.precipitation_mm, 0) : "—"} mm</span>
          <small className="subtle">{days} day period</small>
        </aside>
      </section>

      <section className="fp-chart">
        <div className="fp-chart-plot fp-chart-plot--sm">
          {wxRows.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={wxRows} margin={{ left: -6, right: 8, top: 8, bottom: 0 }}>
                <defs><linearGradient id="fp-gdd" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#F79009" stopOpacity={0.5} /><stop offset="100%" stopColor="#F79009" stopOpacity={0.04} /></linearGradient></defs>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={monthFmt} tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" />
                <YAxis tick={{ fontSize: 11, fill: "var(--text-3)" }} stroke="var(--border)" width={40} />
                <Tooltip labelFormatter={(t) => date(iso(new Date(Number(t))))} formatter={(v: number) => [`${num(v, 0)}°`, "Degree-days"]} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Area dataKey="gdd" stroke="#F79009" strokeWidth={2} fill="url(#fp-gdd)" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          ) : <div className="fp-chart-empty subtle">{season.loading ? <Spinner /> : "No temperature history"}</div>}
        </div>
        <aside className="fp-chart-side">
          <b>Growing degree-days</b>
          <span className="fp-chart-big num"><Sun size={22} className="fp-gdd-ico" /> {season.data ? `+${num(season.data.gdd, 0)}°` : "—"}</span>
          <small className="subtle">{season.data ? `In ${mildDays} of ${days} days the temperature was between +10° and +30° (base ${season.data.base_temp}°)` : ""}</small>
        </aside>
      </section>

      {wxOpen && (
        <div className="fd-weather-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setWxOpen(false); }}>
          <WeatherMapPanel fieldName={field.name} data={wx.data} loading={wx.loading} error={wx.error?.message ?? null} onClose={() => setWxOpen(false)} />
        </div>
      )}
    </div>
  );
}
