import { Layers3,
  ArrowDown, ArrowUp, ChevronRight, Copy, Download, Eye, EyeOff, Filter, Info, MoreVertical, Palette, Pencil, Plus, RefreshCw, Shapes,
  SlidersHorizontal, Table2, Trash2, Type, ZoomIn,
} from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "@/design-system/components";
import { API_BASE, authHeaders } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { AttributeTable } from "./AttributeTable";
import { type GisLayer, deleteLayer, duplicateLayer, moveLayer, patchLayer, refreshLayer, SOURCE_LABEL, useGisLayers } from "./store";
import "./gis-layers.css";
const FilterDialog = lazy(() => import("./GisDialogs").then((m) => ({ default: m.FilterDialog })));
const PropertiesDialog = lazy(() => import("./GisDialogs").then((m) => ({ default: m.PropertiesDialog })));
const StyleDialog = lazy(() => import("./GisDialogs").then((m) => ({ default: m.StyleDialog })));
const AddDataDialog = lazy(() => import("./AddDataDialog").then((m) => ({ default: m.AddDataDialog })));

export type Dialog =
  | { kind: "style"; id: string; section: "color" | "symbol" | "transparency" }
  | { kind: "props"; id: string; tab: "general" | "fields" | "edit" }
  | { kind: "filter"; id: string }
  | { kind: "table"; id: string }
  | { kind: "add" };

