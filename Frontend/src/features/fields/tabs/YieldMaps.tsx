import { askConfirm } from "@/design-system/confirm";
import { AlertTriangle, CheckCircle2, Download, FileUp, FlaskConical, Trash2, Upload, Wheat, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api, API_BASE, authHeaders, imageUrl, releaseImageUrl, type Corners, type FieldT, type Prescription, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { Dropdown } from "../Dropdown";
import { useWorkspace } from "../workspace";
import { Profitability } from "./Profitability";

export type YieldStats = {
  mean_t_ha: number; median_t_ha: number; p10_t_ha: number; p90_t_ha: number; min_t_ha: number; max_t_ha: number; cv_pct: number | null;
  coverage_pct: number; measured_cells_pct: number; area_ha: number; total_t: number; points_raw: number; points_clean: number;
  removed: Record<string, number>;
};
export type YieldMapT = {
  id: string; field_id: string; season_id: string | null; prescription_id: string | null; name: string; crop: string; harvested_on: string | null; source_file: string;
  yield_column: string; unit: string; stats: YieldStats; range: [number, number] | null; corners: Corners | null; image_url: string | null; created_at: string;
};
type Report = {
  zones: { zone_class: number; name: string; area_ha: number; mean_t_ha: number | null; vs_field_pct: number | null; total_t: number | null }[];
  rates: { zone_class: number; rate: number; unit: string; mean_t_ha: number; area_ha: number }[];
  product?: { name: string; unit: string; standard_rate: number | null };
  trial: null | { control_t_ha: number; vra_t_ha: number; diff_t_ha: number; diff_pct: number | null; control_ha: number; vra_ha: number; reliable: boolean;
    per_zone: { zone_class: number; control_t_ha: number; vra_t_ha: number; diff_t_ha: number; diff_pct: number | null }[] };
  zone_map: { id: string; name: string; n_zones: number } | null;
  prescription: { id: string; name: string; kind: string } | null;
  expected_t_ha: number | null;
};

const RAMP = "linear-gradient(90deg,#B42318,#F04438,#F79009,#FDB022,#FEE08B,#D9EF8B,#A6D96A,#32D583,#039855,#05603A)";
const ZONE_COLORS = ["#B42318", "#F79009", "#FEE08B", "#A6D96A", "#32D583", "#039855", "#05603A"];
const REMOVED_LABEL: Record<string, string> = {
  invalid: "Empty / zero values", outside_field: "Outside the field", speed: "Stops & turns (speed)", global_outlier: "Extreme values", local_outlier: "Local spikes",
};

/** "+16%", "−4%", "0%" (never "−0%"). */
const pct = (v: number, digits = 0) => { const r = Number(v.toFixed(digits)); return `${r > 0 ? "+" : ""}${r === 0 ? "0" : num(r, digits)}%`; };

function zoneColor(c: number, n: number) {
  if (n <= 1) return ZONE_COLORS[3];
  return ZONE_COLORS[Math.round(((c - 1) / (n - 1)) * (ZONE_COLORS.length - 1))];
}

export function YieldMaps({ field, seasons, onOpenRx }: { field: FieldT; seasons: Season[]; onOpenRx?: (id: string) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const maps = useApi<YieldMapT[]>(`/fields/${field.id}/yield-maps`, [field.id]);
  const rxs = useApi<Prescription[]>(`/fields/${field.id}/prescriptions`, [field.id]);
  const [sel, setSel] = useState<string | null>(null);
  const [rxId, setRxId] = useState<string>("");
  const [upload, setUpload] = useState(false);
  const cur = maps.data?.find((m) => m.id === sel) ?? maps.data?.[0] ?? null;
  const [src, setSrc] = useState<string | null>(null);
  // the prescription applied that season is remembered with the yield map (farm-level results use it)
  useEffect(() => { setRxId(cur?.prescription_id ?? ""); }, [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickRx = (id: string) => {
    setRxId(id);
    if (cur && can("fields:write")) {
      void api(`/yield-maps/${cur.id}/prescription`, { method: "PUT", body: { prescription_id: id || null } })
        .then(() => maps.setData((d) => d?.map((m) => (m.id === cur.id ? { ...m, prescription_id: id || null } : m)))).catch(() => undefined);
    }
  };
  const report = useApi<Report>(cur ? `/yield-maps/${cur.id}/report${rxId ? `?prescription_id=${rxId}` : ""}` : null, [cur?.id, rxId]);

  // map: the cleaned yield raster + legend
  useEffect(() => {
    setSrc(null);
    if (!cur?.image_url || !cur.corners) { setLayers({ analysisOverlay: null, legend: null }); return; }
    let stop = false;
    let held = false;
    const img = cur.image_url;
    imageUrl(img).then((u) => {
      if (stop) { releaseImageUrl(img); return; }
      held = true;
      setSrc(u);
      setLayers({ analysisOverlay: { url: u, corners: cur.corners! }, legend: { title: "Yield, t/ha", subtitle: cur.name, ramp: RAMP,
        labels: [num(cur.range?.[0] ?? cur.stats.p10_t_ha, 1), num(cur.range?.[1] ?? cur.stats.p90_t_ha, 1)] } });
    }).catch(() => undefined);
    return () => { stop = true; if (held) releaseImageUrl(img); setLayers({ analysisOverlay: null, legend: null }); };
  }, [cur?.id, cur?.image_url, setLayers]); // eslint-disable-line react-hooks/exhaustive-deps

  const del = async (m: YieldMapT) => {
    if (!(await askConfirm(`Delete "${m.name}"?`))) return;
    try { await api(`/yield-maps/${m.id}`, { method: "DELETE" }); setSel(null); maps.reload(); } catch (e) { toast(errorMessage(e), true); }
  };
  const exportTif = async (m: YieldMapT) => {
    try {
      const r = await fetch(`${API_BASE}/api/v1/yield-maps/${m.id}/export.tif`, { headers: authHeaders() });
      if (!r.ok) throw new Error("Export failed");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = `${m.name.replace(/[^\w-]+/g, "_")}.tif`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast(errorMessage(e), true); }
  };

  if (maps.loading) return <Spinner />;
  const rxOptions = [{ value: "", label: "No prescription" }, ...(rxs.data ?? []).map((r) => ({ value: r.id, label: r.name }))];
  return (
    <div className="yl">
      <div className="yl-head">
        <h3>Yield maps</h3>
        {can("fields:write") && <button type="button" className="nt-add-btn" onClick={() => setUpload(true)}><Upload size={15} /> Upload yield data</button>}
      </div>

      {!maps.data?.length && (
        <div className="yl-empty">
          <Wheat size={28} />
          <b>No yield data yet</b>
          <p>Upload the file from your combine's yield monitor — John Deere, Case IH / New Holland, Claas, Trimble, Ag Leader or Climate exports
            (zipped Shapefile, GeoJSON or CSV). AgroSyntra cleans it (stops, turns, edges, spikes), builds a 10 m yield map and compares it with
            your zones, rates and trial strips.</p>
          {can("fields:write") && <Button variant="primary" icon={<FileUp size={15} />} onClick={() => setUpload(true)}>Upload yield file</Button>}
        </div>
      )}

      {!!maps.data?.length && cur && (
        <>
          {maps.data.length > 1 && (
            <div className="yl-chips" role="tablist" aria-label="Harvests">
              {maps.data.map((m) => (
                <button key={m.id} type="button" role="tab" aria-selected={m.id === cur.id} onClick={() => setSel(m.id)}>
                  <b>{m.crop || m.name}</b><small className="num">{m.harvested_on ? date(m.harvested_on) : date(m.created_at)}</small>
                </button>
              ))}
            </div>
          )}

          <div className="yl-card">
            <div className="yl-title">
              <div><b>{cur.name}</b><small>{[cur.crop, cur.harvested_on && `harvested ${date(cur.harvested_on)}`, cur.source_file].filter(Boolean).join(" · ")}</small></div>
              <div className="yl-actions">
                <button type="button" title="Download GeoTIFF (t/ha)" aria-label="Download GeoTIFF" onClick={() => exportTif(cur)}><Download size={15} /></button>
                {can("fields:write") && <button type="button" title="Delete" aria-label="Delete yield map" onClick={() => del(cur)}><Trash2 size={15} /></button>}
              </div>
            </div>
            <div className="yl-split">
            <FieldScenePreview field={field} label="Yield map, t/ha" overlayUrl={src} corners={cur.corners} ramp={RAMP} overlayOpacity={1} showLegend
              rampLabels={[num(cur.range?.[0] ?? cur.stats.p10_t_ha, 1), num(cur.range?.[1] ?? cur.stats.p90_t_ha, 1)]}
              placeholder={cur.image_url && !src ? <span className="spinner" /> : undefined} />
            <div className="yl-side">
            <div className="yl-kpis">
              <div className="yl-kpi yl-kpi--main">
                <small>Average yield</small>
                <strong className="num">{num(cur.stats.mean_t_ha, 2)} <span>t/ha</span></strong>
                {report.data?.expected_t_ha ? (
                  <em className={`num ${cur.stats.mean_t_ha >= report.data.expected_t_ha ? "is-up" : "is-down"}`}>
                    {pct((cur.stats.mean_t_ha / report.data.expected_t_ha - 1) * 100)} vs expected {num(report.data.expected_t_ha, 1)} t/ha
                  </em>
                ) : null}
              </div>
              <div className="yl-kpi"><small>Total harvest</small><strong className="num">{num(cur.stats.total_t, 0)} <span>t</span></strong></div>
              <div className="yl-kpi"><small>Range (P10–P90)</small><strong className="num">{num(cur.stats.p10_t_ha, 1)}–{num(cur.stats.p90_t_ha, 1)}</strong></div>
              <div className="yl-kpi"><small>Variability</small><strong className="num">{cur.stats.cv_pct != null ? `${num(cur.stats.cv_pct, 0)}%` : "—"}</strong></div>
            </div>
            <Cleaning s={cur.stats} />
            </div>
            </div>
          </div>

          <div className="yl-card">
            <div className="yl-title">
              <div><b>Yield by productivity zone</b><small>{report.data?.zone_map ? report.data.zone_map.name : "No zone map yet — build productivity zones to compare"}</small></div>
            </div>
            {report.loading && <Spinner />}
            {report.data && <ZoneBars r={report.data} fieldMean={cur.stats.mean_t_ha} />}
          </div>

          <div className="yl-card">
            <div className="yl-title">
              <div><b>Prescription &amp; trial result</b><small>Did the variable rate pay off?</small></div>
            </div>
            <Dropdown className="dd--block" icon={<FlaskConical size={14} />} label="Prescription applied this season" value={rxId} onChange={pickRx} options={rxOptions} />
            {!rxId && <p className="yl-hint">Pick the prescription you applied to see yield by rate and the strip-trial comparison (control vs variable rate).</p>}
            {rxId && report.data && <RateAndTrial r={report.data} />}
          </div>

          {rxId && (
            <div className="yl-card">
              <div className="yl-title">
                <div><b>Profitability</b></div>
              </div>
              <Profitability yieldId={cur.id} rxId={rxId} crop={cur.crop} onOpenRx={onOpenRx} />
            </div>
          )}
        </>
      )}

      {upload && <UploadModal field={field} seasons={seasons} onClose={() => setUpload(false)} onDone={(m) => { setUpload(false); setSel(m.id); maps.reload(); }} />}
    </div>
  );
}

function Cleaning({ s }: { s: YieldStats }) {
  const removed = Object.entries(s.removed).filter(([, v]) => v > 0);
  const total = s.points_raw - s.points_clean;
  return (
    <details className="yl-clean">
      <summary>
        <CheckCircle2 size={14} />
        <span><b className="num">{s.points_clean.toLocaleString()}</b> of {s.points_raw.toLocaleString()} points used · {num(s.coverage_pct, 0)}% of the field covered</span>
      </summary>
      <ul>
        {removed.map(([k, v]) => (
          <li key={k}><span>{REMOVED_LABEL[k] ?? k}</span><i style={{ width: `${Math.max(3, (v / Math.max(total, 1)) * 100)}%` }} /><b className="num">{v.toLocaleString()}</b></li>
        ))}
        {!removed.length && <li><span>No points removed</span></li>}
      </ul>
      <p>Cleaning: values ≤ 0 · points within 3 m of the edge or outside · speed outliers (stops, turns) · Tukey 3×IQR · spikes vs. the 30 m neighbourhood. Gridded at 10 m.</p>
    </details>
  );
}

function ZoneBars({ r, fieldMean }: { r: Report; fieldMean: number }) {
  if (!r.zones.length) return <p className="yl-hint">Build productivity zones for this field to see how each zone yielded.</p>;
  const max = Math.max(...r.zones.map((z) => z.mean_t_ha ?? 0), fieldMean) * 1.08;
  const n = r.zones.length;
  return (
    <div className="yl-bars">
      {[...r.zones].reverse().map((z) => (
        <div key={z.zone_class} className="yl-bar">
          <span className="yl-bar-name"><i style={{ background: zoneColor(z.zone_class, n) }} />{z.name}<small className="num">{num(z.area_ha, 1)} ha</small></span>
          <span className="yl-bar-track">
            <span className="yl-bar-fill" style={{ width: `${((z.mean_t_ha ?? 0) / max) * 100}%`, background: zoneColor(z.zone_class, n) }} />
            <span className="yl-bar-avg" style={{ insetInlineStart: `${(fieldMean / max) * 100}%` }} title={`Field average ${num(fieldMean, 2)} t/ha`} />
          </span>
          <span className="yl-bar-val num"><b>{num(z.mean_t_ha, 2)}</b>
            {z.vs_field_pct != null && <small className={Math.round(z.vs_field_pct) > 0 ? "is-up" : Math.round(z.vs_field_pct) < 0 ? "is-down" : ""}>{pct(z.vs_field_pct)}</small>}
          </span>
        </div>
      ))}
      <p className="yl-legend"><span className="yl-avgmark" /> field average {num(fieldMean, 2)} t/ha</p>
    </div>
  );
}

function RateAndTrial({ r }: { r: Report }) {
  const t = r.trial;
  return (
    <>
      {r.rates.length > 0 && (
        <div className="table-wrap">
          <table className="table yl-table">
            <thead><tr><th>Zone</th><th className="num">Rate, {r.product?.unit}</th><th className="num">Yield, t/ha</th><th className="num">Rate vs standard</th></tr></thead>
            <tbody>
              {r.rates.map((x) => (
                <tr key={x.zone_class}>
                  <td>Zone {x.zone_class}</td>
                  <td className="num">{x.rate.toLocaleString()}</td>
                  <td className="num"><b>{num(x.mean_t_ha, 2)}</b></td>
                  <td className="num">{r.product?.standard_rate ? pct((x.rate / r.product.standard_rate - 1) * 100) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t ? (
        <div className={`yl-trial ${t.diff_t_ha >= 0 ? "is-win" : "is-loss"}`}>
          <div className="yl-trial-head">
            <FlaskConical size={16} />
            <b>Strip trial</b>
            {!t.reliable && <span className="yl-warn"><AlertTriangle size={12} /> few yield cells in the strips — treat as indicative</span>}
          </div>
          <div className="yl-trial-grid">
            <div><small>Control ({r.product?.standard_rate?.toLocaleString() ?? "flat rate"})</small><strong className="num">{num(t.control_t_ha, 2)}</strong><em>t/ha · {num(t.control_ha, 1)} ha</em></div>
            <div><small>Variable rate</small><strong className="num">{num(t.vra_t_ha, 2)}</strong><em>t/ha · {num(t.vra_ha, 1)} ha</em></div>
            <div className="yl-trial-diff"><small>Difference</small><strong className="num">{t.diff_t_ha >= 0 ? "+" : ""}{num(t.diff_t_ha, 2)}</strong><em className="num">t/ha {t.diff_pct != null ? `(${pct(t.diff_pct, 1)})` : ""}</em></div>
          </div>
          {t.per_zone.length > 0 && (
            <div className="yl-trial-zones">
              {t.per_zone.map((z) => (
                <span key={z.zone_class} className={z.diff_t_ha >= 0 ? "is-up" : "is-down"}>Zone {z.zone_class}: <b className="num">{z.diff_t_ha >= 0 ? "+" : ""}{num(z.diff_t_ha, 2)}</b> t/ha</span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="yl-hint">This prescription has no trial strips. Turn on "Trial" in the VRA map next season to measure the effect against a control.</p>
      )}
    </>
  );
}

type Preview = {
  n_points: number; columns: { name: string; min: number | null; max: number | null; median: number | null; valid: number }[];
  yield_column: string | null; unit: string; speed_column: string | null; moisture_column: string | null; inside_pct: number; warning?: string;
};

function UploadModal({ field, seasons, onClose, onDone }: { field: FieldT; seasons: Season[]; onClose: () => void; onDone: (m: YieldMapT) => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"preview" | "upload" | null>(null);
  const [col, setCol] = useState("");
  const [unit, setUnit] = useState("t/ha");
  const [speed, setSpeed] = useState("");
  const latestSeason = useMemo(() => [...seasons].sort((a, b) => b.end_date.localeCompare(a.end_date))[0], [seasons]);
  const [season, setSeason] = useState(latestSeason?.id ?? "");
  const seasonCrop = field.crops.find((c) => c.season_id === season);
  const [crop, setCrop] = useState(seasonCrop?.crop ?? "");
  const [harvest, setHarvest] = useState(seasonCrop?.harvest_date ?? "");
  const [name, setName] = useState("");
  const drop = useRef<HTMLLabelElement>(null);

  useEffect(() => { const c = field.crops.find((x) => x.season_id === season); if (c) { setCrop(c.crop); if (c.harvest_date) setHarvest(c.harvest_date); } }, [season, field.crops]);

  const pick = async (f: File) => {
    setFile(f);
    setPv(null);
    setBusy("preview");
    try {
      const form = new FormData();
      form.append("file", f);
      const p = await api<Preview>(`/fields/${field.id}/yield-maps/preview`, { form });
      setPv(p);
      setCol(p.yield_column ?? p.columns[0]?.name ?? "");
      setUnit(p.unit);
      setSpeed(p.speed_column ?? "");
    } catch (e) { toast(errorMessage(e), true); setFile(null); }
    finally { setBusy(null); }
  };
  const submit = async () => {
    if (!file || !col) return;
    setBusy("upload");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("yield_column", col);
      form.append("unit", unit);
      if (speed) form.append("speed_column", speed);
      if (crop) form.append("crop", crop);
      if (harvest) form.append("harvested_on", harvest);
      if (season) form.append("season_id", season);
      form.append("name", name || `${crop || "Yield"} ${harvest ? new Date(harvest).getFullYear() : ""}`.trim());
      const m = await api<YieldMapT>(`/fields/${field.id}/yield-maps`, { form });
      toast(`Yield map ready — ${num(m.stats.mean_t_ha, 2)} t/ha average`);
      onDone(m);
    } catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(null); }
  };
  const c = pv?.columns.find((x) => x.name === col);
  const numericCols = pv?.columns.filter((x) => x.valid > 0) ?? [];
  return (
    <Modal title="Upload yield data" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy === "upload"} disabled={!pv || !col} onClick={submit}>Build yield map</Button></>}>
      <div className="yu">
        {!file ? (
          <label ref={drop} className="yu-drop" onDragOver={(e) => { e.preventDefault(); drop.current?.classList.add("is-over"); }}
            onDragLeave={() => drop.current?.classList.remove("is-over")}
            onDrop={(e) => { e.preventDefault(); drop.current?.classList.remove("is-over"); const f = e.dataTransfer.files[0]; if (f) void pick(f); }}>
            <FileUp size={26} />
            <b>Drop the yield-monitor file here</b>
            <span>Zipped Shapefile (.zip with .shp/.dbf/.shx), GeoJSON or CSV with latitude/longitude</span>
            <input type="file" accept=".zip,.geojson,.json,.csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); }} />
          </label>
        ) : (
          <div className="yu-file">
            <FileUp size={16} /><span className="truncate">{file.name}</span>
            {busy === "preview" ? <span className="spinner" /> : pv && <small className="num">{pv.n_points.toLocaleString()} points · {num(pv.inside_pct, 0)}% inside the field</small>}
            <button type="button" aria-label="Choose another file" onClick={() => { setFile(null); setPv(null); }}><X size={14} /></button>
          </div>
        )}
        {pv?.warning && <div className="nt-offline"><AlertTriangle size={15} /><span>{pv.warning}</span></div>}
        {pv && (
          <>
            <div className="yu-grid">
              <label><span>Yield column</span>
                <select className="select" value={col} onChange={(e) => setCol(e.target.value)}>
                  {numericCols.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                </select>
                {c && <small className="num">median {num(c.median, 2)} · {num(c.min, 1)}–{num(c.max, 1)}</small>}
              </label>
              <label><span>Unit of that column</span>
                <select className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="t/ha">t/ha</option><option value="kg/ha">kg/ha</option><option value="bu/ac">bu/ac</option><option value="t/ac">t/ac</option>
                </select>
              </label>
              <label><span>Speed column (removes stops &amp; turns)</span>
                <select className="select" value={speed} onChange={(e) => setSpeed(e.target.value)}>
                  <option value="">None</option>
                  {numericCols.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                </select>
              </label>
              <label><span>Season</span>
                <select className="select" value={season} onChange={(e) => setSeason(e.target.value)}>
                  <option value="">—</option>
                  {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label><span>Crop</span><input className="input" value={crop} onChange={(e) => setCrop(e.target.value)} placeholder="e.g. Wheat" /></label>
              <label><span>Harvest date</span><DateInput value={harvest ?? ""} onChange={(v) => setHarvest(v)} aria-label="Harvest date" /></label>
            </div>
            <label className="yu-name"><span>Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${crop || "Yield"} ${harvest ? new Date(harvest).getFullYear() : ""}`} /></label>
            {season && <p className="yl-hint">The cleaned field average will be saved as this season's measured yield.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
