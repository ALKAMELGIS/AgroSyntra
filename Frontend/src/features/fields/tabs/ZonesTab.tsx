import { AlertTriangle, Check, Combine, GitCompare, Layers, LocateFixed, Pencil, Play, Plus, Scissors, Square, Tags, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Empty, Field, Input, Progress, Select, Spinner, useToast } from "@/design-system/components";
import { zoneColor } from "@/gis/mapStyle";
import { api, download, imageUrl, releaseImageUrl, type FieldT, type Job, type Scene, type SceneCandidate, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, daysAgo, ha, iso, num, titleCase } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { ConfirmDialog } from "../FieldModals";
import { bboxOf, useWorkspace } from "../workspace";
import { SceneThumb as FieldSceneThumb } from "./FieldPages";

const ZONE_NAMES: Record<number, string[]> = {
  2: ["Low", "High"], 3: ["Low", "Medium", "High"], 4: ["Very low", "Low", "High", "Very high"],
  5: ["Very low", "Low", "Medium", "High", "Very high"],
  6: ["Very low", "Low", "Below average", "Above average", "High", "Very high"],
  7: ["Very low", "Low", "Below average", "Average", "Above average", "High", "Very high"],
};
export const zoneName = (cls: number, n: number) => ZONE_NAMES[n]?.[cls - 1] ?? `Zone ${cls}`;