/** The organisation's data layers in the map's Layers panel: each with its own ⋮ menu of layer options. */
export function GisLayersPanel({ onZoom }: { onZoom: (bbox: [number, number, number, number]) => void }) {
  const { layers, loading, error } = useGisLayers();
  const { can } = useAuth();
  const write = can("fields:write");
  const setDialog = openGisDialog;
  const [menu, setMenu] = useState<{ id: string; at: DOMRect } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  return (
    <div className="gl-panel">
      <div className="gl-head">
        <p className="gis-basemap-heading">Your data</p>
        {write && <button type="button" className="gl-add" onClick={() => setDialog({ kind: "add" })} aria-label="Add data"
          title="Add data: KML, Shapefile, File Geodatabase, Excel, ArcGIS, WFS / WMS / WMTS"><Plus size={15} /></button>}
      </div>
      {error && <p className="gl-empty">{error}</p>}
      {!layers && loading && <p className="gl-empty"><span className="spinner" /></p>}
      <ul className="gl-list">
        {(layers ?? []).map((l, i) => (
          <li key={l.id} className={`gl-row${l.visible ? "" : " is-off"}`}>
            <button type="button" className="gis-layer-eye" aria-pressed={l.visible} aria-label={`${l.visible ? "Hide" : "Show"} ${l.name}`}
              disabled={l.kind === "table"} title={l.kind === "table" ? "A table has no geometry to draw" : undefined}
              onClick={() => void patchLayer(l.id, { visible: !l.visible })}>
              {l.visible && l.kind !== "table" ? <Eye size={15} /> : <EyeOff size={15} />}
            </button>
            <LayerSwatch l={l} />
            {renaming === l.id ? (
              <RenameInput l={l} done={() => setRenaming(null)} />
            ) : (
              <span className="gl-name" title={`${l.name} · ${SOURCE_LABEL[l.source_type] ?? l.source_type}`} onDoubleClick={() => write && setRenaming(l.id)}>
                {l.name}
                <small>{l.kind === "raster" ? (SOURCE_LABEL[l.source_type] ?? "Map") : `${l.feature_count.toLocaleString()} ${l.kind === "table" ? "rows" : "features"}`}
                  {l.filter?.rules?.length ? " · filtered" : ""}</small>
                {(l.source_type === "openlandmap" || l.source_type === "sentinel2") && l.visible && <OlmLegend l={l} />}
              </span>
            )}
            <div className="gl-more">
              <button type="button" className="gl-more-btn" aria-label={`Options for ${l.name}`} aria-haspopup="menu" aria-expanded={menu?.id === l.id}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => setMenu(menu?.id === l.id ? null : { id: l.id, at: e.currentTarget.getBoundingClientRect() })}><MoreVertical size={16} /></button>
              {menu?.id === l.id && (
                <LayerMenu l={l} at={menu.at} first={i === 0} last={i === (layers?.length ?? 1) - 1} write={write} close={() => setMenu(null)}
                  onRename={() => setRenaming(l.id)} onDialog={setDialog} onZoom={onZoom} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Legend = { kind: "continuous"; unit: string; range: [number, number]; ramp: string[] } | { kind: "class"; classes: { value: number; label: string; color: string }[] };

/** Legend of an OpenLandMap layer: a colour ramp with its range, or its classes. */
function OlmLegend({ l }: { l: GisLayer }) {
  const lg = (l.meta as { legend?: Legend }).legend;
  if (!lg) return null;
  if (lg.kind === "continuous") return (
    <span className="gl-legend" data-no-i18n>
      <i className="gl-ramp" style={{ background: `linear-gradient(90deg, ${lg.ramp.join(", ")})` }} />
      <span className="gl-ramp-l"><em>{lg.range[0]}</em><em>{lg.unit}</em><em>{lg.range[1]}</em></span>
    </span>
  );
  const chip = (c: { value: number; label: string; color: string }) => <span key={c.value}><i style={{ background: c.color }} />{c.label}</span>;
  if (lg.classes.length <= 6) return <span className="gl-legend gl-legend--cls">{lg.classes.map(chip)}</span>;
  return (
    <details className="gl-legend gl-legend-more" onClick={(e) => e.stopPropagation()}>
      <summary><span className="gl-legend--cls">{lg.classes.slice(0, 4).map(chip)}</span><em>Legend ({lg.classes.length})</em></summary>
      <span className="gl-legend--cls gl-legend-all">{lg.classes.map(chip)}</span>
    </details>
  );
}

function LayerSwatch({ l }: { l: GisLayer }) {
  const c = l.style?.color || "#2E90FA";
  if (l.source_type === "openlandmap" || l.source_type === "sentinel2") return <i className="gl-sw gl-sw--olm" aria-hidden><Layers3 size={12} /></i>;
  if (l.kind === "raster") return <i className="gl-sw gl-sw--raster" aria-hidden />;
  if (l.kind === "table") return <i className="gl-sw gl-sw--table" aria-hidden><Table2 size={12} /></i>;
  if (l.geometry_type === "Point") return <i className={`gl-sw gl-sym gl-sym--${l.style?.symbol || "circle"}`} style={{ color: c }} aria-hidden />;
  if (l.geometry_type === "LineString") return <i className="gl-sw gl-sw--line" style={{ background: c }} aria-hidden />;
  return <i className="gl-sw" style={{ background: `color-mix(in srgb, ${c} 45%, transparent)`, borderColor: c }} aria-hidden />;
}

function RenameInput({ l, done }: { l: GisLayer; done: () => void }) {
  const [v, setV] = useState(l.name);
  const toast = useToast();
  const save = () => {
    const name = v.trim();
    if (name && name !== l.name) patchLayer(l.id, { name }).catch((e) => toast((e as Error).message, true));
    done();
  };
  return <input className="gl-rename" autoFocus value={v} aria-label="Layer name" maxLength={200} onChange={(e) => setV(e.target.value)}
    onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); done(); } }} />;
}

const EXPORTS = [["geojson", "GeoJSON"], ["kml", "KML"], ["shp", "Shapefile (.zip)"], ["gpkg", "GeoPackage"], ["csv", "CSV"], ["xlsx", "Excel"]] as const;

function LayerMenu({ l, at, first, last, write, close, onRename, onDialog, onZoom }: {
  l: GisLayer; at: DOMRect; first: boolean; last: boolean; write: boolean; close: () => void; onRename: () => void; onDialog: (d: Dialog) => void;
  onZoom: (bbox: [number, number, number, number]) => void;
}) {
  const toast = useToast();
  const ref = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<"export" | "delete" | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: at.bottom + 4, left: Math.max(8, at.right - 232) });
  useEffect(() => {
    const out = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc, true);
    // stay on screen: open upwards near the bottom, keep inside the window horizontally (the panel scrolls, so the menu floats)
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      const top = r.height + at.bottom + 4 > window.innerHeight - 8 ? Math.max(8, at.top - r.height - 4) : at.bottom + 4;
      const left = Math.min(Math.max(8, at.right - r.width), window.innerWidth - r.width - 8);
      setPos({ top, left });
    }
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", esc, true); };
  }, [close]);
  const vector = l.kind === "vector", raster = l.kind === "raster";
  const run = (fn: () => unknown) => { close(); Promise.resolve(fn()).catch((e) => toast((e as Error).message, true)); };
  const exportAs = async (fmt: string, label: string) => {
    const r = await fetch(`${API_BASE}/api/v1/gis/layers/${l.id}/export?format=${fmt}`, { headers: authHeaders() });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail?.message ?? `Export failed (${r.status})`);
    const name = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? `${l.name}.${fmt}`;
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`${l.name} exported as ${label}`);
  };
  const Item = ({ icon, label, onClick, disabled, danger, hint }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean; hint?: string }) => (
    <button type="button" role="menuitem" className={danger ? "is-danger" : undefined} disabled={disabled} title={hint} onClick={onClick}>{icon}<span>{label}</span></button>
  );
  return createPortal(
    <div ref={ref} className="gl-menu" data-keep-layer-panel role="menu" aria-label={`${l.name} options`} style={{ top: pos.top, left: pos.left }}
      onMouseDown={(e) => e.stopPropagation()}>
      {sub === "delete" ? (
        <div className="gl-confirm">
          <p>Delete <b>{l.name}</b> and its {l.feature_count.toLocaleString()} features? This cannot be undone.</p>
          <div><button type="button" onClick={() => setSub(null)}>Cancel</button>
            <button type="button" className="is-danger" onClick={() => run(() => deleteLayer(l.id))}>Delete</button></div>
        </div>
      ) : sub === "export" ? (
        <>
          <button type="button" className="gl-back" onClick={() => setSub(null)}><ChevronRight size={14} className="flip" /> Export layer</button>
          {EXPORTS.map(([f, label]) => <Item key={f} icon={<Download size={14} />} label={label} onClick={() => run(() => exportAs(f, label))}
            disabled={(f === "shp" || f === "gpkg" || f === "kml" || f === "geojson") && l.kind === "table" && f !== "geojson"} />)}
        </>
      ) : (
        <>
          {write && <Item icon={<Type size={14} />} label="Rename" onClick={() => { close(); onRename(); }} />}
          {write && !raster && <Item icon={<Palette size={14} />} label="Change color" disabled={!vector} onClick={() => { close(); onDialog({ kind: "style", id: l.id, section: "color" }); }} />}
          {write && !raster && <Item icon={<Shapes size={14} />} label="Change symbol" disabled={!vector} hint={l.geometry_type !== "Point" ? "Line width and outline for lines and areas" : undefined}
            onClick={() => { close(); onDialog({ kind: "style", id: l.id, section: "symbol" }); }} />}
          {write && <Item icon={<SlidersHorizontal size={14} />} label="Transparency" disabled={l.kind === "table"} onClick={() => { close(); onDialog({ kind: "style", id: l.id, section: "transparency" }); }} />}
          {write && <Item icon={<Pencil size={14} />} label="Edit layer" onClick={() => { close(); onDialog({ kind: "props", id: l.id, tab: "edit" }); }} />}
          {write && <Item icon={<Copy size={14} />} label="Duplicate layer" onClick={() => run(() => duplicateLayer(l.id))} />}
          <Item icon={l.visible ? <EyeOff size={14} /> : <Eye size={14} />} label={l.visible ? "Hide layer" : "Show layer"} disabled={l.kind === "table"}
            onClick={() => run(() => patchLayer(l.id, { visible: !l.visible }))} />
          <hr />
          <Item icon={<Info size={14} />} label="Layer properties" onClick={() => { close(); onDialog({ kind: "props", id: l.id, tab: "general" }); }} />
          <Item icon={<Table2 size={14} />} label="Attribute table" disabled={raster} onClick={() => { close(); onDialog({ kind: "table", id: l.id }); }} />
          <Item icon={<Filter size={14} />} label={l.filter?.rules?.length ? `Filter (${l.filter.rules.length})` : "Filter"} disabled={raster}
            onClick={() => { close(); onDialog({ kind: "filter", id: l.id }); }} />
          <button type="button" role="menuitem" disabled={raster} onClick={() => setSub("export")}><Download size={14} /><span>Export layer</span><ChevronRight size={14} className="gl-chev" /></button>
          {l.refreshable && write && <Item icon={<RefreshCw size={14} />} label="Update from source" onClick={() => run(async () => {
            const r = await refreshLayer(l.id);
            toast(`${l.name}: ${r.updated} updated, ${r.added} added, ${r.removed} removed`);
          })} />}
          <hr />
          {write && <Item icon={<ArrowUp size={14} />} label="Move up" disabled={first} onClick={() => run(() => moveLayer(l.id, -1))} />}
          {write && <Item icon={<ArrowDown size={14} />} label="Move down" disabled={last} onClick={() => run(() => moveLayer(l.id, 1))} />}
          <Item icon={<ZoomIn size={14} />} label="Zoom to layer" disabled={!l.bbox} onClick={() => { close(); if (l.bbox) onZoom(l.bbox); }} />
          {write && <><hr /><Item icon={<Trash2 size={14} />} label="Delete layer" danger onClick={() => setSub("delete")} /></>}
        </>
      )}
    </div>,
    document.body,
  );
}

