import { Download, FileUp, Layers, Shapes, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Alert, Button, Field, Input, Select, useToast } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { api, download, imageUrl, releaseImageUrl, type Corners, type FieldT, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { ConfirmDialog } from "../FieldModals";
import "./layers.css";

export type LayerKind = "ec" | "soil" | "as_applied";
type Col = { name: string; min: number | null; max: number | null; median: number | null; valid: number };
type Preview = { n_points: number; columns: Col[]; suggested: string[]; unit: string; inside_pct: number; points_per_ha: number; method: "grid" | "idw"; warning?: string };
type Stats = { mean: number; median: number; p10: number; p90: number; min: number; max: number; cv_pct: number | null; coverage_pct: number; area_ha: number;
  points_raw: number; points_used: number; outliers_removed: number; classes: { class: string; area_ha: number; share_pct: number; mean: number | null }[] };
type Layer = { id: string; kind: LayerKind; name: string; attribute: string; unit: string; measured_on: string | null; source_file: string; method: "grid" | "idw";
  stats: Stats; range: [number, number]; ramp: string[]; corners: Corners; samples: [number, number, number][] | null; image_url: string | null; created_at: string };

const COPY: Record<LayerKind, { title: string; about: string; accept: string; hint: string }> = {
  ec: {
    title: "Import electrical conductivity data",
    about: "Soil EC maps texture, salinity and water-holding differences across the field. Upload the survey of this field: a zipped Shapefile, or the raw .txt / .csv export of a Veris or Geonics EM38-MK2 scanner.",
    accept: ".zip,.txt,.csv,.geojson,.json", hint: "Shapefile in a .zip, or scanner data in .txt / .csv (up to 50 MB)",
  },
  soil: {
    title: "Import soil analysis results",
    about: "Lab results for points in this field (pH, organic matter, N, P, K, salinity and more). Each property becomes its own map, interpolated between the sample points.",
    accept: ".zip,.csv,.txt,.geojson,.json", hint: "CSV with latitude, longitude and one column per property, a zipped Shapefile or GeoJSON",
  },
  as_applied: {
    title: "Import as-applied maps",
    about: "What the machine actually applied — seed, fertiliser or spray rate — logged by the terminal. Compare it with the prescription and the yield.",
    accept: ".zip,.csv,.txt,.geojson,.json", hint: "Shapefile in a .zip (the terminal's export), GeoJSON or CSV with coordinates",
  },
};

function useBlob(path: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src;
}

const fx = (v: number | null | undefined) => (v == null ? "—" : Math.abs(v) >= 100 ? num(v, 0) : Math.abs(v) >= 10 ? num(v, 1) : num(v, 2));

/** Import one kind of measured field data and show every imported layer as a map with its statistics. */
export function FieldLayers({ field, kind }: { field: FieldT; kind: LayerKind }) {
  const { can } = useAuth();
  const toast = useToast();
  const layers = useApi<Layer[]>(`/fields/${field.id}/layers?kind=${kind}`, [field.id, kind]);
  const zoneMaps = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id]);
  const [file, setFile] = useState<File | null>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  const [cols, setCols] = useState<string[]>([]);
  const [unit, setUnit] = useState("");
  const [when, setWhen] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"read" | "save" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [del, setDel] = useState<Layer | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const c = COPY[kind];

  useEffect(() => { setFile(null); setPv(null); setErr(null); }, [kind]);

  async function pick(f: File) {
    setFile(f); setPv(null); setErr(null); setBusy("read");
    const form = new FormData();
    form.append("kind", kind); form.append("file", f);
    try {
      const p = await api<Preview>(`/fields/${field.id}/layers/preview`, { method: "POST", form });
      setPv(p); setCols(p.suggested); setUnit(p.unit); setName("");
    } catch (e) { setErr(errorMessage(e)); setFile(null); }
    finally { setBusy(null); }
  }
  async function save() {
    if (!file || !cols.length) return;
    setBusy("save"); setErr(null);
    const form = new FormData();
    form.append("kind", kind); form.append("columns", cols.join(",")); form.append("unit", unit); form.append("file", file);
    if (when) form.append("measured_on", when);
    if (name && cols.length === 1) form.append("name", name);
    try {
      const made = await api<Layer[]>(`/fields/${field.id}/layers`, { method: "POST", form });
      toast(made.length === 1 ? "Map created" : `${made.length} maps created`);
      setFile(null); setPv(null); layers.reload();
    } catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(null); }
  }

  return (
    <div className="ly">
      <div className="ly-head">
        <h3>{c.title}</h3>
        <p>{c.about}</p>
      </div>

      {can("fields:write") && !pv && (
        <div className={`ly-drop${drag ? " on" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) void pick(f); }}>
          <UploadCloud size={28} aria-hidden />
          <b>{busy === "read" ? `Reading ${file?.name ?? "the file"}…` : "Drag and drop a file here"}</b>
          <small>{c.hint}</small>
          <input ref={input} type="file" accept={c.accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ""; }} />
          <Button variant="primary" icon={<FileUp size={16} />} loading={busy === "read"} onClick={() => input.current?.click()}>Select file</Button>
        </div>
      )}
      {err && <Alert tone="error">{err}</Alert>}

      {pv && file && (
        <div className="ly-setup card">
          <div className="ly-setup-head">
            <div><b>{file.name}</b><span className="num">{pv.n_points.toLocaleString()} points · {pv.inside_pct}% inside the field · {pv.points_per_ha} per ha</span></div>
            <span className="ly-method">{pv.method === "idw" ? "Samples → interpolated map" : "Dense survey → 10 m grid"}</span>
          </div>
          {pv.warning && <Alert tone="warning">{pv.warning}</Alert>}
          <fieldset className="ly-cols">
            <legend>{kind === "soil" ? "Properties to map (one map each)" : "Column to map"}</legend>
            {pv.columns.map((col) => (
              <label key={col.name} className={`ly-col${cols.includes(col.name) ? " on" : ""}`}>
                <input type={kind === "soil" || kind === "ec" ? "checkbox" : "radio"} name="ly-col" checked={cols.includes(col.name)}
                  onChange={(e) => setCols(kind === "as_applied" ? [col.name] : e.target.checked ? [...cols, col.name] : cols.filter((x) => x !== col.name))} />
                <b dir="ltr">{col.name}</b><small className="num" dir="ltr">{fx(col.min)} – {fx(col.max)}</small>
              </label>
            ))}
          </fieldset>
          <div className="ly-form">
            <Field label="Unit"><Input dir="ltr" value={unit} placeholder={kind === "ec" ? "mS/m" : kind === "as_applied" ? "kg/ha" : "e.g. mg/kg"} onChange={(e) => setUnit(e.target.value)} /></Field>
            <Field label={kind === "as_applied" ? "Applied on" : "Measured on"}><DateInput value={when} onChange={setWhen} aria-label={kind === "as_applied" ? "Applied on" : "Measured on"} /></Field>
            {cols.length === 1 && <Field label="Name (optional)"><Input value={name} placeholder={cols[0]} onChange={(e) => setName(e.target.value)} /></Field>}
          </div>
          <div className="row gap-2">
            <Button variant="primary" loading={busy === "save"} disabled={!cols.length} onClick={save}>
              {cols.length > 1 ? `Create ${cols.length} maps` : "Create map"}
            </Button>
            <Button variant="ghost" onClick={() => { setFile(null); setPv(null); }}>Cancel</Button>
          </div>
        </div>
      )}

      {layers.data && layers.data.length > 0 && (
        <div className="ly-list">
          {layers.data.map((l) => <LayerCard key={l.id} field={field} l={l} canDelete={can("fields:write")} onDelete={() => setDel(l)}
            zoneMaps={(zoneMaps.data ?? []).filter((z) => z.source === "layer" && z.params?.layer_id === l.id)} onZonesChanged={() => zoneMaps.reload({ silent: true })} />)}
        </div>
      )}
      {layers.data && !layers.data.length && !pv && <p className="subtle ly-empty">No {kind === "ec" ? "EC surveys" : kind === "soil" ? "soil analyses" : "as-applied maps"} for this field yet.</p>}

      {del && (
        <ConfirmDialog title={`Delete “${del.name}”?`} onClose={() => setDel(null)}
          onConfirm={async () => { await api(`/field-layers/${del.id}`, { method: "DELETE" }); setDel(null); layers.reload(); toast("Map deleted"); }}>
          <p>The map and its statistics are removed. The original file is not kept, so import it again to recreate the map.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** n colours sampled evenly along a ramp (low → high), interpolated in RGB. */
function sampleRamp(ramp: string[], n: number): string[] {
  const rgb = ramp.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = t * (rgb.length - 1), a = Math.floor(x), b = Math.min(a + 1, rgb.length - 1), f = x - a;
    return "#" + rgb[a].map((c, k) => Math.round(c + (rgb[b][k] - c) * f).toString(16).padStart(2, "0")).join("");
  });
}

const COUNTS = ["3", "5", "7"] as const;
const METHODS = [
  { value: "jenks", label: "Natural breaks (Jenks)" },
  { value: "quantile", label: "Equal area (quantile)" },
  { value: "kmeans", label: "K-means clusters" },
  { value: "equal_interval", label: "Equal interval" },
];
const MIN_SIZES = [
  { value: "", label: "Automatic" },
  { value: "0.1", label: "0.1 ha" },
  { value: "0.25", label: "0.25 ha" },
  { value: "0.5", label: "0.5 ha" },
  { value: "1", label: "1 ha" },
  { value: "2", label: "2 ha" },
];

type ZoneStats = { ranges?: { zone_class: number; min: number | null; max: number | null }[]; min_zone_ha?: number };

function LayerCard({ field, l, canDelete, onDelete, zoneMaps, onZonesChanged }: {
  field: FieldT; l: Layer; canDelete: boolean; onDelete: () => void; zoneMaps: ZoneMapT[]; onZonesChanged: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const src = useBlob(l.image_url);
  const s = l.stats;
  const u = l.unit ? ` ${l.unit}` : "";
  const latest = (n: string) => zoneMaps.find((z) => String(z.n_zones) === n) ?? null;
  const [n, setN] = useState<(typeof COUNTS)[number]>(() => (zoneMaps[0] ? String(zoneMaps[0].n_zones) as (typeof COUNTS)[number] : "5"));
  const [method, setMethod] = useState("jenks");
  const [minHa, setMinHa] = useState("");
  const [view, setView] = useState<"map" | "zones">(zoneMaps.length ? "zones" : "map");
  const [busy, setBusy] = useState(false);
  const [opts, setOpts] = useState(false);
  const current = latest(n);
  const detail = useApi<ZoneMapT>(current ? `/zone-maps/${current.id}` : null, [current?.id]);
  const zm = detail.data && detail.data.id === current?.id ? detail.data : null;
  const colors = useMemo(() => sampleRamp(l.ramp, Number(n)), [l.ramp, n]);
  const fc = useMemo<GeoJSON.FeatureCollection | null>(() => zm?.geojson ? {
    type: "FeatureCollection",
    features: zm.geojson.features.map((ft) => ({ ...ft, properties: { ...ft.properties, color: colors[Number(ft.properties?.zone ?? 1) - 1] } })),
  } : null, [zm, colors]);
  const showZones = view === "zones" && !!fc;
  const zs = (zm?.stats ?? {}) as ZoneStats;

  async function classify() {
    setBusy(true);
    try {
      const made = await api<ZoneMapT>(`/field-layers/${l.id}/zones`, { method: "POST", body: { n_zones: Number(n), method, min_zone_ha: minHa ? Number(minHa) : null } });
      toast(`${made.n_zones} zones drawn`);
      setView("zones"); setOpts(false);
      onZonesChanged();
    } catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  }
  async function removeZones() {
    if (!current) return;
    try { await api(`/zone-maps/${current.id}`, { method: "DELETE" }); toast("Zones deleted"); onZonesChanged(); }
    catch (e) { toast(errorMessage(e), true); }
  }
  const safe = (x: string) => x.replace(/[^\w؀-ۿ-]+/g, "_").slice(0, 60);

  return (
    <article className="ly-card card">
      <div className="ly-map">
        <FieldScenePreview field={field} label={l.name} overlayUrl={showZones ? null : src} corners={l.corners} overlayOpacity={1}
          zones={showZones ? fc : null} placeholder={!src ? <span className="spinner" /> : undefined} />
        {fc && (
          <div className="ly-view" role="group" aria-label="Map view">
            <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}><Layers size={13} aria-hidden />Map</button>
            <button type="button" aria-pressed={view === "zones"} onClick={() => setView("zones")}><Shapes size={13} aria-hidden />Zones</button>
          </div>
        )}
        {showZones ? (
          <div className="ly-legend ly-legend--zones" dir="ltr">
            {colors.map((c, i) => <i key={i} style={{ background: c }} title={zm?.class_names?.[i]} />)}
            <span>{n} zones</span>
          </div>
        ) : (
          <div className="ly-legend" dir="ltr">
            <span className="num">{fx(l.range[0])}</span><i style={{ background: `linear-gradient(90deg, ${l.ramp.join(",")})` }} /><span className="num">{fx(l.range[1])}{u}</span>
          </div>
        )}
      </div>
      <div className="ly-side">
        <div className="ly-title">
          <b>{l.name}</b>
          <span>{l.measured_on ? date(l.measured_on) : "No date"} · {l.method === "idw" ? `${l.samples?.length ?? s.points_used} samples, interpolated` : `${s.points_used.toLocaleString()} points, 10 m grid`}</span>
        </div>
        <dl className="ly-stats">
          <div><dt>Mean</dt><dd className="num">{fx(s.mean)}{u}</dd></div>
          <div><dt>P10 – P90</dt><dd className="num">{fx(s.p10)} – {fx(s.p90)}</dd></div>
          <div><dt>Variation (CV)</dt><dd className="num">{s.cv_pct != null ? `${s.cv_pct}%` : "—"}</dd></div>
          <div><dt>Coverage</dt><dd className="num">{s.coverage_pct}%</dd></div>
        </dl>

        <section className="ly-zones" aria-label="Management zones">
          <div className="ly-zones-head">
            <b>Management zones</b>
            <div className="ly-count" role="radiogroup" aria-label="Number of zones">
              {COUNTS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={n === c} onClick={() => { setN(c); setView("zones"); }}>
                  {c}{latest(c) && <i aria-hidden />}
                </button>
              ))}
            </div>
          </div>
          {(opts || !current) && can("fields:write") && (
            <div className="ly-zone-opts">
              <Field label="Classification"><Select value={method} onChange={(e) => setMethod(e.target.value)} options={METHODS} /></Field>
              <Field label="Smallest zone"><Select value={minHa} onChange={(e) => setMinHa(e.target.value)} options={MIN_SIZES} /></Field>
            </div>
          )}
          {current && zm ? (
            <table className="ly-classes">
              <thead><tr><th>Zone</th><th>Range</th><th>Area</th><th>Mean</th></tr></thead>
              <tbody>
                {[...zm.zones].sort((a, b) => b.zone_class - a.zone_class).reduce<typeof zm.zones>((acc, z) => {
                  const same = acc.find((x) => x.zone_class === z.zone_class);
                  if (same) { same.area_ha += z.area_ha; same.pct = (same.pct ?? 0) + (z.pct ?? 0); } else acc.push({ ...z });
                  return acc;
                }, []).map((z) => {
                  const r = zs.ranges?.find((x) => x.zone_class === z.zone_class);
                  return (
                    <tr key={z.zone_class}>
                      <td><i className="ly-dot" style={{ background: colors[z.zone_class - 1] }} />{z.name ?? `Zone ${z.zone_class}`}</td>
                      <td className="num" dir="ltr">{r ? `${fx(r.min)}–${fx(r.max)}` : "—"}</td>
                      <td className="num">{num(z.area_ha, 1)} ha · {num(z.pct ?? 0, 0)}%</td>
                      <td className="num">{fx(z.mean_value)}{z.rel_pct != null && <small className={z.rel_pct >= 0 ? "ly-up" : "ly-down"}> {z.rel_pct > 0 ? "+" : ""}{num(z.rel_pct, 0)}%</small>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : current ? <div className="sk" style={{ height: 120, borderRadius: 10 }} /> : (
            <p className="subtle ly-zones-note">Split this map into {n} zones — from low to high — and draw them as polygons you can export or use for a prescription.</p>
          )}
          <div className="row gap-2 ly-zone-actions">
            {can("fields:write") && (!current || opts) && (
              <Button variant="primary" size="sm" icon={<Shapes size={14} />} loading={busy} onClick={classify}>{current ? "Redraw zones" : `Draw ${n} zones`}</Button>
            )}
            {current && (
              <>
                <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => download(`/zone-maps/${current.id}/export?format=shp`, `${safe(current.name)}.zip`)}>Shapefile</Button>
                <Button variant="ghost" size="sm" icon={<Download size={14} />} onClick={() => download(`/zone-maps/${current.id}/export?format=geojson`, `${safe(current.name)}.geojson`)}>GeoJSON</Button>
                {can("fields:write") && !opts && <Button variant="ghost" size="sm" onClick={() => setOpts(true)}>Options</Button>}
                {can("fields:write") && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={removeZones} aria-label={`Delete ${n} zones`} />}
              </>
            )}
          </div>
          {current && zm && <p className="subtle ly-zones-note">{METHODS.find((m) => m.value === zm.method)?.label ?? zm.method} · smallest zone {zs.min_zone_ha ?? "—"} ha · ready for prescription maps.</p>}
        </section>

        {s.outliers_removed > 0 && <p className="subtle">{s.outliers_removed.toLocaleString()} outlier readings removed.</p>}
        <div className="row gap-2">
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => download(`/field-layers/${l.id}/export.tif`, `${l.name}.tif`)}>GeoTIFF</Button>
          {canDelete && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={onDelete} aria-label={`Delete ${l.name}`}>Delete</Button>}
        </div>
      </div>
    </article>
  );
}
