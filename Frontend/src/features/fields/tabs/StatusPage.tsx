import { Download, RefreshCw } from "lucide-react";
import { farmTiles, liveTiles, type LiveConfig } from "@/lib/live";
import { CropTimeline } from "../CropTimeline";
import { FieldSensors } from "@/features/sensors/FieldSensors";
import { FieldMachines } from "@/features/fleet/FieldMachines";
import { currentCrop } from "../crops";
import { cropStagesFor } from "../cropStages";
import { analyse } from "../analyse";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/design-system/components";
import { DataDatePicker, DateRangePicker, fmtDay, RANGE_PRESETS, todayYmd, ymd, type RangePreset } from "@/design-system/DatePicker";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { StatusGauges } from "../summary/StatusGauges";
import { WeatherMapPanel } from "@/gis/WeatherMapPanel";
import { API_BASE, api, imageUrl, releaseImageUrl, type FieldT, type Job, type Observation, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { currentLang } from "@/lib/i18n";
import { date, iso } from "@/lib/format";
import { errorMessage, useApi, useJob, useLocalState } from "@/lib/hooks";
import type { FieldWeather } from "@/lib/weather";
import { IndexPicker, ResolutionToggle } from "../IndexDock";
import { superResOf, type SuperRes } from "../superres";
import { INDEX_INFO, indexRampCss, observationImage, observationMapReady, type FieldIndex } from "../indices";
import { useFieldIndexObservations } from "../useFieldIndexObservations";
import { isIndexLayer, mapLayerForIndex, useWorkspace } from "../workspace";
import { HeatCard, IndexTrendCard, RainCard, type IxRow, type WxDay, type WxNormals } from "./FieldCharts";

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
export function StatusPage({ field, fields, zoneMaps, onEditCrop, onCreateRx, onShowMap, onOpenIrrigation }: {
  field: FieldT; fields: FieldT[]; zoneMaps: ZoneMapT[] | undefined; onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void;
  onOpenIrrigation?: () => void;
}) {
  const { can, has } = useAuth();
  const toast = useToast();
  const { activeIndex: ix, activeObservation, setActiveObservation, mapLayer, setMapLayer, setIndexLayerVisible, contrast, period: wsPeriod, setPeriod, imageRes } = useWorkspace();
  const info = INDEX_INFO[ix];
  const obs = useFieldIndexObservations(field.id);
  const wx = useApi<FieldWeather>(`/fields/${field.id}/weather`, [field.id]);
  const [wxOpen, setWxOpen] = useState(false);
  const running = (() => { const c = currentCrop(field); return !!c?.sowing_date && Date.parse(c.sowing_date) <= Date.now() && (!c.harvest_date || Date.parse(c.harvest_date) >= Date.now()); })();
  const defPeriod = usePeriod(field, running ? "season" : "year");
  const sowing = currentCrop(field)?.sowing_date;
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
  // degree-days use the crop's own base temperature when its stage table is known (wheat 0 °C, maize 10 °C, cotton 15.6 °C)
  const crop = currentCrop(field);
  const stages = cropStagesFor(crop?.crop);
  const baseTemp = stages?.base ?? 10;
  const season = useApi<SeasonWx>(`/fields/${field.id}/weather/season?start=${period.start}&base_temp=${baseTemp}`, [field.id, period.start, baseTemp], { cache: true });
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId, (j) => { setJobId(null); void obs.all.reloadSilent(); if (j.status !== "succeeded") toast(j.error ?? "History update failed", true); }, 1000);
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
  // the newest day is "latest" whichever tile of that day is on the map
  const live = !cur || !newest || cur.scene_id === newest.scene_id || cur.date === newest.date;
  const prevNewest = useRef<string | null>(null);
  useEffect(() => {
    const was = prevNewest.current;
    prevNewest.current = newest?.scene_id ?? null;
    if (!was || !newest || was === newest.scene_id || newest.date <= (list.find((o) => o.scene_id === was)?.date ?? "")) return;
    if (activeObservation?.scene_id === was) setActiveObservation(newest);
    toast(currentLang() === "ar" ? `صورة جديدة · ${fmtDay(newest.date)}` : `New image · ${fmtDay(newest.date)}`);
  }, [newest?.scene_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // new acquisitions without reloading: ask for the field's newest images when it opens (the server searches at most once
  // an hour per field), read the observations again as that scan lands, then every 15 minutes and whenever the window
  // comes back into view
  useEffect(() => {
    let stop = false;
    const timers: number[] = [];
    const reread = () => { if (!stop) void obs.all.reloadSilent(); };
    void api<{ started: boolean }>(`/fields/${field.id}/check-new-images`, { method: "POST" }).then((r) => {
      if (r.started && !stop) for (const t of [30, 90, 180]) timers.push(window.setTimeout(reread, t * 1000));
    }).catch(() => undefined);
    const every = window.setInterval(reread, 15 * 60 * 1000);
    const back = () => { if (document.visibilityState === "visible") reread(); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      stop = true; timers.forEach((t) => window.clearTimeout(t)); window.clearInterval(every);
      window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back);
    };
  }, [field.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cloudyDays = useMemo(() => (obs.pick(ix).data ?? []).filter((o) => o.valid_fraction < CLEAR).map((o) => ({ date: o.date, clear: o.valid_fraction })), [obs, ix]);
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
  // 5 m (AI-enhanced) when chosen: the same date and index through the super-resolution model, 10 m until it is ready
  const [sr, setSr] = useState<SuperRes | null>(null);
  useEffect(() => {
    setSr(null);
    if (imageRes === 10 || !cur || !observationMapReady(cur)) return;
    let live = true;
    superResOf(field.id, cur.scene_id, cur.index, imageRes).then((r) => { if (live) setSr(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [imageRes, field.id, cur?.scene_id, cur?.index]); // eslint-disable-line react-hooks/exhaustive-deps
  const idxSrc = usePath(sr ? (contrast && sr.contrast_url ? sr.contrast_url : sr.image_url) : cur && observationMapReady(cur) ? observationImage(cur, contrast) : null);
  // the index of this date as live tiles (as the main map streams it): shown at once and whenever the stored picture is
  // not there (a date not analysed yet, a picture still loading or that failed to load)
  // no analysed date yet: the clearest recent scene, as the main map streams it
  const recent = useApi<{ id: string; date: string; cloud_cover: number | null }[]>(
    !cur ? `/fields/${field.id}/scenes?start=${ymd(new Date(Date.now() - 120 * 864e5))}&end=${ymd(new Date())}&max_cloud=40` : null, [field.id, !cur], { cache: true });
  const liveScene = cur ? { id: cur.scene_id, date: cur.date }
    : [...(recent.data ?? [])].sort((a, b) => (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100) || b.date.localeCompare(a.date))[0] ?? null;
  // the stored picture is drawn only with a valid footprint (four corners); a missing, broken or unplaceable picture
  // gives way to the live tiles
  const idxCorners = sr?.corners ?? cur?.corners ?? null;
  const placeable = Array.isArray(idxCorners) && idxCorners.length === 4 && idxCorners.every((c) => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite));
  const [idxFailed, setIdxFailed] = useState<string | null>(null);
  const showIdx = idxSrc && placeable && idxFailed !== idxSrc ? idxSrc : null;
  // an analysed date without its picture: the same farm tiles the main map fills the fields with (our own server, from
  // the stored result of that day); a date not analysed yet: live tiles of the scene
  const analysed = !!cur && !cur.id.startsWith("live:") && cur.mean != null;
  const farmT = useMemo(() => (analysed && !showIdx && cur
    ? farmTiles({ provider: "tiles", wms_url: null } as LiveConfig, [field], ix, contrast, undefined, cur.date) : null), [analysed, showIdx, cur, field, ix, contrast]);
  // live: the index of that scene read by our own server straight from the Sentinel-2 images, the same way as the
  // satellite image beside it (works with or without a Sentinel Hub instance)
  const liveIx = useMemo(() => (liveScene && !showIdx && !farmT
    ? (({ tiles, tileSize, bounds }) => ({ url: tiles[0], tileSize, bounds }))(liveTiles({ provider: "tiles", wms_url: null }, field, liveScene.id, liveScene.date, ix))
    : null), [liveScene?.id, liveScene?.date, showIdx, farmT, field, ix]); // eslint-disable-line react-hooks/exhaustive-deps

  const inPeriod = useMemo(() => list.filter((o) => o.date >= period.start && o.date <= period.end), [list, period]);
  // months of the period with no image read yet (cloudy images count as read): the start of the period before the
  // first image, any stretch over 25 days between two, and the end after the last
  const gap = useMemo(() => {
    const days = [...new Set(list.filter((o) => o.date >= period.start && o.date <= period.end).map((o) => o.date))].sort();
    const d = (s: string) => Date.parse(`${s}T00:00:00`), iso = (t: number) => new Date(t).toISOString().slice(0, 10), DAY = 864e5;
    const edges = [d(period.start) - DAY, ...days.map(d), d(period.end) + DAY];
    let best: { start: string; end: string; days: number } | null = null;
    for (let i = 1; i < edges.length; i++) {
      const n = (edges[i] - edges[i - 1]) / DAY - 1;
      if (n > 25 && (!best || n > best.days)) best = { start: iso(edges[i - 1] + DAY), end: iso(edges[i] - DAY), days: n };
    }
    return best;
  }, [list, period.start, period.end]);
  const [reading, setReading] = useState<{ start: string; end: string } | null>(null);
  const startHistory = async (auto: boolean, range?: { start: string; end: string }, which: FieldIndex[] = [ix]) => {
    const r = range ?? { start: period.start, end: period.end };
    // the stored count in the key: a new run only once the last one added something (no loop on images that fail)
    const key = `${field.id}:${which.join("+")}:${r.start}:${r.end}:${obs.all.data?.length ?? 0}`;
    if (auto && historyRequested.has(key)) return;
    historyRequested.add(key);
    try {
      // the server reads the missing images spread over the whole range (at most 80 per run; a second run fills the rest)
      const j = await api<Job>(`/fields/${field.id}/timeseries`, { body: { start: r.start, end: r.end, indices: which, max_cloud: 60, max_scenes: 80, images: false } }); // the chart needs numbers only: several times faster
      setReading(r);
      setJobId(j.id);
    } catch (e) { if (!auto) toast(errorMessage(e), true); }
  };
  // OneSoil fills the season curve by itself: one background job per field / index / missing stretch
  useEffect(() => {
    if (!obs.all.data || jobId || !can("analysis:run") || !has("timeseries")) return;
    if (inPeriod.length < 4) void startHistory(true);
    else if (gap) void startHistory(true, gap);
  }, [obs.all.data, ix, period.start, period.end, gap?.start, gap?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  // one point per day (two tiles / satellites on one date would draw a vertical jump): the clearer one
  const rows = useMemo<IxRow[]>(() => {
    const byDay = new Map<string, Observation>();
    for (const o of inPeriod) { const c = byDay.get(o.date); if (!c || o.valid_fraction > c.valid_fraction) byDay.set(o.date, o); }
    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((o) => ({
      t: Date.parse(`${o.date}T00:00:00`), date: o.date, mean: o.mean,
      band: [o.p10 ?? o.min ?? o.mean ?? 0, o.p90 ?? o.max ?? o.mean ?? 0] as [number, number], o,
    }));
  }, [inPeriod]);
  // any other index over the same period, one clear point per day: for "Compare indices" on the line chart
  const seriesOf = useCallback((k: FieldIndex): IxRow[] => {
    const byDay = new Map<string, Observation>();
    for (const o of obs.pick(k).data ?? []) {
      if (o.mean == null || o.valid_fraction < CLEAR || o.date < period.start || o.date > period.end) continue;
      const c = byDay.get(o.date); if (!c || o.valid_fraction > c.valid_fraction) byDay.set(o.date, o);
    }
    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((o) => ({
      t: Date.parse(`${o.date}T00:00:00`), date: o.date, mean: o.mean,
      band: [o.p10 ?? o.min ?? o.mean ?? 0, o.p90 ?? o.max ?? o.mean ?? 0] as [number, number], o,
    }));
  }, [obs, period.start, period.end]);
  // the same period one to three years earlier, each date moved forward by those years so it lines up with this season
  const seasons = useMemo(() => {
    const all = (obs.pick(ix).data ?? []).filter((o) => o.mean != null && o.valid_fraction >= CLEAR);
    const shift = (d: string, y: number) => `${Number(d.slice(0, 4)) - y}${d.slice(4)}`;
    const out: { year: number; rows: { t: number; date: string; mean: number }[] }[] = [];
    for (const y of [1, 2, 3]) {
      const a = shift(period.start, y), b = shift(period.end, y), byDay = new Map<string, Observation>();
      for (const o of all) { if (o.date < a || o.date > b) continue; const c = byDay.get(o.date); if (!c || o.valid_fraction > c.valid_fraction) byDay.set(o.date, o); }
      const rows = [...byDay.values()].sort((p, q) => p.date.localeCompare(q.date))
        .map((o) => ({ t: Date.parse(`${Number(o.date.slice(0, 4)) + y}${o.date.slice(4)}T00:00:00`), date: o.date, mean: o.mean as number }));
      if (rows.length >= 4) out.push({ year: Number(period.end.slice(0, 4)) - y, rows }); // fewer than 4 clear dates is not a season to compare with
    }
    return out;
  }, [obs, ix, period.start, period.end]);
  const wxDays: WxDay[] = season.data?.days ?? [];
  // the same days in the last five years (ERA5): average and range of accumulated rain and degree-days
  const wxEnd = wxDays.length ? wxDays[wxDays.length - 1].date : null;
  const normals = useApi<WxNormals>(wxEnd ? `/fields/${field.id}/weather/normals/cumulative?start=${period.start}&end=${wxEnd}&base_temp=${season.data?.base_temp ?? 10}` : null, [field.id, period.start, wxEnd], { cache: true });

  const exportCsv = () => {
    const csv = ["date,scene_id,index,mean,p10,p90,min,max,clear_fraction", ...inPeriod.map((o) => [o.date, o.scene_id, ix, o.mean, o.p10, o.p90, o.min, o.max, o.valid_fraction].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `${field.name}-${ix}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };


  const [recTab, setRecTab] = useLocalState<"crops" | "machines">("ags.fp.rec", "crops");
  return (
    <div className="fp">
      <StatusGauges field={field} ndvi={obs.pick("ndvi").data} wx={wx.data} zoneMaps={zoneMaps} onEditCrop={onEditCrop} onCreateRx={onCreateRx}
        onShowMap={onShowMap} onOpenWeather={() => setWxOpen(true)} onOpenIrrigation={onOpenIrrigation} />
      {/* Crop history | Machines: one slim strip, two small tabs (design A, Dec 2026) */}
      <div className="fp-rows fp-rec" data-tab={recTab}>
        <div className="fp-rec-tabs" role="tablist" aria-label="Field records">
          <button type="button" role="tab" aria-selected={recTab === "crops"} onClick={() => setRecTab("crops")}>Crop history</button>
          <button type="button" role="tab" aria-selected={recTab === "machines"} onClick={() => setRecTab("machines")}>Machines</button>
        </div>
        {recTab === "crops" ? <CropTimeline field={field} onOpen={onEditCrop} /> : <FieldMachines fieldId={field.id} />}
      </div>
      <FieldSensors fieldId={field.id} />

      <div className="fp-sat-head">
        <h3>Satellite data</h3>
        <DataDatePicker dates={list.map((o) => o.date)} cloudy={cloudyDays} value={cur?.date ?? null} latest={list[list.length - 1]?.date ?? null} live={live}
          onPick={(d) => void pickDay(d)} onLatest={() => { setIndexLayerVisible(true); setActiveObservation(newest); }}
          onPrev={() => go(-1)} onNext={() => go(1)} canPrev={at > 0} canNext={at >= 0 && at < list.length - 1} />
      </div>
      <div className="fd-preview-row fp-previews">
        <FieldScenePreview field={field} neighbours={neighbours} label={`${info.label}${liveScene ? `, ${date(liveScene.date)}` : ""}`}
          topLeft={<span className="fp-prev-tools"><IndexPicker variant="dark" up={false} fieldId={field.id} sceneId={cur?.scene_id} /><ResolutionToggle /></span>} overlayUrl={showIdx} corners={placeable ? idxCorners : null} onOverlayError={() => setIdxFailed(idxSrc)}
          tiles={showIdx ? null : farmT ? farmT.tiles : liveIx ? [liveIx.url] : null}
          tileSize={farmT ? farmT.tileSize : liveIx?.tileSize} tileBounds={farmT ? farmT.bounds : liveIx?.bounds}
          ramp={indexRampCss(ix, contrast)} rampLabels={contrast ? ["Min", "Max"] : info.range} showLegend overlayOpacity={1}
          placeholder={cur && !showIdx && !liveIx && !farmT ? <span className="spinner" /> : undefined} onExpand={onShowMap} />
        <TruecolorPreview field={field} obs={cur} neighbours={neighbours} />
      </div>

      <div className="fp-period">
        <DateRangePicker value={[period.start, period.end]} presets={presets} onChange={(range, label) => setPeriod({ range, label })} />
      </div>

      <div className="fc-stack">
        <IndexTrendCard ix={ix} rows={rows} cur={cur} period={period} onPick={(o) => { setActiveObservation(o); setIndexLayerVisible(true); }}
          filling={jobId && reading ? `Reading ${date(reading.start)} – ${date(reading.end)} · ${Math.round((job?.progress ?? 0) * 100)} %`
            : gap && !jobId && can("analysis:run") && has("timeseries") ? { label: `No images read ${date(gap.start)} – ${date(gap.end)}`, run: () => void startHistory(false, gap) } : null}
          seriesOf={seriesOf} onFill={(ks) => { if (!jobId && can("analysis:run") && has("timeseries")) void startHistory(true, undefined, ks); }} seasons={seasons} areaHa={field.area_ha ?? null} loading={!obs.all.data}
          onRange={(m) => { const e = new Date(); const s = new Date(e); s.setMonth(s.getMonth() - m); setPeriod({ range: [ymd(s), ymd(e)] }); }}
          empty={jobId ? `Reading Sentinel-2 history… ${Math.round((job?.progress ?? 0) * 100)}%` : `Not enough clear ${info.label} observations in this period yet.`}
          actions={<>
            {can("analysis:run") && (
              <button type="button" className="wx-icon-btn" title="Update history from Sentinel-2" aria-label="Update history" onClick={() => void startHistory(false)} disabled={!!jobId}>
                <RefreshCw size={15} className={jobId ? "ixd-spin-inline" : undefined} />
              </button>
            )}
            <button type="button" className="wx-icon-btn" title="Export CSV" aria-label="Export CSV" onClick={exportCsv} disabled={!inPeriod.length}><Download size={15} /></button>
          </>} />
        <div className="fc-pair">
          <RainCard days={wxDays} period={period} loading={season.loading} error={season.error?.message ?? null} normals={normals.data ?? null} />
          <HeatCard days={wxDays} baseTemp={season.data?.base_temp ?? baseTemp} loading={season.loading} normals={normals.data ?? null}
            stages={stages} fromSowing={!!crop?.sowing_date && crop.sowing_date === period.start} />
        </div>
      </div>

      {/* on the page body, over everything: the whole app (top bar included) dims behind the card */}
      {wxOpen && createPortal(
        <div className="fd-weather-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setWxOpen(false); }}>
          <WeatherMapPanel fieldName={field.name} data={wx.data} loading={wx.loading} error={wx.error?.message ?? null} onClose={() => setWxOpen(false)} />
        </div>,
        document.body,
      )}
    </div>
  );
}
