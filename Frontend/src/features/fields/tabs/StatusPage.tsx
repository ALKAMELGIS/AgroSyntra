import { ChevronRight, CloudRain, CloudSun, Download, RefreshCw, Sprout, Sun, Wind } from "lucide-react";
import { analyse } from "../analyse";
import { useEffect, useMemo, useRef, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, ChartLegend, ChartTip, cursorLine, grid, line } from "@/design-system/charts";
import { Spinner, useToast } from "@/design-system/components";
import { DataDatePicker, DateRangePicker, RANGE_PRESETS, todayYmd, ymd, type RangePreset } from "@/design-system/DatePicker";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { FieldVerdict } from "../summary/FieldVerdict";
import { WeatherMapPanel } from "@/gis/WeatherMapPanel";
import { API_BASE, api, imageUrl, releaseImageUrl, type FieldT, type Job, type Observation, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, iso, num } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { formatTemp, formatWindMs, windArrow, type FieldWeather } from "@/lib/weather";
import { IndexPicker } from "../IndexDock";
import { INDEX_INFO, indexColor, indexRampCss, observationImage, observationMapReady, type FieldIndex } from "../indices";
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

/** Time axis ticks that stay readable at any period: half-months for short periods, months, then every 2–3 months. */
function timeTicks(start: string, end: string): { ticks: number[]; fmt: (t: number) => string } {
  const days = (Date.parse(end) - Date.parse(start)) / DAY;
  if (days <= 120) {
    const out: number[] = [];
    const d = new Date(`${start}T00:00:00`);
    d.setDate(d.getDate() <= 1 ? 1 : d.getDate() <= 15 ? 15 : 32);
    if (d.getDate() !== 1 && d.getDate() !== 15) d.setDate(1);
    while (d.getTime() <= Date.parse(`${end}T00:00:00`)) {
      out.push(d.getTime());
      if (d.getDate() === 1) d.setDate(15); else { d.setMonth(d.getMonth() + 1); d.setDate(1); }
    }
    return { ticks: out, fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }) };
  }
  const months = monthTicks(start, end);
  const every = days > 600 ? 3 : days > 300 ? 2 : 1;
  return { ticks: months.filter((_, i) => i % every === 0), fmt: (t) => {
    const d = new Date(t);
    return d.getMonth() === 0 || t === months[0] ? d.toLocaleDateString(undefined, { month: "short", year: "numeric" }) : monthFmt(t);
  } };
}

/** Round axis bounds and evenly spaced ticks (0.1 / 0.2 / 0.25 / 0.5 … steps). */
function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) { hi = lo + 1; }
  const raw = (hi - lo) / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((x) => x >= raw) ?? 10 * mag;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

type IxRow = { t: number; date: string; mean: number | null; band: [number, number]; o: Observation };

function IndexTip({ active, payload, label, ix }: { active?: boolean; payload?: { payload?: IxRow }[]; label?: unknown; ix: FieldIndex }) {
  const r = payload?.[0]?.payload;
  if (!active || !r || r.mean == null) return null;
  return (
    <div className="viz-tip">
      <div className="viz-tip-title">{date(iso(new Date(Number(label ?? r.t))))}</div>
      <div className="viz-tip-row"><i style={{ background: indexColor(ix, r.mean) }} /><span className="viz-tip-name">{INDEX_INFO[ix].label} (field mean)</span><b className="num">{num(r.mean)}</b></div>
      <div className="viz-tip-row"><i style={{ background: "var(--text-3)", opacity: 0.3 }} /><span className="viz-tip-name">Most of the field (10–90 %)</span><b className="num">{num(r.band[0])}–{num(r.band[1])}</b></div>
      <div className="viz-tip-row"><i style={{ background: "transparent" }} /><span className="viz-tip-name">Clear of clouds</span><b className="num">{Math.round(r.o.valid_fraction * 100)}%</b></div>
      <div className="viz-tip-hint">Click to show this date on the map</div>
    </div>
  );
}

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