const METHODS = [
  { value: "quantile", label: "Quantiles (equal area)" },
  { value: "jenks", label: "Natural breaks (Jenks)" },
  { value: "kmeans", label: "K-means clustering" },
  { value: "equal_interval", label: "Equal interval" },
  { value: "custom", label: "Custom thresholds" },
];
const INDICES = [
  { value: "ndvi", label: "NDVI" }, { value: "ndre", label: "NDRE" }, { value: "evi", label: "EVI" }, { value: "msavi", label: "MSAVI" },
  { value: "savi", label: "SAVI" }, { value: "gndvi", label: "GNDVI" }, { value: "reci", label: "RECI" }, { value: "cigreen", label: "CIgreen" },
  { value: "cire", label: "CIRE" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SKIP_REASON: Record<string, string> = {
  cloudy_over_field: "Cloudy over the field", not_vegetated: "Crop not established (NDVI < 0.3)", season_full: "Season already has enough scenes",
  unreadable: "Imagery unavailable", grid_mismatch: "Different satellite tile grid",
};
const SOURCE_LABEL: Record<string, string> = { productivity: "Multi-season productivity", vegetation: "Vegetation (one date)", custom: "Imported layer", sampling: "Soil sampling zones", manual: "Manual" };

type Source = "productivity" | "vegetation" | "import";
type Cfg = {
  name: string; n_zones: number; method: string; index: string; years: number; per_year: number; max_cloud: number;
  min_obs_fraction: number; weighting: "season" | "scene"; months: [number, number] | null; use_crop_seasons: boolean;
  custom_breaks: string[]; class_names: string[];
};
const defaultCfg = (n = 3): Cfg => ({
  name: "Productivity zones", n_zones: n, method: "quantile", index: "ndvi", years: 4, per_year: 2, max_cloud: 20, min_obs_fraction: 0.5,
  weighting: "season", months: null, use_crop_seasons: true, custom_breaks: n === 3 ? ["0.95", "1.05"] : Array.from({ length: n - 1 }, (_, i) => (0.85 + (0.3 * (i + 1)) / n).toFixed(2)),
  class_names: ZONE_NAMES[n] ?? [],
});

function StepHead({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return <div className="zt-step"><span className="zt-step-n">{n}</span><div><b>{title}</b>{hint && <div className="subtle">{hint}</div>}</div></div>;
}

/** One date of the analysis: the field itself on that date (NDVI over the field on the basemap, the same picture as the
 *  Field report cards) — not the whole 110 km satellite tile. */
function SceneThumb({ field, s, on, onToggle, editable }: { field: FieldT; s: SceneCandidate; on: boolean; onToggle?: () => void; editable: boolean }) {
  return (
    <button type="button" className={`zt-scene ${on ? "is-on" : "is-off"}`} disabled={!editable} onClick={onToggle} title={s.reason ? SKIP_REASON[s.reason] ?? s.reason : undefined}>
      <FieldSceneThumb field={field} sceneId={s.id} sceneDate={s.date} index="ndvi" mean={s.mean_ndvi ?? null} />
      <span className="zt-scene-meta"><b className="num">{date(s.date)}</b><span className="num">{s.cloud_cover != null ? `${Math.round(s.cloud_cover)}% cloud` : ""}{s.mean_ndvi != null ? ` · NDVI ${num(s.mean_ndvi)}` : ""}</span></span>
      <span className="zt-scene-check">{on ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={3} />}</span>
    </button>
  );
}

// ======================================================================= builder
function Builder({ field, onQueued, onImported, onCancel, initial }: {
  field: FieldT; onQueued: (jobId: string) => void; onImported: (zm: ZoneMapT) => void; onCancel?: () => void; initial?: Partial<Cfg> & { scene_ids?: string[] };
}) {
  const toast = useToast();
  const [source, setSource] = useState<Source>("productivity");
  const [cfg, setCfg] = useState<Cfg>({ ...defaultCfg(initial?.n_zones ?? 3), ...initial });
  const [picked, setPicked] = useState<string[] | null>(initial?.scene_ids ?? null);
  const [loadCands, setLoadCands] = useState(false);
  const [vegScene, setVegScene] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [attr, setAttr] = useState("");
  const [busy, setBusy] = useState(false);
  const qs = `years=${cfg.years}&max_cloud=${Math.max(cfg.max_cloud, 30)}&use_crop_seasons=${cfg.use_crop_seasons}${cfg.months ? `&month_start=${cfg.months[0]}&month_end=${cfg.months[1]}` : ""}`;
  const cands = useApi<{ windows: { start: string; end: string }[]; scenes: SceneCandidate[] }>(loadCands && source === "productivity" ? `/fields/${field.id}/zone-candidates?${qs}` : null, [qs, loadCands]);
  const recent = useApi<Scene[]>(source === "vegetation" ? `/fields/${field.id}/scenes?start=${daysAgo(150)}&end=${iso(new Date())}&max_cloud=30` : null, [source]);

  const setN = (n: number) => setCfg({ ...cfg, n_zones: n, class_names: ZONE_NAMES[n] ?? Array.from({ length: n }, (_, i) => `Zone ${i + 1}`),
    custom_breaks: Array.from({ length: n - 1 }, (_, i) => (0.85 + (0.3 * (i + 1)) / n).toFixed(2)) });
  const breaks = cfg.custom_breaks.map(Number);
  const breaksOk = cfg.method !== "custom" || (breaks.length === cfg.n_zones - 1 && breaks.every((b) => Number.isFinite(b)) && breaks.every((b, i) => i === 0 || b > breaks[i - 1]));
  const namesOk = cfg.class_names.length === cfg.n_zones && cfg.class_names.every((n) => n.trim());
  const pickedOk = picked === null || picked.length >= 2;
  const errors = [
    !breaksOk && "Custom thresholds must be numbers in increasing order (1.00 = field average).",
    !namesOk && "Every zone needs a name.",
    source === "productivity" && !pickedOk && "Keep at least two scenes.",
    source === "vegetation" && !vegScene && "Choose a clear scene.",
    source === "import" && !file && "Choose a GeoJSON or zipped Shapefile.",
  ].filter(Boolean) as string[];

  const toggleScene = (id: string) => {
    const all = (cands.data?.scenes ?? []).map((s) => s.id);
    const cur = picked ?? all;
    setPicked(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };

  const build = async () => {
    setBusy(true);
    try {
      const common = { n_zones: cfg.n_zones, method: cfg.method, class_names: cfg.class_names.map((n) => n.trim()),
        custom_breaks: cfg.method === "custom" ? breaks : null };
      if (source === "productivity") {
        const j = await api<Job>(`/fields/${field.id}/zone-maps`, { body: {
          ...common, name: cfg.name.trim() || "Productivity zones", index: cfg.index, years: cfg.years, per_year: cfg.per_year, max_cloud: cfg.max_cloud,
          min_obs_fraction: cfg.min_obs_fraction, weighting: cfg.weighting, months: cfg.months, use_crop_seasons: cfg.use_crop_seasons,
          scene_ids: picked && picked.length ? picked : null,
        } });
        onQueued(j.id);
      } else if (source === "vegetation") {
        const j = await api<Job>(`/fields/${field.id}/vegetation-zones`, { body: { ...common, name: `Vegetation ${cfg.index.toUpperCase()} · ${date(recent.data?.find((s) => s.id === vegScene)?.date)}`, scene_id: vegScene, index: cfg.index } });
        onQueued(j.id);
      } else {
        const form = new FormData();
        form.append("file", file!);
        if (attr.trim()) form.append("attribute", attr.trim());
        form.append("name", cfg.name.trim() || file!.name);
        onImported(await api<ZoneMapT>(`/fields/${field.id}/zone-maps/import`, { form }));
      }
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };

  return (
    <div className="zt-builder">
      <div className="row between"><h3>New zone analysis</h3>{onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}</div>

      <StepHead n={1} title="Source" />
      <div className="zt-sources">
        {([["productivity", "Multi-season productivity", "Stable high/low areas from several seasons of satellite imagery"],
          ["vegetation", "Current vegetation", "One clear recent scene — for in-season decisions (not productivity)"],
          ["import", "Import a GIS layer", "Soil EC, yield or fertility zones from a GeoJSON / Shapefile"]] as const).map(([id, t, d]) => (
          <button key={id} type="button" className={`zt-source ${source === id ? "is-on" : ""}`} aria-pressed={source === id} onClick={() => setSource(id)}>
            <b>{t}</b><span>{d}</span>
          </button>
        ))}
      </div>

      {source === "productivity" && (
        <>
          <StepHead n={2} title="Historical period" hint={cfg.use_crop_seasons ? "Uses this field's recorded sowing→harvest dates when available; otherwise the months below." : undefined} />
          <div className="grid grid-3">
            <Field label="Seasons back"><Select value={String(cfg.years)} onChange={(e) => setCfg({ ...cfg, years: Number(e.target.value) })} options={[2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: `${n} seasons` }))} /></Field>
            <Field label="Peak months">
              <Select value={cfg.months ? `${cfg.months[0]}-${cfg.months[1]}` : "auto"} onChange={(e) => setCfg({ ...cfg, months: e.target.value === "auto" ? null : (e.target.value.split("-").map(Number) as [number, number]) })}
                options={[{ value: "auto", label: "Automatic" }, ...(cfg.months ? [{ value: `${cfg.months[0]}-${cfg.months[1]}`, label: `${MONTHS[cfg.months[0] - 1]}–${MONTHS[cfg.months[1] - 1]}` }] : []),
                  { value: "12-3", label: "Dec–Mar (winter crops)" }, { value: "2-4", label: "Feb–Apr" }, { value: "5-8", label: "May–Aug (summer crops)" }, { value: "6-9", label: "Jun–Sep" }, { value: "8-10", label: "Aug–Oct" }]} />
            </Field>
            <Field label="Scenes per season"><Select value={String(cfg.per_year)} onChange={(e) => setCfg({ ...cfg, per_year: Number(e.target.value) })} options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }))} /></Field>
          </div>
          <label className="zt-check"><input type="checkbox" checked={cfg.use_crop_seasons} onChange={(e) => setCfg({ ...cfg, use_crop_seasons: e.target.checked })} /> Use the field's recorded crop seasons</label>
          <div className="zt-gallery-head">
            <span className="subtle">{picked ? `${picked.length} scene(s) chosen by hand` : "Clearest scenes are picked automatically."}</span>
            {!loadCands ? <Button size="sm" variant="ghost" onClick={() => setLoadCands(true)}>Preview available imagery</Button>
              : picked ? <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>Back to automatic</Button> : null}
          </div>
          {loadCands && (cands.loading ? <Spinner /> : cands.error ? <Alert tone="error">{cands.error.message}</Alert> : (
            <div className="zt-gallery">
              {(cands.data?.scenes ?? []).length === 0 && <p className="subtle">No scenes under {Math.max(cfg.max_cloud, 30)}% cloud in these windows.</p>}
              {(cands.data?.scenes ?? []).map((s) => <SceneThumb field={field} key={s.id} s={s} editable on={picked ? picked.includes(s.id) : true} onToggle={() => toggleScene(s.id)} />)}
            </div>
          ))}
        </>
      )}

      {source === "vegetation" && (
        <>
          <StepHead n={2} title="Scene" hint="Last 150 days, under 30% cloud over the tile" />
          {recent.loading ? <Spinner /> : (
            <Select value={vegScene} onChange={(e) => setVegScene(e.target.value)}
              options={[{ value: "", label: recent.data?.length ? "Choose a date…" : "No clear scene found" }, ...(recent.data ?? []).map((s) => ({ value: s.id, label: `${date(s.date)} · ${s.cloud_cover != null ? Math.round(s.cloud_cover) : "?"}% cloud` }))]} />
          )}
        </>
      )}

      {source === "import" && (
        <>
          <StepHead n={2} title="Layer" />
          <label className={`dropzone ${file ? "has-file" : ""}`}><input type="file" accept=".geojson,.json,.zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><span><Upload size={14} /> {file ? file.name : "GeoJSON or zipped Shapefile"}</span></label>
          <div className="grid grid-2">
            <Field label="Class attribute (optional)"><Input value={attr} onChange={(e) => setAttr(e.target.value)} placeholder="e.g. zone, ec, class" /></Field>
            <Field label="Name"><Input value={cfg.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} /></Field>
          </div>
        </>
      )}

      {source !== "import" && (
        <>
          <StepHead n={3} title="Input data" />
          <div className="grid grid-2">
            <Field label="Vegetation index"><Select value={cfg.index} onChange={(e) => setCfg({ ...cfg, index: e.target.value })} options={INDICES} /></Field>
            {source === "productivity" && <Field label="Max scene cloud cover"><Select value={String(cfg.max_cloud)} onChange={(e) => setCfg({ ...cfg, max_cloud: Number(e.target.value) })} options={[5, 10, 20, 30, 40, 60].map((n) => ({ value: String(n), label: `${n}%` }))} /></Field>}
            {source === "productivity" && <Field label="Seasonal weighting"><Select value={cfg.weighting} onChange={(e) => setCfg({ ...cfg, weighting: e.target.value as Cfg["weighting"] })} options={[{ value: "season", label: "Each season equal" }, { value: "scene", label: "Each scene equal" }]} /></Field>}
            {source === "productivity" && (
              <Field label={`Minimum valid observations · ${Math.round(cfg.min_obs_fraction * 100)}%`} hint="Share of scenes a pixel must be clear in">
                <input type="range" min={0.1} max={1} step={0.05} value={cfg.min_obs_fraction} onChange={(e) => setCfg({ ...cfg, min_obs_fraction: Number(e.target.value) })} style={{ width: "100%", accentColor: "var(--accent)" }} />
              </Field>
            )}
          </div>

          <StepHead n={4} title="Classification" />
          <div className="grid grid-2">
            <Field label="Number of zones"><Select value={String(cfg.n_zones)} onChange={(e) => setN(Number(e.target.value))} options={[2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: `${n} zones` }))} /></Field>
            <Field label="Method"><Select value={cfg.method} onChange={(e) => setCfg({ ...cfg, method: e.target.value })} options={METHODS} /></Field>
          </div>
          {cfg.method === "custom" && (
            <Field label="Thresholds" hint={source === "productivity" ? "Relative to the field average (1.00). e.g. 0.95 and 1.05 for ±5 %." : `Raw ${cfg.index.toUpperCase()} values, increasing.`}>
              <div className="row wrap">{cfg.custom_breaks.map((b, i) => (
                <Input key={i} style={{ width: 84 }} inputMode="decimal" value={b} onChange={(e) => setCfg({ ...cfg, custom_breaks: cfg.custom_breaks.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Threshold ${i + 1}`} />
              ))}</div>
            </Field>
          )}
          <Field label="Zone names (low → high)">
            <div className="zt-names">{cfg.class_names.map((n, i) => (
              <span key={i} className="zt-name"><span className="zone-swatch" style={{ background: zoneColor(i + 1, cfg.n_zones) }} />
                <input className="input" value={n} onChange={(e) => setCfg({ ...cfg, class_names: cfg.class_names.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Zone ${i + 1} name`} /></span>
            ))}</div>
          </Field>
          {source === "productivity" && <Field label="Analysis name"><Input value={cfg.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} /></Field>}
        </>
      )}

      <StepHead n={source === "import" ? 3 : 5} title="Generate" hint={source === "import" ? "Free" : "Uses credits; refunded automatically if the job fails or you cancel it"} />
      {errors.length > 0 && <Alert tone="warning"><ul className="zt-errors">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
      <Button variant="primary" icon={source === "import" ? <Upload size={15} /> : <Play size={15} />} loading={busy} disabled={errors.length > 0} onClick={build}>
        {source === "import" ? "Import zones" : "Generate zones"}
      </Button>
    </div>
  );
}

// ======================================================================= results
export function ZonesTab({ field, onUseForRx }: { field: FieldT; onUseForRx?: (zoneMapId: string) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers, setTool, zoomTo } = useWorkspace();
  const list = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id]);
  const maps = useMemo(() => (list.data ?? []).filter((z) => z.source !== "sampling"), [list.data]);
  const [selId, setSelId] = useState<string | null>(null);
  const sel = useApi<ZoneMapT>(selId ? `/zone-maps/${selId}` : null, [selId]);
  const [view, setView] = useState<"zones" | "raster">("zones");
  const [building, setBuilding] = useState<false | { initial?: Partial<Cfg> & { scene_ids?: string[] } }>(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [reclass, setReclass] = useState("");
  const [renaming, setRenaming] = useState<string[] | null>(null);
  const [compareId, setCompareId] = useState("");
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [editScenes, setEditScenes] = useState<string[] | null>(null);
  const zm = sel.data;

  const job = useJob(jobId, (j) => {
    setJobId(null);
    if (j.status === "succeeded") { toast("Zones ready"); list.reload(); setSelId(j.result.zone_map_id); setBuilding(false); }
    else toast(j.status === "cancelled" ? "Cancelled — credits refunded" : `Zone analysis failed: ${j.error} — credits refunded`, true);
  });

  useEffect(() => {
    if (!list.data) return;
    if (!selId || !list.data.some((z) => z.id === selId)) setSelId(maps[0]?.id ?? null);
  }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPicked([]); setEditing(false); setRenaming(null); setEditScenes(null); }, [selId]);

  const onZoneClick = useCallback((id: string, additive: boolean) => {
    setPicked((p) => (additive ? (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]) : p.length === 1 && p[0] === id ? [] : [id]));
  }, []);

  // map
  useEffect(() => {
    if (!zm?.geojson) return;
    let stop = false, held = false;
    const img = zm.image_url;
    const items = zm.class_names
      ? zm.class_names.map((n, i) => ({ color: zoneColor(i + 1, zm.n_zones), label: `${n} · ${ha(zm.zones.filter((z) => z.zone_class === i + 1).reduce((s, z) => s + z.area_ha, 0))}`, zone: i + 1 }))
      : zm.zones.map((z) => ({ color: zoneColor(z.zone_class, zm.n_zones), label: `Zone ${z.zone_class} · ${ha(z.area_ha)}`, zone: z.zone_class }));
    if (view === "zones" || !img || !zm.corners) {
      setLayers({ analysisOverlay: null, zones: { fc: zm.geojson, n: zm.n_zones, selected: picked, onZoneClick: editing ? onZoneClick : undefined },
        legend: { title: zm.source === "vegetation" ? "Vegetation zones" : "Productivity zones", subtitle: zm.name, items } });
    } else {
      imageUrl(img).then((u) => {
        if (stop) { releaseImageUrl(img); return; }
        held = true;
        setLayers({ zones: null, analysisOverlay: { url: u, corners: zm.corners! }, legend: { title: "Relative productivity", subtitle: "1.00 = field average",
          ramp: "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)", labels: ["Low", "High"] } });
      }).catch(() => undefined);
    }
    return () => { stop = true; if (held && img) releaseImageUrl(img); setLayers({ zones: null, analysisOverlay: null, legend: null }); };
  }, [zm, view, picked, editing, onZoneClick, setLayers]);
  useEffect(() => () => setTool(null), [setTool]);

  const edit = async (body: Record<string, unknown>, msg: string) => {
    if (!zm) return;
    try {
      const out = await api<ZoneMapT>(`/zone-maps/${zm.id}/edit`, { body });
      toast(msg.replace("{v}", String(out.version)));
      setPicked([]);
      list.reload();
      if (out.id !== zm.id) setSelId(out.id); else sel.reload();
    } catch (e) { toast(errorMessage(e), true); }
  };
  const split = () => {
    if (picked.length !== 1) return;
    setTool({ kind: "line", label: "Draw a line across the selected zone", onLine: (line) => { setTool(null); void edit({ op: "split", zone_ids: picked, line }, "Zone split · version {v} created"); } });
  };
  const rxs = useApi<{ id: string; zone_map_id: string }[]>(confirmDel ? `/fields/${field.id}/prescriptions` : null, [confirmDel]);
  const dependent = (rxs.data ?? []).filter((r) => r.zone_map_id === confirmDel).length;
  const remove = async () => {
    if (!confirmDel) return;
    await api(`/zone-maps/${confirmDel}?force=true`, { method: "DELETE" });
    toast("Zone map deleted");
    setSelId(null);
    list.reload();
  };
  const cmp = useApi<{ matrix_ha: Record<string, Record<string, number>>; overlap_ha: number; agreement_pct: number | null }>(zm && compareId ? `/zone-maps/${zm.id}/compare/${compareId}` : null, [zm?.id, compareId]);
  const pickedZones = zm?.zones.filter((z) => picked.includes(z.id)) ?? [];
  const rerunWith = (ids: string[]) => {
    if (!zm) return;
    const p = zm.params;
    setBuilding({ initial: { n_zones: zm.n_zones, method: p.method ?? zm.method, index: p.index ?? "ndvi", years: p.years ?? 4, per_year: p.per_year ?? 2,
      max_cloud: p.max_cloud ?? 20, min_obs_fraction: p.min_obs_fraction ?? 0.5, weighting: p.weighting ?? "season", class_names: zm.class_names ?? undefined,
      name: `${zm.name.split(" · v")[0]} (scenes edited)`, scene_ids: ids } });
  };

  if (list.loading && !list.data) return <Spinner />;
  if (jobId) {
    return (
      <div className="zt-running">
        <Layers size={22} />
        <b>{job?.status === "running" ? "Reading satellite imagery…" : "Queued…"}</b>
        <Progress value={job?.progress ?? 0.02} />
        <span className="subtle num">{Math.round((job?.progress ?? 0) * 100)}% · several seasons of Sentinel-2 can take a minute</span>
        <Button size="sm" variant="ghost" icon={<Square size={13} />} disabled={job?.cancel_requested} onClick={() => api(`/jobs/${jobId}/cancel`, { method: "POST" }).then(() => toast("Cancelling…")).catch((e) => toast(errorMessage(e), true))}>
          {job?.cancel_requested ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    );
  }
  if (building || !maps.length) {
    if (!can("analysis:run")) return <Empty icon={<Layers size={26} />} title="No zone maps" text="Ask an agronomist to build productivity zones for this field." />;
    return <Builder field={field} initial={building ? building.initial : undefined} onQueued={setJobId} onCancel={maps.length ? () => setBuilding(false) : undefined}
      onImported={(z) => { toast("Zones imported"); setBuilding(false); list.reload(); setSelId(z.id); }} />;
  }

  const st = zm?.stats ?? {};
  const cands = st.candidates ?? zm?.scenes.map((s) => ({ ...s, status: "used" as const })) ?? [];
  return (
    <div className="col gap-4">
      <div className="row between wrap">
        <Select value={selId ?? ""} onChange={(e) => setSelId(e.target.value)} aria-label="Zone map"
          options={maps.map((z) => ({ value: z.id, label: `${z.name}${z.version > 1 ? "" : ""} · ${date(z.created_at)}` }))} style={{ maxWidth: 270 }} />
        {can("analysis:run") && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setBuilding({})}>New analysis</Button>}
      </div>
      {!zm ? <Spinner /> : (
        <>
          <div className="row wrap" style={{ gap: 6 }}>
            <Badge tone="navy">{SOURCE_LABEL[zm.source] ?? titleCase(zm.source)}</Badge>
            {zm.params.index && <Badge>{String(zm.params.index).toUpperCase()}</Badge>}
            <Badge>{METHODS.find((m) => m.value === zm.method)?.label ?? titleCase(zm.method)}</Badge>
            {zm.version > 1 && <Badge tone="lime">Edited · v{zm.version}</Badge>}
            {zm.algorithm_version && <Badge>alg. {zm.algorithm_version}</Badge>}
          </div>
          {zm.stale && <Alert tone="warning"><AlertTriangle size={16} /> The field boundary changed after this analysis. Rebuild it for the new shape.</Alert>}

          {zm.source === "productivity" && (
            <div className="zt-kpis">
              <div className="zt-kpi zt-kpi--dark">
                <span className="zt-kpi-val num">{st.stable_pct != null ? `${Math.round(st.stable_pct)}%` : "—"}</span>
                <span className="zt-kpi-label">Stable field area</span>
                <span className="zt-kpi-hint">Zone class held in ≥ ⅔ of the seasons</span>
                {st.stable_pct != null && <span className="zt-kpi-meter"><span style={{ height: `${st.stable_pct}%` }} /></span>}
              </div>
              <div className="zt-kpi zt-kpi--dark">
                <span className="zt-kpi-val num">{st.seasons_used ?? "—"}<small>/{st.seasons_available ?? "—"}</small></span>
                <span className="zt-kpi-label">Seasons involved</span>
                <span className="zt-kpi-hint">{st.scenes_used ?? zm.scenes.length} scenes · {st.valid_pct != null ? `${Math.round(st.valid_pct)}% clear pixels` : ""}</span>
              </div>
            </div>
          )}
          {zm.source === "productivity" && (st.seasons_used ?? 0) < 2 && <Alert tone="warning">Only one season contributed — this shows that season's vegetation pattern, not stable productivity.</Alert>}

          <section className="zt-table">
            <div className="row between"><h3>Distribution of zones</h3>
              <div className="seg" style={{ flex: "none" }}>
                <button aria-pressed={view === "zones"} onClick={() => setView("zones")}>Zones</button>
                <button aria-pressed={view === "raster"} disabled={!zm.image_url} onClick={() => setView("raster")}>Raster</button>
              </div>
            </div>
            <table className="table">
              <thead><tr><th>Zone</th><th className="num">Area</th><th className="num">{zm.source === "custom" ? "" : "vs. field avg"}</th><th className="num">{zm.source === "productivity" ? "Stable" : ""}</th></tr></thead>
              <tbody>
                {zm.zones.slice().sort((a, b) => b.zone_class - a.zone_class || b.area_ha - a.area_ha).map((z) => (
                  <tr key={z.id} className={picked.includes(z.id) ? "is-picked" : undefined} onClick={() => { if (editing) onZoneClick(z.id, true); }}>
                    <td><span className="row" style={{ gap: 8 }}><span className="zone-swatch" style={{ background: zoneColor(z.zone_class, zm.n_zones) }} /><b>{z.name ?? `Zone ${z.zone_class}`}</b>
                      <button type="button" className="wx-mini-btn" aria-label="Zoom to zone" title="Zoom to zone" onClick={(e) => {
                        e.stopPropagation();
                        const f = zm.geojson?.features.find((x) => x.properties?.zone_id === z.id);
                        if (f) zoomTo(bboxOf(f.geometry));
                      }}><LocateFixed size={13} /></button></span></td>
                    <td className="num">{ha(z.area_ha)} <span className="subtle">{num(z.pct, 0)}%</span></td>
                    <td className="num">{z.rel_pct != null && zm.source !== "custom" ? <span className={`zt-rel ${z.rel_pct >= 0 ? "is-up" : "is-down"}`}>{z.rel_pct >= 0 ? "+" : ""}{num(z.rel_pct, 0)}%</span> : ""}</td>
                    <td className="num">{z.stable_pct != null ? `${Math.round(z.stable_pct)}%` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="subtle">{zm.source === "productivity"
              ? "Relative vegetation performance across seasons — an indicator of productivity potential, not measured yield."
              : zm.source === "vegetation" ? "Crop status on a single date. Use multi-season productivity for long-term management zones." : `Total ${ha(zm.total_area_ha)}`}</p>
          </section>

          {can("prescriptions:write") && (
            <section className="zt-edit">
              <div className="row between">
                <h3>Edit zones</h3>
                <Button size="sm" variant={editing ? "primary" : "secondary"} icon={<Pencil size={14} />} onClick={() => { setEditing(!editing); setPicked([]); }}>{editing ? "Done" : "Edit on map"}</Button>
              </div>
              {editing && (
                <>
                  <p className="subtle">Click zones on the map (Shift-click to add).</p>
                  <div className="row wrap">
                    <span className="subtle">{pickedZones.length ? `${pickedZones.length} selected · ${ha(pickedZones.reduce((s, z) => s + z.area_ha, 0))}` : "Nothing selected"}</span>
                  </div>
                  <div className="row wrap">
                    <Button size="sm" icon={<Combine size={14} />} disabled={picked.length < 2} onClick={() => edit({ op: "merge", zone_ids: picked }, "Zones merged · version {v} created")}>Merge</Button>
                    <Button size="sm" icon={<Scissors size={14} />} disabled={picked.length !== 1} onClick={split}>Split with line</Button>
                    <Select value={reclass} onChange={(e) => setReclass(e.target.value)} style={{ width: 150, height: 30 }} aria-label="New class"
                      options={[{ value: "", label: "Reclassify as…" }, ...Array.from({ length: zm.n_zones }, (_, i) => ({ value: String(i + 1), label: zm.class_names?.[i] ?? `Zone ${i + 1}` }))]} />
                    <Button size="sm" disabled={!picked.length || !reclass} onClick={() => { void edit({ op: "reclassify", zone_ids: picked, zone_class: Number(reclass) }, "Zones reclassified · version {v} created"); setReclass(""); }}>Apply</Button>
                    <Button size="sm" variant="ghost" icon={<Tags size={14} />} onClick={() => setRenaming(zm.class_names ?? Array.from({ length: zm.n_zones }, (_, i) => `Zone ${i + 1}`))}>Rename classes</Button>
                  </div>
                </>
              )}
              {renaming && (
                <div className="col">
                  <div className="zt-names">{renaming.map((n, i) => (
                    <span key={i} className="zt-name"><span className="zone-swatch" style={{ background: zoneColor(i + 1, zm.n_zones) }} />
                      <input className="input" value={n} onChange={(e) => setRenaming(renaming.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Class ${i + 1} name`} /></span>
                  ))}</div>
                  <div className="row"><Button size="sm" variant="primary" disabled={renaming.some((n) => !n.trim())} onClick={() => { void edit({ op: "rename", class_names: renaming }, "Names saved"); setRenaming(null); }}>Save names</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button></div>
                </div>
              )}
            </section>
          )}

          {cands.length > 0 && (
            <section className="col">
              <div className="row between">
                <h3>Images involved in the calculation</h3>
                {zm.source === "productivity" && can("analysis:run") && (editScenes
                  ? <span className="row"><Button size="sm" variant="ghost" onClick={() => setEditScenes(null)}>Cancel</Button><Button size="sm" variant="primary" disabled={editScenes.length < 2} onClick={() => rerunWith(editScenes)}>Rebuild with {editScenes.length}</Button></span>
                  : <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => setEditScenes(cands.filter((c) => c.status !== "skipped").map((c) => c.id))}>Edit</Button>)}
              </div>
              <div className="zt-gallery">
                {cands.map((s) => (
                  <SceneThumb field={field} key={s.id} s={s} editable={!!editScenes} on={editScenes ? editScenes.includes(s.id) : s.status !== "skipped"}
                    onToggle={() => editScenes && setEditScenes(editScenes.includes(s.id) ? editScenes.filter((x) => x !== s.id) : [...editScenes, s.id])} />
                ))}
              </div>
            </section>
          )}

          <section className="col">
            <h3>History & comparison</h3>
            <Select value={compareId} onChange={(e) => setCompareId(e.target.value)} aria-label="Compare with"
              options={[{ value: "", label: "Compare with another analysis…" }, ...maps.filter((m) => m.id !== zm.id).map((m) => ({ value: m.id, label: `${m.name} · ${date(m.created_at)}` }))]} />
            {compareId && (cmp.loading ? <Spinner /> : cmp.data && (
              <div className="zt-compare">
                <GitCompare size={16} />
                <span><b className="num">{num(cmp.data.agreement_pct, 0)}%</b> of the field keeps the same zone class in both analyses ({ha(cmp.data.overlap_ha)} compared).</span>
              </div>
            ))}
          </section>

          <div className="row wrap">
            {onUseForRx && can("prescriptions:write") && <Button size="sm" variant="primary" onClick={() => onUseForRx(zm.id)}>Create prescription</Button>}
            {(["geojson", "csv", "shp"] as const).map((f) => (
              <Button key={f} size="sm" variant="ghost" onClick={() => download(`/zone-maps/${zm.id}/export?format=${f}`, `${zm.name}.${f === "shp" ? "zip" : f}`).catch((e) => toast(errorMessage(e), true))}>{f.toUpperCase()}</Button>
            ))}
            <span className="grow" />
            {can("prescriptions:write") && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirmDel(zm.id)}>Delete</Button>}
          </div>
        </>
      )}
      {confirmDel && (
        <ConfirmDialog title="Delete this zone map?" onClose={() => setConfirmDel(null)} onConfirm={remove}>
          {rxs.loading ? <Spinner /> : dependent
            ? <p><b>{dependent} prescription map(s)</b> built on it will be deleted as well.</p>
            : <p>No prescription uses it. Other versions of the analysis are kept.</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}
