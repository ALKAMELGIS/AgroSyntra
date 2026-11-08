import { Database, FileUp, Globe, KeyRound, Layers3, Link2, Map as MapIcon, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Modal, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { addLayers, type GisField, type GisLayer, SOURCE_LABEL } from "./store";

type FileLayer = { name: string; geometry_type: string; count: number; fields: GisField[]; sample: Record<string, unknown>[]; is_table?: boolean;
  id_field?: string; columns?: { lon: string | null; lat: string | null; wkt: string | null; sheet: string } };
type Inspect = { source_type: string; layers: FileLayer[] };
type SvcLayer = { id: string; name: string; kind: "vector" | "table" | "raster"; geometry_type: string; fields: GisField[] };
type SvcInspect = { source_type: string; title: string; url: string; layers: SvcLayer[] };

const ACCEPT = ".geojson,.json,.kml,.kmz,.zip,.gpkg,.xlsx,.xlsm,.csv,.txt";
const LONG = AbortSignal.timeout ? () => AbortSignal.timeout(180_000) : () => undefined;
const GEOM: Record<string, string> = { Point: "Points", LineString: "Lines", Polygon: "Polygons", mixed: "Mixed geometry", "": "No geometry" };

/** Add data to the map from a file (GeoJSON, KML/KMZ, Shapefile, File Geodatabase, GeoPackage, Excel, CSV) or a
 *  service address (ArcGIS REST / ArcGIS Online, WFS, WMS, WMTS): see what it holds, pick layers, add. */
export function AddDataDialog({ onClose, onAdded }: { onClose: () => void; onAdded?: (made: GisLayer[]) => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"file" | "url" | "olm">("file");
  const [olm, setOlm] = useState<OlmCatalog | null>(null);
  const [olmSel, setOlmSel] = useState<Record<string, { depth?: string; year?: number; month?: string }>>({});
  useEffect(() => {
    if (tab !== "olm" || olm) return;
    api<OlmCatalog>("/openlandmap/layers").then(setOlm).catch((e) => setErr((e as Error).message));
  }, [tab, olm]);
  const [file, setFile] = useState<File | null>(null);
  const [ins, setIns] = useState<Inspect | null>(null);
  const [opts, setOpts] = useState<{ lon_field?: string; lat_field?: string; wkt_field?: string }>({});
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [svc, setSvc] = useState<SvcInspect | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const inspectFile = async (f: File, o = opts) => {
    setFile(f); setErr(""); setBusy(true); setIns(null);
    const form = new FormData();
    form.append("file", f);
    form.append("options", JSON.stringify(o));
    try {
      const r = await api<Inspect>("/gis/inspect/file", { form, signal: LONG() });
      setIns(r);
      setPicked(new Set(r.layers.map((x) => x.name)));
      setOpen(r.layers[0]?.name ?? null);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const inspectUrl = async () => {
    setErr(""); setBusy(true); setSvc(null);
    try {
      const r = await api<SvcInspect>("/gis/inspect/url", { body: { url: url.trim(), kind: kind || null, token: token || null }, signal: LONG() });
      setSvc(r);
      setPicked(new Set(r.layers.length === 1 ? [String(r.layers[0].id)] : []));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const add = async () => {
    setErr(""); setBusy(true);
    try {
      let made: GisLayer[];
      if (tab === "olm") {
        made = [];
        for (const k of picked) made.push(await api<GisLayer>("/gis/layers/openlandmap", { body: { layer: k, ...(olmSel[k] ?? {}) } }));
      } else if (tab === "file" && file) {
        const form = new FormData();
        form.append("file", file);
        form.append("layers", JSON.stringify([...picked]));
        form.append("options", JSON.stringify(opts));
        made = await api<GisLayer[]>("/gis/layers/file", { form, signal: LONG() });
      } else {
        made = await api<GisLayer[]>("/gis/layers/url", { body: { url: url.trim(), kind: svc?.source_type ?? (kind || null), token: token || null, layer_ids: [...picked] }, signal: LONG() });
      }
      await addLayers(made);
      toast(`${made.length} layer${made.length === 1 ? "" : "s"} added`);
      onAdded?.(made);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const tabular = ins && (ins.source_type === "xlsx" || ins.source_type === "csv");
  const cols = ins?.layers.find((x) => x.name === open)?.fields.map((f) => f.name) ?? ins?.layers[0]?.fields.map((f) => f.name) ?? [];

  return (
    <Modal wide title="Add data" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy && (!!ins || !!svc)} disabled={!picked.size || busy} onClick={() => void add()}>
        Add {picked.size > 1 ? `${picked.size} layers` : "layer"}</Button></>}>
      <div className="gd-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "file"} onClick={() => { setTab("file"); setPicked(new Set(ins?.layers.map((x) => x.name) ?? [])); setErr(""); }}><FileUp size={14} /> File</button>
        <button type="button" role="tab" aria-selected={tab === "url"} onClick={() => { setTab("url"); setPicked(new Set()); setErr(""); }}><Globe size={14} /> Service URL</button>
        <button type="button" role="tab" aria-selected={tab === "olm"} onClick={() => { setTab("olm"); setPicked(new Set()); setErr(""); }}><Layers3 size={14} /> OpenLandMap</button>
      </div>
      {err && <div className="alert alert-error" role="alert">{err}</div>}
      {tab === "olm" ? (
        <OlmPicker cat={olm} picked={picked} toggle={toggle} sel={olmSel} setSel={(k, v) => setOlmSel((x) => ({ ...x, [k]: { ...x[k], ...v } }))} />
      ) : tab === "file" ? (
        <>
          <label className={`dropzone ${file ? "has-file" : ""}`} onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void inspectFile(f); }}>
            <input type="file" accept={ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; if (f) void inspectFile(f); }} />
            <span>{busy && !ins ? <><span className="spinner" /> Reading {file?.name}…</> : file ? file.name : "Choose a file or drop it here"}</span>
          </label>
          <p className="gd-hint">GeoJSON · KML / KMZ · Shapefile (.zip) · File Geodatabase (.gdb zipped) · GeoPackage · Excel (.xlsx) · CSV. Every attribute and the original feature ids are kept; any projection is shown in WGS 84.</p>
          {tabular && (
            <div className="ad-map">
              <span className="gd-label">Coordinates from columns</span>
              {(["lon_field", "lat_field", "wkt_field"] as const).map((k) => (
                <label key={k}><span>{k === "lon_field" ? "Longitude / X" : k === "lat_field" ? "Latitude / Y" : "WKT geometry"}</span>
                  <select className="input" value={opts[k] ?? (k === "lon_field" ? ins?.layers[0]?.columns?.lon : k === "lat_field" ? ins?.layers[0]?.columns?.lat : ins?.layers[0]?.columns?.wkt) ?? ""}
                    onChange={(e) => { const o = { ...opts, [k]: e.target.value || undefined }; setOpts(o); if (file) void inspectFile(file, o); }}>
                    <option value="">{k === "wkt_field" ? "None" : "None (table only)"}</option>
                    {cols.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
              ))}
              <p className="gd-hint">Without coordinates a sheet is added as a table: its rows can be read, filtered and exported, and linked to features later.</p>
            </div>
          )}
          {ins && <LayerList items={ins.layers.map((x) => ({ id: x.name, name: x.name, kind: x.is_table ? "table" : "vector", geometry_type: x.geometry_type, count: x.count, fields: x.fields, sample: x.sample }))}
            source={SOURCE_LABEL[ins.source_type] ?? ins.source_type} picked={picked} toggle={toggle} open={open} setOpen={setOpen} />}
        </>
      ) : (
        <>
          <div className="ad-url">
            <label className="ad-url-input"><Link2 size={15} aria-hidden />
              <input className="input" value={url} placeholder="https://…/FeatureServer · …/MapServer · …?service=WFS · WMS · WMTS" aria-label="Service URL"
                onChange={(e) => { setUrl(e.target.value); setSvc(null); }} onKeyDown={(e) => { if (e.key === "Enter" && url.trim()) void inspectUrl(); }} />
            </label>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Service type">
              <option value="">Detect</option><option value="arcgis">ArcGIS REST / Online</option><option value="wfs">OGC WFS</option><option value="wms">OGC WMS</option><option value="wmts">OGC WMTS</option>
            </select>
            <Button variant="primary" loading={busy && !svc} disabled={url.trim().length < 8} onClick={() => void inspectUrl()}>Connect</Button>
          </div>
          <button type="button" className="gd-link" onClick={() => setShowToken((v) => !v)}><KeyRound size={13} /> {showToken ? "Hide access token" : "Secured service? Add an access token"}</button>
          {showToken && <input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ArcGIS token" aria-label="Access token" />}
          {!svc && <p className="gd-hint">ArcGIS Online items (arcgis.com/home/item.html?id=…), FeatureServer / MapServer services or one of their layers; OGC WFS (features), WMS and WMTS (map images).</p>}
          {svc && <LayerList items={svc.layers.map((x) => ({ id: String(x.id), name: x.name, kind: x.kind, geometry_type: x.geometry_type, fields: x.fields }))}
            source={`${SOURCE_LABEL[svc.source_type] ?? svc.source_type} · ${svc.title}`} picked={picked} toggle={toggle} open={open} setOpen={setOpen} />}
        </>
      )}
    </Modal>
  );
}

function LayerList({ items, source, picked, toggle, open, setOpen }: {
  items: { id: string; name: string; kind: string; geometry_type: string; count?: number; fields: GisField[]; sample?: Record<string, unknown>[] }[];
  source: string; picked: Set<string>; toggle: (id: string) => void; open: string | null; setOpen: (id: string | null) => void;
}) {
  return (
    <div className="ad-layers">
      <div className="ad-layers-head"><b>{source}</b><span>{items.length} layer{items.length === 1 ? "" : "s"}</span></div>
      <ul>
        {items.map((x) => (
          <li key={x.id} className={picked.has(x.id) ? "is-on" : undefined}>
            <label className="ad-layer">
              <input type="checkbox" checked={picked.has(x.id)} onChange={() => toggle(x.id)} />
              <span className="ad-ico" aria-hidden>{x.kind === "raster" ? <MapIcon size={15} /> : x.kind === "table" ? <Table2 size={15} /> : <Database size={15} />}</span>
              <span className="ad-name">{x.name}
                <small>{x.kind === "raster" ? "Map image" : x.kind === "table" ? "Table" : GEOM[x.geometry_type] ?? x.geometry_type}
                  {x.count != null ? ` · ${x.count.toLocaleString()} ${x.kind === "table" ? "rows" : "features"}` : ""}{x.fields.length ? ` · ${x.fields.length} fields` : ""}</small></span>
            </label>
            {(x.fields.length > 0) && <button type="button" className="gd-link" onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? "Hide fields" : "Fields"}</button>}
            {open === x.id && x.fields.length > 0 && (
              <div className="ad-preview">
                <table>
                  <thead><tr>{x.fields.slice(0, 12).map((f) => <th key={f.name}>{f.alias || f.name}<small>{f.type}</small></th>)}</tr></thead>
                  <tbody>{(x.sample ?? []).map((r, i) => <tr key={i}>{x.fields.slice(0, 12).map((f) => <td key={f.name}>{r?.[f.name] == null ? "—" : String(r[f.name])}</td>)}</tr>)}</tbody>
                </table>
                {x.fields.length > 12 && <p className="gd-hint">+ {x.fields.length - 12} more fields</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

type OlmLayer = { key: string; title: string; title_ar: string; kind: "continuous" | "class"; unit: string | null; resolution: string; depths: string[];
  years: number[]; months: string[]; license: string; doi: string | null; legend: { kind: string; ramp?: string[]; range?: [number, number]; classes?: { value: number; label: string; color: string }[] } };
type OlmCatalog = { layers: OlmLayer[]; attribution: string };
const DEPTH = (d: string) => d.replace(/^b(\d+)cm$/, "$1 cm");
const MONTH: Record<string, string> = { jan: "Jan", feb: "Feb", mar: "Mar", apr: "Apr", may: "May", jun: "Jun", jul: "Jul", aug: "Aug", sep: "Sep", oct: "Oct", nov: "Nov", dec: "Dec" };

/** OpenLandMap open global layers: soil properties by depth, texture, land cover by year, terrain, rainfall. */
function OlmPicker({ cat, picked, toggle, sel, setSel }: {
  cat: OlmCatalog | null; picked: Set<string>; toggle: (id: string) => void;
  sel: Record<string, { depth?: string; year?: number; month?: string }>; setSel: (k: string, v: { depth?: string; year?: number; month?: string }) => void;
}) {
  if (!cat) return <div className="ad-olm-wait"><span className="spinner" /> Reading the OpenLandMap catalogue…</div>;
  return (
    <>
      <p className="gd-hint">Open global maps from OpenLandMap (OpenGeoHub): soil at 250 m by depth, land cover at 30 m by year, terrain and climate. Drawn on the map from the official files; values are model predictions — confirm with soil samples.</p>
      <ul className="ad-olm">
        {cat.layers.map((l) => {
          const s = sel[l.key] ?? {};
          const on = picked.has(l.key);
          return (
            <li key={l.key} className={on ? "is-on" : undefined}>
              <label className="ad-layer">
                <input type="checkbox" checked={on} onChange={() => toggle(l.key)} />
                <span className="ad-olm-sw" aria-hidden style={{ background: l.legend.kind === "continuous" ? `linear-gradient(135deg, ${(l.legend.ramp ?? []).join(", ")})`
                  : `conic-gradient(${(l.legend.classes ?? []).slice(0, 6).map((c) => c.color).join(", ")})` }} />
                <span className="ad-name">{l.title}<small data-no-i18n>{l.resolution}{l.unit ? ` · ${l.unit}` : l.kind === "class" ? " · classes" : ""} · {l.license}</small></span>
              </label>
              <span className="ad-olm-opts">
                {l.depths.length > 0 && (
                  <select className="input" aria-label={`Depth for ${l.title}`} value={s.depth ?? l.depths[0]} onChange={(e) => setSel(l.key, { depth: e.target.value })}>
                    {l.depths.map((d) => <option key={d} value={d}>{DEPTH(d)}</option>)}
                  </select>
                )}
                {l.years.length > 0 && (
                  <select className="input" aria-label={`Year for ${l.title}`} value={s.year ?? l.years[l.years.length - 1]} onChange={(e) => setSel(l.key, { year: Number(e.target.value) })}>
                    {[...l.years].reverse().map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                )}
                {l.months.length > 0 && (
                  <select className="input" aria-label={`Month for ${l.title}`} value={s.month ?? l.months[0]} onChange={(e) => setSel(l.key, { month: e.target.value })}>
                    {l.months.map((m) => <option key={m} value={m}>{MONTH[m] ?? m}</option>)}
                  </select>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="gd-hint" data-no-i18n>{cat.attribution} · CC-BY-SA 4.0 / CC-BY 4.0</p>
    </>
  );
}