/** Right preview: Sentinel-2 L2A natural colour (B04 · B03 · B02, 10 m) of the same date, live tiles around the field. */
function TruecolorPreview({ field, obs, neighbours }: { field: FieldT; obs: Observation | null; neighbours: GeoJSON.FeatureCollection }) {
  const [expanded, setExpanded] = useState(false);
  const sid = obs?.scene_id ?? null;
  // clipped to the field (AOI mask): only the field's own pixels of that date, clouds / shadows grey
  const tiles = useMemo(() => (sid ? [`${API_BASE}/api/v1/fields/${field.id}/tiles/${encodeURIComponent(sid)}/truecolor/{z}/{x}/{y}.png`] : null), [field.id, sid]);
  // metadata measured on the AOI too: the share of the field hidden by clouds or shadows (SCL), not the whole scene's
  const fieldClouds = obs && obs.valid_fraction != null && !obs.id.startsWith("live:") ? Math.round((1 - obs.valid_fraction) * 100) : null;
  const label = obs ? `Satellite image, ${date(obs.date)}${fieldClouds != null ? ` · clouds over field ${fieldClouds}%` : ""}` : "Satellite image";
  return (
    <FieldScenePreview field={field} neighbours={neighbours} label={label} overlayUrl={null} corners={null} tiles={tiles}
      expanded={expanded} onExpand={() => setExpanded(true)} onCloseExpand={() => setExpanded(false)}
      emptyText={!sid ? "No clear image yet" : undefined} />
  );
}

