import { ArrowRightLeft, Beaker, Download, LineChart as LineIcon, Layers3, Play, Satellite, Settings2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, ChartLegend, ChartTip, cursorLine, grid, line } from "@/design-system/charts";
import { Alert, InfoTip, Switch } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { api, type Corners, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import "./spectral.css";

type Band = { code: string; key: string; name: string; nm: number; res: number };
type Comp = { id: string; name: string; bands: string[]; about: string };
type Preset = { id: string; name: string; expr: string; range: number[]; ramp: string; about: string };
type Catalogue = { bands: Band[]; composites: Comp[]; indices: Preset[]; ramps: Record<string, string[]>; functions: string[]; note: string };
type Scene = { id: string; date: string; cloud_cover: number | null };
type Stats = { mean: number | null; median: number | null; p10: number | null; p90: number | null; min: number | null; max: number | null; valid_fraction: number };
type Result = {
  kind: "composite" | "index" | "compare"; png: string; corners: Corners; stats: Stats | null; histogram: number[] | null;
  range: [number, number] | null; ramp: string[] | null;
  change?: { mean_a: number | null; mean_b: number | null; mean_change: number | null; rose_pct: number; fell_pct: number; steady_pct: number | null; threshold: number };
  meta: { scene_id: string; date: string; cloud_cover: number | null; tile: string | null; provider: string; bands: { code: string; name: string; nm: number; res: number }[];
    grid_m: number; crs: string; shape: [number, number]; pixels: number; clear_fraction: number; timings_ms: Record<string, number>; cached: boolean; formula?: string;
    scene_b?: { scene_id: string; date: string; cloud_cover: number | null } };
};
type Mode = "composite" | "index" | "compare" | "series";
type SeriesPoint = { scene_id: string; date: string; cloud_cover: number | null; mean: number; median: number | null; p10: number | null; p90: number | null; valid_fraction: number };
type SeriesResult = { formula: string; points: SeriesPoint[]; skipped: { scene_id: string; date: string; reason: string }[]; scenes: number;
  trend: { per_30_days: number; first: number; last: number } | null; elapsed_ms: number };
type JobT = { id: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled"; progress: number; result: SeriesResult | null; error: string | null };

const fx = (v: number | null | undefined, d = 3) => (v == null ? "—" : v.toFixed(d));
const sinceYear = () => { const d = new Date(); d.setDate(d.getDate() - 365); return d.toLocaleDateString("en-CA"); };

/** Spectral lab: every Sentinel-2 band, colour composites, any index formula and change between two dates. */
export function SpectralLab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const cat = useApi<Catalogue>("/spectral/catalogue");
  const scenes = useApi<Scene[]>(`/fields/${field.id}/scenes?start=${sinceYear()}&max_cloud=40`, [field.id]);
  const [mode, setMode] = useState<Mode>("composite");
  const [sceneId, setSceneId] = useState("");
  const [sceneB, setSceneB] = useState("");
  const [rgb, setRgb] = useState<string[]>(["B08", "B04", "B03"]);
  const [stretch, setStretch] = useState<"auto" | "fixed">("auto");
  const [maskClouds, setMaskClouds] = useState(false);
  const [preset, setPreset] = useState<string>("ndvi");
  const [expr, setExpr] = useState("(B08 - B04) / (B08 + B04)");
  const [ramp, setRamp] = useState("ndvi");
  const [resolution, setResolution] = useState<"10" | "native">("10");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [from, setFrom] = useState(sinceYear());
  const [to, setTo] = useState(new Date().toLocaleDateString("en-CA"));
  const [maxCloud, setMaxCloud] = useState(40);
  const [job, setJob] = useState<JobT | null>(null);
  const poll = useRef<number | null>(null);
  useEffect(() => () => { if (poll.current) window.clearTimeout(poll.current); }, []);

  // newest first: the lab opens on the latest clear image (the catalogue's order is not guaranteed)
  const list = useMemo(() => [...(scenes.data ?? [])].sort((a, b) => b.date.localeCompare(a.date) || (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100)), [scenes.data]);
  useEffect(() => {
    if (!list.length) return;
    if (!sceneId) setSceneId(list[0].id);
    if (!sceneB) setSceneB(list[Math.min(list.length - 1, 3)].id);
  }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!busy) return;
    const t0 = performance.now();
    const id = window.setInterval(() => setElapsed((performance.now() - t0) / 1000), 100);
    return () => window.clearInterval(id);
  }, [busy]);

  const usedBands = useMemo(() => {
    if (mode === "composite") return rgb;
    return [...new Set((expr.toUpperCase().match(/B(0?[1-9]|1[0-2]|8A)\b/g) ?? []).map((b) => (b === "B8A" ? b : `B${b.slice(1).padStart(2, "0")}`)))];
  }, [mode, rgb, expr]);

  async function run(over?: Partial<{ preset: string | null; expr: string; rgb: string[]; scene: string; mode: Mode }>) {
    const sid = over?.scene ?? sceneId;
    const m = over?.mode ?? mode;
    if (!sid) return;
    const p = over && "preset" in over ? over.preset : preset;
    const body = m === "composite"
      ? { scene_id: sid, mode: m, bands: over?.rgb ?? rgb, stretch, mask_clouds: maskClouds, resolution }
      : { scene_id: sid, mode: m, scene_b: m === "compare" ? sceneB : undefined, resolution,
        ...(p ? { preset: p } : { expression: over?.expr ?? expr, ramp }) };
    setBusy(true); setErr(null); setElapsed(0);
    try { setRes(await api<Result>(`/fields/${field.id}/spectral`, { method: "POST", body })); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function runSeries() {
    const body = { start: from, end: to, max_cloud: maxCloud, resolution, ...(preset ? { preset } : { expression: expr }) };
    setErr(null); setJob(null);
    try {
      let j = await api<JobT>(`/fields/${field.id}/spectral/series`, { method: "POST", body });
      setJob(j);
      const tick = async () => {
        try {
          j = await api<JobT>(`/jobs/${j.id}`);
          setJob(j);
          if (j.status === "queued" || j.status === "running") poll.current = window.setTimeout(tick, 900);
          else if (j.status !== "succeeded") setErr(j.error ?? "The time series stopped");
        } catch (e) { setErr(errorMessage(e)); }
      };
      poll.current = window.setTimeout(tick, 600);
    } catch (e) { setErr(errorMessage(e)); }
  }
  const cancelSeries = async () => { if (job) { try { setJob(await api<JobT>(`/jobs/${job.id}/cancel`, { method: "POST" })); } catch { /* already finished */ } } };
  const openPoint = (sid: string) => { setSceneId(sid); setMode("index"); void run({ scene: sid, mode: "index" }); };

  async function downloadTiff() {
    if (!res) return;
    const body = res.kind === "composite"
      ? { scene_id: res.meta.scene_id, bands: res.meta.bands.map((b) => b.code), resolution }
      : { scene_id: res.meta.scene_id, resolution, ...(preset ? { preset } : { expression: expr }) };
    try {
      const blob = await api<Blob>(`/fields/${field.id}/spectral/geotiff`, { method: "POST", body });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${field.name.replace(/[^\w-]+/g, "-")}_${res.meta.date}_${res.kind === "composite" ? res.meta.bands.map((b) => b.code).join("-") : preset || "index"}.tif`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { setErr(errorMessage(e)); }
  }

  const pickPreset = (p: Preset) => { setPreset(p.id); setExpr(p.expr); setRamp(p.ramp); if (mode === "index") void run({ preset: p.id }); };
  const pickComposite = (c: Comp) => { setRgb(c.bands); void run({ rgb: c.bands }); };
  const insert = (code: string) => { setExpr((e) => `${e}${e && !/[\s(]$/.test(e) ? " " : ""}${code}`); setPreset(""); };

  if (cat.error || scenes.error) return <Alert tone="error">{(cat.error ?? scenes.error)!.message}</Alert>;
  const bands = cat.data?.bands ?? [];
  const sceneLabel = (s: Scene) => `${date(s.date)} · ${s.cloud_cover != null ? `${Math.round(s.cloud_cover)}% cloud` : ""}`;

  const modeTabs: { id: Mode; label: string; Icon: typeof Layers3 }[] = [
    { id: "composite", label: "Composite", Icon: Layers3 }, { id: "index", label: "Index", Icon: Beaker },
    { id: "compare", label: "Compare dates", Icon: ArrowRightLeft }, { id: "series", label: "Time series", Icon: LineIcon }];

  return (
    <div className="sl">
      <div className="sl-head">
        <span className="sl-intro-ico"><Satellite size={16} aria-hidden /></span>
        <b>Spectral lab</b>
        <span className="sl-head-sub">Sentinel-2 L2A · 12 bands</span>
        <InfoTip label="About the spectral lab">All 12 Sentinel-2 L2A bands, read straight from the satellite archive for this field only. Clouds and shadows are masked from the scene classification.</InfoTip>
      </div>

      <div className="sl-grid">
      <aside className="sl-controls" aria-label="Spectral lab controls">
        <div className="sl-daterow">
          <label className="sl-field"><span>Date</span>
            <select className="select" value={sceneId} onChange={(e) => setSceneId(e.target.value)} disabled={!list.length}>
              {!list.length && <option>{scenes.loading ? "Searching the archive…" : "No clear scenes in the last year"}</option>}
              {list.map((s) => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
            </select>
          </label>
          <SettingsMenu resolution={resolution} setResolution={setResolution} composite={mode === "composite"}
            stretch={stretch} setStretch={setStretch} maskClouds={maskClouds} setMaskClouds={setMaskClouds} />
        </div>

        <div className="sl-modes" role="tablist" aria-label="What to make">
          {modeTabs.map(({ id, label, Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} className={mode === id ? "on" : ""}
              onClick={() => { setMode(id); setRes(null); setErr(null); }}><Icon size={15} aria-hidden />{label}</button>
          ))}
        </div>

        {mode === "composite" && (
          <div className="sl-stack">
            {(["Red", "Green", "Blue"] as const).map((ch, i) => (
              <label key={ch} className={`sl-field sl-ch sl-ch--${ch.toLowerCase()}`}><span>{ch}</span>
                <select className="select" value={rgb[i]} onChange={(e) => setRgb(rgb.map((b, j) => (j === i ? e.target.value : b)))}>
                  {bands.map((b) => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}

        {mode !== "composite" && (
          <div className="sl-stack">
            <label className="sl-field sl-formula"><span>Formula</span>
              <input className="input" dir="ltr" spellCheck={false} value={expr} onChange={(e) => { setExpr(e.target.value); setPreset(""); }}
                onKeyDown={(e) => { if (e.key === "Enter") void run({ preset: null }); }} placeholder="(B08 - B04) / (B08 + B04)" aria-describedby="sl-help" />
            </label>
            <div className="sl-bandkeys" dir="ltr" aria-label="Insert a band">
              {bands.map((b) => (
                <button key={b.code} type="button" className={usedBands.includes(b.code) ? "on" : ""} onClick={() => insert(b.code)} title={`${b.name} · ${b.nm} nm · ${b.res} m`}>
                  {b.code}<small>{b.nm}</small>
                </button>
              ))}
            </div>
            <p className="sl-help" id="sl-help">Bands as reflectance (0–1), numbers, + − × ÷ ^ and {cat.data?.functions.join(", ")}.</p>
            {mode === "compare" && (
              <label className="sl-field"><span>Compare with</span>
                <select className="select" value={sceneB} onChange={(e) => setSceneB(e.target.value)}>
                  {list.filter((s) => s.id !== sceneId).map((s) => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
                </select>
              </label>
            )}
            {mode === "series" && (
              <div className="sl-pair">
                <label className="sl-field"><span>From</span><DateInput value={from} max={to} onChange={setFrom} clearable={false} aria-label="From" /></label>
                <label className="sl-field"><span>To</span><DateInput value={to} min={from} onChange={setTo} clearable={false} aria-label="To" /></label>
                <label className="sl-field"><span>Max cloud (scene)</span>
                  <select className="select" value={maxCloud} onChange={(e) => setMaxCloud(+e.target.value)}>
                    {[10, 20, 40, 60, 80].map((c) => <option key={c} value={c}>{c}%</option>)}
                  </select>
                </label>
              </div>
            )}
            {mode === "index" && (
              <label className="sl-field"><span>Colours</span>
                <select className="select" value={ramp} onChange={(e) => { setRamp(e.target.value); setPreset(""); }}>
                  {Object.keys(cat.data?.ramps ?? {}).map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        {mode === "series" ? (
          <div className="sl-run">
            <button type="button" className="btn btn-primary" disabled={!can("analysis:run") || job?.status === "queued" || job?.status === "running"} onClick={runSeries}>
              <LineIcon size={15} aria-hidden /> Build time series
            </button>
            {(job?.status === "queued" || job?.status === "running") ? (
              <div className="sl-runline">
                <div className="sl-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}><i style={{ width: `${Math.max(4, job.progress * 100)}%` }} /></div>
                <span className="sl-status num">{Math.round(job.progress * 100)}%</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={cancelSeries}><X size={14} aria-hidden /> Cancel</button>
              </div>
            ) : <span className="sl-status">Every clear scene in the range · 1 time-series credit</span>}
          </div>
        ) : (
        <div className="sl-run">
          <button type="button" className="btn btn-primary" disabled={busy || !sceneId || !can("analysis:run") || (mode === "compare" && !sceneB)} onClick={() => run()}>
            {busy ? <span className="spinner" aria-hidden /> : mode === "compare" ? <ArrowRightLeft size={15} aria-hidden /> : <Play size={15} aria-hidden />}
            {mode === "compare" ? "Compare" : "Compute"}
          </button>
          <span className="sl-status" aria-live="polite">
            {busy ? `Reading ${usedBands.length} band${usedBands.length === 1 ? "" : "s"} · ${elapsed.toFixed(1)} s` : "1 credit per new result; results you already made are free"}
          </span>
        </div>
        )}
      </aside>

      <section className="sl-main">
        {mode === "composite" ? (
          <div className="sl-chips" role="list">
            {(cat.data?.composites ?? []).map((c) => (
              <button key={c.id} type="button" role="listitem" className={`sl-chip${rgb.join() === c.bands.join() ? " on" : ""}`} title={c.about} onClick={() => pickComposite(c)}>
                <Layers3 size={13} aria-hidden />{c.name}<small>{c.bands.join(" ")}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="sl-chips" role="list">
            {(cat.data?.indices ?? []).map((p) => (
              <button key={p.id} type="button" role="listitem" className={`sl-chip${preset === p.id ? " on" : ""}`} title={`${p.about} ${p.expr}`} onClick={() => pickPreset(p)}>
                <Beaker size={13} aria-hidden />{p.name}
              </button>
            ))}
          </div>
        )}

      {err && <Alert tone="error">{err}</Alert>}

      {mode === "series" && job?.status === "succeeded" && job.result && <SeriesView r={job.result} onOpen={openPoint} />}

      {res && mode !== "series" && (
        <div className="sl-result">
          <div className="sl-map">
            <FieldScenePreview field={field} label={res.kind === "compare" ? `Change ${date(res.meta.date)} → ${date(res.meta.scene_b?.date)}` : `${res.meta.formula ?? res.meta.bands.map((b) => b.code).join(" · ")} · ${date(res.meta.date)}`}
              overlayUrl={res.png} corners={res.corners} overlayOpacity={1} />
            {res.ramp && res.range && (
              <div className="sl-legend" dir="ltr">
                <span className="num">{res.range[0].toFixed(2)}</span><i style={{ background: `linear-gradient(90deg, ${res.ramp.join(",")})` }} /><span className="num">{res.range[1].toFixed(2)}</span>
              </div>
            )}
          </div>
          <div className="sl-side">
            {res.change && (
              <div className="sl-change">
                <div><b className="num up">{res.change.rose_pct}%</b><span>rose by more than {res.change.threshold}</span></div>
                <div><b className="num dn">{res.change.fell_pct}%</b><span>fell by more than {res.change.threshold}</span></div>
                <div><b className="num">{res.change.steady_pct ?? "—"}%</b><span>about the same</span></div>
                <p className="num">{fx(res.change.mean_a)} → {fx(res.change.mean_b)} (mean {res.change.mean_change != null && res.change.mean_change >= 0 ? "+" : ""}{fx(res.change.mean_change)})</p>
              </div>
            )}
            {res.stats && (
              <dl className="sl-stats">
                {([["Mean", res.stats.mean], ["Median", res.stats.median], ["P10", res.stats.p10], ["P90", res.stats.p90], ["Min", res.stats.min], ["Max", res.stats.max]] as const).map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd className="num">{fx(v)}</dd></div>
                ))}
              </dl>
            )}
            {res.histogram && <Histogram bins={res.histogram} ramp={res.ramp} />}
            <dl className="sl-meta">
              <div><dt>Source</dt><dd>{res.meta.provider}</dd></div>
              <div><dt>Scene</dt><dd className="mono" title={res.meta.scene_id}>{res.meta.scene_id}</dd></div>
              <div><dt>Cloud (scene)</dt><dd className="num">{res.meta.cloud_cover != null ? `${Math.round(res.meta.cloud_cover)}%` : "—"}</dd></div>
              <div><dt>Clear in field</dt><dd className="num">{Math.round(res.meta.clear_fraction * 100)}%</dd></div>
              <div><dt>Grid · CRS</dt><dd className="num">{res.meta.grid_m} m · {res.meta.crs}</dd></div>
              <div><dt>Pixels</dt><dd className="num">{res.meta.pixels.toLocaleString()} ({res.meta.shape[1]}×{res.meta.shape[0]})</dd></div>
              <div><dt>Bands</dt><dd className="sl-meta-bands">{res.meta.bands.map((b) => <span key={b.code} title={b.name}>{b.code} <small>{b.nm} nm · {b.res} m</small></span>)}</dd></div>
              <div><dt>Time</dt><dd className="num">{res.meta.cached ? "from cache" : Object.entries(res.meta.timings_ms).map(([k, v]) => `${k} ${v} ms`).join(" · ")}</dd></div>
            </dl>
            {res.kind !== "compare" && (
              <button type="button" className="btn btn-secondary btn-sm sl-tiff" onClick={downloadTiff} title="Float32 values in the scene's own CRS and grid">
                <Download size={14} aria-hidden /> GeoTIFF ({res.kind === "composite" ? "reflectance" : "values"})
              </button>
            )}
          </div>
        </div>
      )}
      {!res && !busy && !err && mode !== "series" && <p className="sl-empty">Pick a date and a composite or index, then Compute. The result appears here on the field with its statistics and the scene's details.</p>}
      {mode === "series" && !job && !err && <p className="sl-empty">Choose an index and a date range, then Build time series. Click a point of the chart to open that date's map.</p>}
      </section>
      </div>
    </div>
  );
}

/** Pixel size, stretch and clouds: set once, so they live behind the ⚙ button instead of on the page. */
function SettingsMenu({ resolution, setResolution, composite, stretch, setStretch, maskClouds, setMaskClouds }: {
  resolution: "10" | "native"; setResolution: (v: "10" | "native") => void; composite: boolean;
  stretch: "auto" | "fixed"; setStretch: (v: "auto" | "fixed") => void; maskClouds: boolean; setMaskClouds: (v: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", off);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", off); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return (
    <div className="sl-set" ref={box}>
      <button type="button" className={`sl-set-btn${open ? " on" : ""}`} aria-label="Settings" title="Settings" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Settings2 size={16} aria-hidden /></button>
      {open && (
        <div className="sl-set-pop" role="dialog" aria-label="Spectral lab settings">
          <b>Settings</b>
          <label className="sl-field"><span>Pixel size</span>
            <select className="select" value={resolution} onChange={(e) => setResolution(e.target.value as "10" | "native")}>
              <option value="10">10 m (all bands on one grid)</option><option value="native">Native (coarsest band used)</option>
            </select>
          </label>
          {composite && (
            <>
              <label className="sl-field"><span>Stretch</span>
                <select className="select" value={stretch} onChange={(e) => setStretch(e.target.value as "auto" | "fixed")}>
                  <option value="auto">Auto (2–98 %)</option><option value="fixed">Fixed reflectance</option>
                </select>
              </label>
              <Switch checked={maskClouds} onChange={setMaskClouds} label="Hide clouds" />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SeriesView({ r, onOpen }: { r: SeriesResult; onOpen: (sceneId: string) => void }) {
  const data = r.points.map((p) => ({ ...p, band: p.p10 != null && p.p90 != null ? [p.p10, p.p90] : null }));
  if (!data.length) return <Alert tone="info">No scene had enough clear pixels over the field in this range. Try a wider range or a higher cloud limit.</Alert>;
  return (
    <div className="sl-series card">
      <div className="sl-series-head">
        <div><b dir="ltr">{r.formula}</b><span>{r.points.length} clear scenes of {r.scenes} · {(r.elapsed_ms / 1000).toFixed(1)} s</span></div>
        {r.trend && <span className={`sl-trend ${r.trend.per_30_days > 0.005 ? "up" : r.trend.per_30_days < -0.005 ? "dn" : ""}`}>
          {r.trend.per_30_days >= 0 ? "+" : ""}{r.trend.per_30_days.toFixed(3)} / 30 days</span>}
      </div>
      <div dir="ltr" style={{ height: 260 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}
            onClick={(e: { activePayload?: { payload: SeriesPoint }[] }) => { const p = e?.activePayload?.[0]?.payload; if (p) onOpen(p.scene_id); }}>
            <CartesianGrid {...grid} />
            <XAxis dataKey="date" tickFormatter={(d) => date(String(d))} {...axis} minTickGap={28} />
            <YAxis {...axis} width={48} domain={["auto", "auto"]} tickFormatter={(v: number) => v.toFixed(2)} />
            <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(d) => date(String(d))} fmt={(v) => (Array.isArray(v) ? `${(+v[0]).toFixed(3)} – ${(+v[1]).toFixed(3)}` : (+v).toFixed(3))} />} />
            <Area dataKey="band" name="P10–P90" fill="var(--viz-1)" fillOpacity={0.14} stroke="none" isAnimationActive={false} />
            <Line dataKey="mean" name="Mean" stroke="var(--viz-1)" {...line} dot={{ r: 3, fill: "var(--viz-1)", stroke: "var(--surface)", strokeWidth: 1.5 }} style={{ cursor: "pointer" }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ChartLegend items={[{ label: "Mean over clear pixels", color: "var(--viz-1)" }, { label: "P10–P90 spread", color: "color-mix(in srgb, var(--viz-1) 30%, transparent)" }]} />
      <p className="sl-help">Click a point to open that date's map. Clouds, shadows and snow are masked per pixel; scenes with under 30% of the field clear are left out.</p>
      {r.skipped.length > 0 && (
        <details className="sl-skipped"><summary>{r.skipped.length} scene{r.skipped.length === 1 ? "" : "s"} left out</summary>
          <ul>{r.skipped.map((s) => <li key={s.scene_id}><span className="num">{date(s.date)}</span> · {s.reason}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function Histogram({ bins, ramp }: { bins: number[]; ramp: string[] | null }) {
  const max = Math.max(...bins, 1);
  return (
    <div className="sl-hist" aria-label="Distribution of values" role="img" dir="ltr">
      {bins.map((n, i) => {
        const c = ramp ? ramp[Math.min(ramp.length - 1, Math.floor((i / bins.length) * ramp.length))] : "var(--viz-1)";
        return <i key={i} style={{ height: `${Math.max(2, (n / max) * 100)}%`, background: c }} title={`${n} px`} />;
      })}
    </div>
  );
}