/* dialogs live outside the layers panel (which closes when the map is clicked): one host in the page */
let current: Dialog | null = null;
const listeners = new Set<() => void>();
export function openGisDialog(d: Dialog | null) { current = d; listeners.forEach((f) => f()); }

export function GisDialogsHost({ onZoom }: { onZoom: (bbox: [number, number, number, number]) => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  const { layers } = useGisLayers();
  const { can } = useAuth();
  const write = can("fields:write");
  const dialog = current;
  if (!dialog) return null;
  const close = () => openGisDialog(null);
  const d = "id" in dialog ? layers?.find((l) => l.id === dialog.id) ?? null : null;
  return (
    <div data-keep-layer-panel>
      {dialog.kind === "add" && <Suspense fallback={null}><AddDataDialog onClose={close} onAdded={(made) => { const b = made.find((m) => m.bbox)?.bbox; if (b) onZoom(b); }} /></Suspense>}
      {dialog.kind === "style" && d && <Suspense fallback={null}><StyleDialog layer={d} section={dialog.section} onClose={close} /></Suspense>}
      {dialog.kind === "props" && d && <Suspense fallback={null}><PropertiesDialog layer={d} tab={dialog.tab} canWrite={write} onClose={close} /></Suspense>}
      {dialog.kind === "filter" && d && <Suspense fallback={null}><FilterDialog layer={d} onClose={close} /></Suspense>}
      {dialog.kind === "table" && d && <AttributeTable layer={d} canWrite={write} onZoom={onZoom} onClose={close} />}
    </div>
  );
}