/** OneSoil-style field Status page: crop · VRA potential · weather, satellite data for a date, season charts. */
export function StatusPage({ field, fields, zoneMaps, onEditCrop, onCreateRx, onShowMap }: {
  field: FieldT; fields: FieldT[]; zoneMaps: ZoneMapT[] | undefined; onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const { activeIndex: ix, activeObservation, setActiveObservation, mapLayer, setMapLayer, setIndexLayerVisible, contrast, period: wsPeriod, setPeriod } = useWorkspace();
  const info = INDEX_INFO[ix];
  const obs = useFieldIndexObservations(field.id);
  const wx = useApi<FieldWeather>(`/fields/${field.id}/weather`, [field.id]);
  const [wxOpen, setWxOpen] = useState(false);
  const running = (() => { const c = field.crops[0]; return !!c?.sowing_date && Date.parse(c.sowing_date) <= Date.now() && (!c.harvest_date || Date.parse(c.harvest_date) >= Date.now()); })();
  const defPeriod = usePeriod(field, running ? "season" : "year");
  const sowing = field.crops[0]?.sowing_date;
  const presets = useMemo<RangePreset[]>(() => [
    ...(sowing ? [{ label: "This season", range: (): [string, string] => [sowing, todayYmd()] }] : []),
    ...RANGE_PRESETS,
  ], [sowing]);
  // the chosen range is shared by every view; a preset ("This year", "Last 30 days") always runs up to today
  const period = useMemo(() => {
    if (!wsPeriod) return defPeriod;
    const pre = presets.find((x) => x.label === wsPeriod.label);
    const [start, end] = pre ? pre.range() : wsPeriod.range;
    return { start, end, label: wsPeriod.label ?? "" };
  }, [wsPeriod, defPeriod, presets]);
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
  const newest = list[list.length - 1] ?? null;
  // "Latest": showing the newest clear date; it moves on by itself when a newer acquisition arrives
  const live = !cur || !newest || cur.scene_id === newest.scene_id;
  const prevNewest = useRef<string | null>(null);
  useEffect(() => {
    const was = prevNewest.current;
    prevNewest.current = newest?.scene_id ?? null;
    if (was && newest && was !== newest.scene_id && activeObservation?.scene_id === was) setActiveObservation(newest);
  }, [newest?.scene_id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Any day of the calendar: the nearest clear acquisition already analysed, else the catalogue is asked for that
   *  day (± 15 days) and the closest scene is analysed on the spot. */
  const pickDay = async (d: string) => {
    setIndexLayerVisible(true);
    const dist = (x: string) => Math.abs(Date.parse(x) - Date.parse(d));
    const near = [...list].sort((a, b) => dist(a.date) - dist(b.date))[0];
    if (near && dist(near.date) <= 6 * 864e5) { setActiveObservation(near); return; }
    try {
      const from = ymd(new Date(Date.parse(`${d}T00:00:00`) - 15 * 864e5)), to = ymd(new Date(Date.parse(`${d}T00:00:00`) + 15 * 864e5));
      const scenes = await api<{ id: string; date: string; cloud_cover: number | null }[]>(`/fields/${field.id}/scenes?start=${from}&end=${to}&max_cloud=60`);
      const best = [...scenes].sort((a, b) => dist(a.date) - dist(b.date) || (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100))[0];
      if (!best) { if (near) setActiveObservation(near); toast(`No Sentinel-2 image within 15 days of ${date(d)}`); return; }
      if (!can("analysis:run")) { toast("Your role can't analyse new dates"); return; }
      const fresh = await analyse(field.id, best.id, ix);
      obs.upsert(fresh);
      setActiveObservation(fresh);
      if (fresh.date < period.start || fresh.date > period.end) setPeriod({ range: [ymd(new Date(Date.parse(`${fresh.date}T00:00:00`) - 60 * 864e5)), ymd(new Date(Math.min(Date.now(), Date.parse(`${fresh.date}T00:00:00`) + 60 * 864e5)))] });
    } catch (e) { toast(errorMessage(e), true); }
  };
  const idxSrc = usePath(cur && observationMapReady(cur) ? observationImage(cur, contrast) : null);

  const inPeriod = useMemo(() => list.filter((o) => o.date >= period.start && o.date <= period.end), [list, period]);
  const startHistory = async (auto: boolean) => {
    const key = `${field.id}:${ix}:${period.start}`;
    if (auto && historyRequested.has(key)) return;
    historyRequested.add(key);
    try {
      const j = await api<Job>(`/fields/${field.id}/timeseries`, { body: { start: period.start, end: period.end, indices: [ix], max_cloud: 60, max_scenes: 80, images: false } }); // the chart needs numbers only: several times faster
      setJobId(j.id);
    } catch (e) { if (!auto) toast(errorMessage(e), true); }
  };
  // OneSoil fills the season curve by itself: one background job per field / index / period
  useEffect(() => {
    if (!obs.all.data || jobId || !can("analysis:run")) return;
    if (inPeriod.length < 4) void startHistory(true);
  }, [obs.all.data, ix, period.start]); // eslint-disable-line react-hooks/exhaustive-deps

  const t0 = Date.parse(`${period.start}T00:00:00`), t1 = Date.parse(`${period.end}T00:00:00`);
  const { ticks, fmt: tickFmt } = useMemo(() => timeTicks(period.start, period.end), [period]);
  // one point per day (two tiles / satellites on one date would draw a vertical jump): the clearer one
  const rows = useMemo<IxRow[]>(() => {
    const byDay = new Map<string, Observation>();
    for (const o of inPeriod) { const c = byDay.get(o.date); if (!c || o.valid_fraction > c.valid_fraction) byDay.set(o.date, o); }
    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((o) => ({
      t: Date.parse(`${o.date}T00:00:00`), date: o.date, mean: o.mean,
      band: [o.p10 ?? o.min ?? o.mean ?? 0, o.p90 ?? o.max ?? o.mean ?? 0] as [number, number], o,
    }));
  }, [inPeriod]);
  const [lo, hi] = [Number(info.range[0]), Number(info.range[1])];
  // the axis follows the data (with a margin), so changes are visible instead of squeezed into the full index range
  const yTicks = useMemo(() => {
    const v = rows.flatMap((r) => [r.band[0], r.band[1], r.mean]).filter((x): x is number => x != null && Number.isFinite(x));
    if (!v.length) return niceTicks(lo, hi);
    const a = Math.min(...v), b = Math.max(...v), pad = Math.max((b - a) * 0.08, 0.02);
    return niceTicks(Math.max(lo - 1, a - pad), b + pad, 5);
  }, [rows, lo, hi]);
  const yDomain: [number, number] = [yTicks[0], yTicks[yTicks.length - 1]];
  const yDigits = yTicks.length > 1 && Math.abs(yTicks[1] - yTicks[0]) < 0.1 ? 2 : 1;
  const gradId = `ix-grad-${ix}`;
  const curRow = cur ? rows.find((r) => r.o.scene_id === cur.scene_id || r.date === cur.date) ?? null : null;
  const prevRow = curRow ? [...rows].reverse().find((r) => r.t < curRow.t && r.mean != null) ?? null : null;
  const change = curRow?.mean != null && prevRow?.mean != null ? curRow.mean - prevRow.mean : null;

  const fin = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v : null);
  const wxRows = useMemo(() => (season.data?.days ?? []).map((d) => ({ t: Date.parse(`${d.date}T00:00:00`), date: d.date, rain: fin(d.rain_cum), daily: fin(d.precipitation), gdd: fin(d.gdd_cum) })), [season.data]);
  const hasRain = wxRows.filter((r) => r.rain != null).length > 1;
  const hasGdd = wxRows.filter((r) => r.gdd != null).length > 1;
  const maxOf = (k: "rain" | "gdd") => Math.max(0, ...wxRows.map((r) => r[k] ?? 0));
  const days = season.data?.days.length ?? 0;
  const lastRain = useMemo(() => [...(season.data?.days ?? [])].reverse().find((d) => (d.precipitation ?? 0) >= 0.5) ?? null, [season.data]);
  const rainTicks = useMemo(() => niceTicks(0, Math.max(10, maxOf("rain")), 5), [wxRows]); // eslint-disable-line react-hooks/exhaustive-deps
  const gddTicks = useMemo(() => niceTicks(0, Math.max(50, maxOf("gdd")), 5), [wxRows]); // eslint-disable-line react-hooks/exhaustive-deps
  const gddLast = [...wxRows].reverse().find((r) => r.gdd != null) ?? null;
  const gddWeekAgo = gddLast ? [...wxRows].reverse().find((r) => r.gdd != null && r.t <= gddLast.t - 7 * DAY) ?? null : null;
  const gddWeek = gddLast?.gdd != null && gddWeekAgo?.gdd != null ? gddLast.gdd - gddWeekAgo.gdd : null;
  const plotMargin = { left: 0, right: 12, top: 10, bottom: 0 };
  const yW = 46;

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
      <FieldVerdict field={field} ndvi={obs.pick("ndvi").data} />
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
        <DataDatePicker dates={list.map((o) => o.date)} value={cur?.date ?? null} latest={list[list.length - 1]?.date ?? null} live={live}
          onPick={(d) => void pickDay(d)} onLatest={() => { setIndexLayerVisible(true); setActiveObservation(newest); }}
          onPrev={() => go(-1)} onNext={() => go(1)} canPrev={at > 0} canNext={at >= 0 && at < list.length - 1} />
      </div>
      <div className="fd-preview-row fp-previews">
        <FieldScenePreview field={field} neighbours={neighbours} label={`${info.label}${cur ? `, ${date(cur.date)}` : ""}`}
          topLeft={<IndexPicker variant="dark" up={false} />} overlayUrl={idxSrc} corners={cur?.corners ?? null}
          ramp={indexRampCss(ix)} rampLabels={contrast ? ["Min", "Max"] : info.range} showLegend overlayOpacity={1}
          placeholder={cur && !idxSrc ? <span className="spinner" /> : undefined} onExpand={onShowMap} />
        <TruecolorPreview field={field} obs={cur} neighbours={neighbours} />
      </div>

      <div className="fp-period">
        <DateRangePicker value={[period.start, period.end]} presets={presets} onChange={(range, label) => setPeriod({ range, label })} />
      </div>

      <section className="fp-chart">
        <div className="fp-chart-main">
          <div className="fp-chart-plot">
            {rows.length >= 2 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={plotMargin} style={{ cursor: "pointer" }}
                  onClick={(e) => { const r = (e?.activePayload?.[0]?.payload as { o?: Observation } | undefined)?.o; if (r) { setActiveObservation(r); setIndexLayerVisible(true); } }}>
                  <defs>
                    <linearGradient id={gradId} x1="0" y1="1" x2="0" y2="0">
                      {info.colors.map((col, k) => {
                        const v = lo + ((hi - lo) * k) / (info.colors.length - 1);
                        return <stop key={k} offset={`${Math.max(0, Math.min(1, (v - yDomain[0]) / (yDomain[1] - yDomain[0]))) * 100}%`} stopColor={col} />;
                      })}
                    </linearGradient>
                  </defs>
                  <CartesianGrid {...grid} strokeDasharray="3 4" />
                  <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={tickFmt} {...axis} tickMargin={8} minTickGap={18} />
                  <YAxis domain={yDomain} ticks={yTicks} {...axis} width={yW} tickFormatter={(v: number) => v.toFixed(yDigits)} />
                  <Tooltip cursor={cursorLine} content={<IndexTip ix={ix} />} />
                  <Area type="monotone" dataKey="band" stroke="none" fill="var(--text-3)" fillOpacity={0.12} isAnimationActive={false} name="10–90 %" activeDot={false} />
                  {curRow && <ReferenceLine x={curRow.t} stroke="var(--text-2)" strokeDasharray="3 3" strokeOpacity={0.6} />}
                  <Line type="monotone" dataKey="mean" name={info.label} stroke={`url(#${gradId})`} strokeWidth={2.5} connectNulls isAnimationActive={false}
                    dot={(d: { cx?: number; cy?: number; payload?: IxRow; index?: number }) => d.cx == null || d.cy == null || d.payload?.mean == null ? <g key={d.index} />
                      : <circle key={d.index} cx={d.cx} cy={d.cy} r={rows.length > 60 ? 1.8 : 2.6} fill={indexColor(ix, d.payload.mean)} stroke="var(--surface)" strokeWidth={1} />}
                    activeDot={{ r: 5.5, stroke: "var(--surface)", strokeWidth: 2 }} />
                  {curRow?.mean != null && <ReferenceDot x={curRow.t} y={curRow.mean} r={6} fill={indexColor(ix, curRow.mean)} stroke="var(--text)" strokeWidth={2} />}
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="fp-chart-empty subtle">{jobId ? `Reading Sentinel-2 history… ${Math.round((job?.progress ?? 0) * 100)}%` : `Not enough clear ${info.label} observations in this period yet.`}</div>
            )}
          </div>
          {rows.length >= 2 && (
            <ChartLegend items={[
              { label: `${info.label}, field mean`, color: indexColor(ix, (lo + hi) / 2) },
              { label: "Most of the field (10–90 %)", color: "color-mix(in srgb, var(--text-3) 30%, transparent)" },
              { label: "Selected date", color: "var(--text-2)", dashed: true },
            ]} />
          )}
        </div>
        <aside className="fp-chart-side">
          <b>{info.label}</b>
          <span className="fp-chart-big num">{cur?.mean != null ? num(cur.mean) : "—"}
            {change != null && <span className={`fp-chart-delta ${change < 0 ? "is-down" : "is-up"}`}>{change >= 0 ? "+" : "−"}{num(Math.abs(change))}</span>}</span>
          <small className="subtle">{cur ? date(cur.date) : ""}{prevRow && change != null ? ` · vs ${date(prevRow.date)}` : ""}</small>
          <small className="subtle">{rows.length} clear {rows.length === 1 ? "date" : "dates"} in this period</small>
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
        <div className="fp-chart-main">
          <div className="fp-chart-plot fp-chart-plot--sm">
            {hasRain ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={wxRows} margin={plotMargin}>
                  <CartesianGrid {...grid} strokeDasharray="3 4" />
                  <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={tickFmt} {...axis} tickMargin={8} minTickGap={18} />
                  <YAxis {...axis} width={yW} domain={[0, rainTicks[rainTicks.length - 1]]} ticks={rainTicks} tickFormatter={(v: number) => `${v}`} />
                  <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(t) => date(iso(new Date(Number(t))))} fmt={(v) => `${num(v, 1)} mm`} />} />
                  <Bar dataKey="daily" name="Rain that day" fill="var(--viz-2)" fillOpacity={0.55} maxBarSize={5} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                  <Area type="stepAfter" dataKey="rain" name="Total since start" stroke="var(--viz-2)" strokeWidth={2} fill="var(--viz-2)" fillOpacity={0.08} isAnimationActive={false} activeDot={line.activeDot} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="fp-chart-empty subtle">{season.loading ? <Spinner /> : season.error ? `Weather history unavailable · ${season.error.message}` : "No rainfall history for this field yet"}</div>}
          </div>
          {hasRain && <ChartLegend items={[{ label: "Total since start, mm", color: "var(--viz-2)" }, { label: "Rain per day, mm", color: "color-mix(in srgb, var(--viz-2) 55%, transparent)" }]} />}
        </div>
        <aside className="fp-chart-side">
          <b>Precipitation</b>
          <span className="fp-chart-big num"><CloudRain size={22} className="fp-rain-ico" /> {season.data && hasRain ? num(season.data.precipitation_mm, 0) : "—"} mm</span>
          <small className="subtle">{days && hasRain ? `Total over ${days} days` : ""}</small>
          {lastRain && <small className="subtle">{`Last rain ${date(lastRain.date)} · ${num(lastRain.precipitation ?? 0, 1)} mm`}</small>}
        </aside>
      </section>

      <section className="fp-chart">
        <div className="fp-chart-main">
          <div className="fp-chart-plot fp-chart-plot--sm">
            {hasGdd ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={wxRows} margin={plotMargin}>
                  <defs><linearGradient id="fp-gdd" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#F79009" stopOpacity={0.35} /><stop offset="100%" stopColor="#F79009" stopOpacity={0.03} /></linearGradient></defs>
                  <CartesianGrid {...grid} strokeDasharray="3 4" />
                  <XAxis dataKey="t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={tickFmt} {...axis} tickMargin={8} minTickGap={18} />
                  <YAxis {...axis} width={yW} domain={[0, gddTicks[gddTicks.length - 1]]} ticks={gddTicks} tickFormatter={(v: number) => num(v, 0)} />
                  <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(t) => date(iso(new Date(Number(t))))} fmt={(v) => `${num(v, 0)}°`} />} />
                  <Area type="monotone" dataKey="gdd" name="Degree-days since start" stroke="#F79009" strokeWidth={2} fill="url(#fp-gdd)" isAnimationActive={false} activeDot={line.activeDot} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="fp-chart-empty subtle">{season.loading ? <Spinner /> : "No temperature history"}</div>}
          </div>
        </div>
        <aside className="fp-chart-side">
          <b>Growing degree-days</b>
          <span className="fp-chart-big num"><Sun size={22} className="fp-gdd-ico" /> {season.data && hasGdd ? `+${num(season.data.gdd, 0)}°` : "—"}</span>
          <small className="subtle">{season.data && hasGdd ? `Heat accumulated above ${season.data.base_temp} °C over ${days} days` : ""}</small>
          {gddWeek != null && <small className="subtle">{`+${num(gddWeek, 0)}° in the last 7 days · ≈ ${num(gddWeek / 7, 0)}° a day`}</small>}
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
