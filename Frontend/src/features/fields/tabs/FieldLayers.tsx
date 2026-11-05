import { Download, FileUp, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Field, Input, useToast } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { api, download, imageUrl, releaseImageUrl, type Corners, type FieldT } from "@/lib/api";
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
            <Field label={kind === "as_applied" ? "Applied on" : "Measured on"}><Input type="date" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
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
          {layers.data.map((l) => <LayerCard key={l.id} field={field} l={l} canDelete={can("fields:write")} onDelete={() => setDel(l)} />)}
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

function LayerCard({ field, l, canDelete, onDelete }: { field: FieldT; l: Layer; canDelete: boolean; onDelete: () => void }) {
  const src = useBlob(l.image_url);
  const s = l.stats;
  const u = l.unit ? ` ${l.unit}` : "";
  return (
    <article className="ly-card card">
      <div className="ly-map">
        <FieldScenePreview field={field} label={l.name} overlayUrl={src} corners={l.corners} overlayOpacity={1}
          placeholder={!src ? <span className="spinner" /> : undefined} />
        <div className="ly-legend" dir="ltr">
          <span className="num">{fx(l.range[0])}</span><i style={{ background: `linear-gradient(90deg, ${l.ramp.join(",")})` }} /><span className="num">{fx(l.range[1])}{u}</span>
        </div>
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
        <table className="ly-classes">
          <thead><tr><th>Zone</th><th>Area</th><th>Mean</th></tr></thead>
          <tbody>
            {s.classes.map((c) => (
              <tr key={c.class}><td><i className={`ly-dot ly-dot--${c.class}`} style={{ background: l.ramp[c.class === "low" ? 0 : c.class === "high" ? l.ramp.length - 1 : Math.floor(l.ramp.length / 2)] }} />{c.class === "low" ? "Low" : c.class === "high" ? "High" : "Medium"}</td>
                <td className="num">{num(c.area_ha, 1)} ha · {c.share_pct}%</td><td className="num">{fx(c.mean)}</td></tr>
            ))}
          </tbody>
        </table>
        {s.outliers_removed > 0 && <p className="subtle">{s.outliers_removed.toLocaleString()} outlier readings removed.</p>}
        <div className="row gap-2">
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => download(`/field-layers/${l.id}/export.tif`, `${l.name}.tif`)}>GeoTIFF</Button>
          {canDelete && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={onDelete} aria-label={`Delete ${l.name}`}>Delete</Button>}
        </div>
      </div>
    </article>
  );
}
