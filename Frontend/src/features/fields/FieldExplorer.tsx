import { ValueRamp } from "./ValueRamp";
import { INDEX_INFO, type FieldIndex } from "./indices";
import type { FieldView } from "./fieldView";
import { currentCrop } from "./crops";
import { Check, ChevronDown, Eye, EyeOff, Filter, MoreVertical, ChevronLeft, ChevronRight, Pencil, PenLine, Plus, Repeat2, Search, Star, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceModes } from "@/features/fields/WorkspaceModes";
import { Button, Empty, Spinner } from "@/design-system/components";
import type { Farm, FieldGroup, FieldT } from "@/lib/api";
import { date, ha, ndviColor, num, thumbPath } from "@/lib/format";
import { useLocalState } from "@/lib/hooks";
import { STATUS_LABEL } from "./FieldModals";
import { GettingStarted } from "./summary/GettingStarted";
import type { stageBadge } from "./FieldPins";
import { loadThumb } from "./sceneThumb";

type Sort = "name" | "area" | "ndvi" | "change";
export type FieldOverview = Record<string, { value: number; date: string; delta: number | null }>;

export function FieldThumb({ field, size = 40 }: { field: FieldT; size?: number }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="field-thumb" aria-hidden>
      <path d={thumbPath(field.geometry, size, 5)} fill={ndviColor(field.latest_ndvi)} stroke="rgba(255,255,255,.85)" strokeWidth={1} strokeLinejoin="round" />
    </svg>
  );
}

/** The field's shape filled with its latest index picture (its own pixels), a ring of its class shares around it, and
 *  the stage's badge in the corner. */
function StageThumb({ field, sb, scene }: { field: FieldT; sb: NonNullable<ReturnType<typeof stageBadge>>; scene?: string }) {
  const size = 36, pad = 2;
  const [img, setImg] = useState<{ url: string; corners: number[][] | null } | null>(null);
  useEffect(() => {
    if (!scene) return;
    let live = true;
    loadThumb(field.id, scene, "ndvi", "absolute").then((t) => { if (live) setImg(t); }).catch(() => undefined);
    return () => { live = false; };
  }, [field.id, scene]);
  const pts = field.geometry.coordinates.flat(2) as number[][];
  const lat0 = pts.reduce((a, q) => a + q[1], 0) / pts.length, k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((q) => q[0] * k), ys = pts.map((q) => q[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const sc = (size - pad * 2) / Math.max(maxx - minx, maxy - miny, 1e-9);
  const ox = pad + (size - pad * 2 - (maxx - minx) * sc) / 2, oy = pad + (size - pad * 2 - (maxy - miny) * sc) / 2;
  const P = (lon: number, lat: number) => [ox + (lon * k - minx) * sc, oy + (maxy - lat) * sc];
  const d = thumbPath(field.geometry, size, pad);
  const c = img?.corners ? img.corners.map(([lon, lat]) => P(lon, lat)) : null;
  const sh = sb.shares, tot = sh?.reduce((a, b) => a + b, 0) || 0;
  const cols = ["#C0161C", "#F26A1B", "#FFD21F", "#5CBF2A", "#00632E"];
  let acc = 0;
  const ring = sh && tot ? `conic-gradient(${[...sh].map((v, i) => ({ v, i })).reverse().map(({ v, i }) => { const a = acc; acc += (v / tot) * 100; return `${cols[i]} ${a}% ${acc}%`; }).join(",")})` : sb.color;
  const id = `st-${field.id}`;
  return (
    <span className="wx-sthumb" style={{ background: ring }} title={sb.title}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <defs><clipPath id={id}><path d={d} /></clipPath></defs>
        <path d={d} fill={ndviColor(field.latest_ndvi)} />
        {c && img?.url && <image href={img.url} x={Math.min(c[0][0], c[3][0])} y={Math.min(c[0][1], c[1][1])} width={Math.max(c[1][0], c[2][0]) - Math.min(c[0][0], c[3][0])} height={Math.max(c[2][1], c[3][1]) - Math.min(c[0][1], c[1][1])} preserveAspectRatio="none" clipPath={`url(#${id})`} />}
        <path d={d} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth={1} />
      </svg>
      <span className="wx-sthumb-badge" style={{ background: sb.color }} dangerouslySetInnerHTML={{ __html: sb.svg }} />
    </span>
  );
}

export type ExplorerFilters = { q: string; crop: string; status: "current" | "archived" | "all"; groupId: string; favorites: boolean; sort: Sort };
export const defaultFilters: ExplorerFilters = { q: "", crop: "", status: "current", groupId: "", favorites: false, sort: "name" };

export function filterFields(fields: FieldT[], f: ExplorerFilters, ov?: FieldOverview): FieldT[] {
  const q = f.q.trim().toLowerCase();
  const items = fields.filter((x) =>
    (!q || x.name.toLowerCase().includes(q) || (x.crops[0]?.crop ?? "").toLowerCase().includes(q))
    && (!f.crop || (x.crops[0]?.crop ?? "") === f.crop)
    && (f.status === "all" || (f.status === "archived" ? x.status === "archived" : x.status !== "archived"))
    && (!f.groupId || x.group_id === f.groupId)
    && (!f.favorites || x.is_favorite));
  return items.sort((a, b) => f.sort === "area" ? b.area_ha - a.area_ha
    : f.sort === "ndvi" ? (b.latest_ndvi ?? -1) - (a.latest_ndvi ?? -1)
      : f.sort === "change" ? (ov?.[a.id]?.delta ?? 9) - (ov?.[b.id]?.delta ?? 9)
      : a.name.localeCompare(b.name, undefined, { numeric: true }));
}

type Props = {
  fields: FieldT[] | undefined;
  loading: boolean;
  /** Latest clear index value + change per field (vegetation-drop flags). */
  overview?: FieldOverview;
  /** The index of `overview` (the farm map's layer); each field with a view of its own shows its own index. */
  overviewIx?: FieldIndex;
  views?: Record<string, FieldView>;
  farms: Farm[];
  groups: FieldGroup[];
  filters: ExplorerFilters;
  setFilters: (f: ExplorerFilters) => void;
  selectedId?: string;
  checked: string[];
  /** the field's crop stage (icon, colour, one line), shown instead of its thumbnail and code */
  stageOf?: (id: string) => ReturnType<typeof stageBadge>;
  /** the scene of the field's latest clear image: its picture fills the field's shape */
  sceneOf?: (id: string) => string | undefined;
  hidden: string[];
  open: boolean;
  setOpen: (v: boolean) => void;
  canWrite: boolean;
  onOpenField: (id: string) => void;
  onToggleCheck: (id: string) => void;
  onToggleHidden: (ids: string[], hide: boolean) => void;
  onToggleFavorite: (f: FieldT) => void;
  onDrawField: (farmId?: string) => void;
  onImport: () => void;
  onAddData?: () => void;
  onCreateFarm: () => void;
  /** Open the crop-rotation table. */
  onRotation?: () => void;
  /** Click on the map → boundary detected from Sentinel-2. */
  onDetect?: () => void;
  onEditFarm: (farm: Farm) => void;
  /** ⋮ options of a field / of a farm group (rename, style, export, …). */
  onFieldMenu?: (f: FieldT, at: DOMRect) => void;
  onGroupMenu?: (g: { key: string; name: string; farm: Farm | null; ids: string[] }, at: DOMRect) => void;
};

export function FieldExplorer(p: Props) {
  const [showFilters, setShowFilters] = useState(false);
  const [collapsed, setCollapsed] = useLocalState<string[]>("ags.explorer.collapsed", []);
  const f = p.filters;
  const list = useMemo(() => filterFields(p.fields ?? [], f), [p.fields, f]);
  const crops = useMemo(() => [...new Set((p.fields ?? []).map((x) => x.crops[0]?.crop).filter(Boolean) as string[])].sort(), [p.fields]);
  const hiddenSet = new Set(p.hidden);
  const activeFilters = (f.crop ? 1 : 0) + (f.status !== "current" ? 1 : 0) + (f.groupId ? 1 : 0) + (f.favorites ? 1 : 0);

  const groups = useMemo(() => {
    const byFarm = new Map<string, FieldT[]>();
    for (const x of list) {
      const k = x.farm_id ?? "";
      byFarm.set(k, [...(byFarm.get(k) ?? []), x]);
    }
    const out: { key: string; name: string; farm?: Farm; items: FieldT[] }[] = [];
    if (!f.favorites) {
      const fav = list.filter((x) => x.is_favorite);
      if (fav.length && list.length > 6) out.push({ key: "fav", name: "Favourites", items: fav });
    }
    for (const farm of p.farms) out.push({ key: farm.id, name: farm.name, farm, items: byFarm.get(farm.id) ?? [] });
    const none = byFarm.get("") ?? [];
    if (none.length) out.push({ key: "none", name: p.farms.length ? "Without farm" : "All fields", items: none });
    return out.filter((g) => g.items.length || (g.farm && !f.q && !activeFilters));
  }, [list, p.farms, f.favorites, f.q, activeFilters]);

  const total = list.reduce((s, x) => s + x.area_ha, 0);
  const toggleGroup = (k: string) => setCollapsed((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  if (!p.open) {
    return (
      <aside className="wx-explorer is-collapsed" aria-label="Fields">
        <button type="button" className="wx-icon-btn" title="Show field list" aria-label="Show field list" onClick={() => p.setOpen(true)}><ChevronRight size={18} className="wx-flip" /></button>
        <span className="wx-explorer-vertical num">{p.fields?.length ?? 0} fields</span>
      </aside>
    );
  }

  return (
    <aside className="wx-explorer" aria-label="Farms and fields">
      <header className="wx-explorer-head">
        <WorkspaceModes />
        <div className="row between">
          <div className="col" style={{ gap: 0 }}>
            <strong className="wx-explorer-title">Fields</strong>
            <span className="subtle num">{list.length} · {ha(total, 0)}</span>
          </div>
          <div className="row" style={{ gap: 4 }}>
            {p.onRotation && <button type="button" className="wx-icon-btn" title="Crop rotation" aria-label="Crop rotation" onClick={p.onRotation}><Repeat2 size={17} /></button>}
            <button type="button" className="wx-icon-btn" title="Hide field list" aria-label="Hide field list" onClick={() => p.setOpen(false)}><ChevronLeft size={18} className="wx-flip" /></button>
          </div>
        </div>
        <div className="wx-search">
          <Search size={15} aria-hidden />
          <input placeholder="Search fields or crops" value={f.q} onChange={(e) => p.setFilters({ ...f, q: e.target.value })} aria-label="Search fields" />
          {f.q && <button type="button" className="wx-search-clear" aria-label="Clear search" onClick={() => p.setFilters({ ...f, q: "" })}><X size={14} /></button>}
          <button type="button" className={`wx-filter-btn ${showFilters || activeFilters ? "is-on" : ""}`} aria-expanded={showFilters} aria-label="Filters" title="Filters" onClick={() => setShowFilters((s) => !s)}>
            <Filter size={14} />{activeFilters > 0 && <span className="wx-filter-count">{activeFilters}</span>}
          </button>
        </div>
        {showFilters && (
          <div className="wx-filters">
            <label><span>Crop</span>
              <select className="select" value={f.crop} onChange={(e) => p.setFilters({ ...f, crop: e.target.value })}>
                <option value="">All crops</option>{crops.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label><span>Status</span>
              <select className="select" value={f.status} onChange={(e) => p.setFilters({ ...f, status: e.target.value as ExplorerFilters["status"] })}>
                <option value="current">Active & fallow</option><option value="archived">Archived</option><option value="all">All</option>
              </select>
            </label>
            <label><span>Group</span>
              <select className="select" value={f.groupId} onChange={(e) => p.setFilters({ ...f, groupId: e.target.value })}>
                <option value="">All groups</option>{p.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            <label><span>Sort</span>
              <select className="select" value={f.sort} onChange={(e) => p.setFilters({ ...f, sort: e.target.value as Sort })}>
                <option value="name">Name</option><option value="area">Area</option><option value="ndvi">NDVI</option><option value="change">Biggest drop first</option>
              </select>
            </label>
            <div className="row between" style={{ gridColumn: "1 / -1" }}>
              <button type="button" className={`chip-outlined ${f.favorites ? "is-active" : ""}`} aria-pressed={f.favorites} onClick={() => p.setFilters({ ...f, favorites: !f.favorites })}>
                <Star size={13} /> Favourites only
              </button>
              {activeFilters > 0 && <button type="button" className="link-btn" onClick={() => p.setFilters({ ...f, crop: "", status: "current", groupId: "", favorites: false })}>Reset</button>}
            </div>
          </div>
        )}
      </header>

      <div className="wx-explorer-body">
        {p.loading && !p.fields && <Spinner />}
        {p.fields && p.fields.length > 0 && (
          <GettingStarted fields={p.fields} pick={p.checked.length === 1 ? p.fields.find((f) => f.id === p.checked[0]) : undefined} canWrite={p.canWrite} onDraw={() => p.onDrawField()} onImport={p.onImport} onOpenField={p.onOpenField} />
        )}
        {p.fields && !list.length && (
          <Empty icon={<PenLine size={26} />} title={p.fields.length ? "No matching fields" : "No fields yet"}
            text={p.fields.length ? "Change the search or filters." : "Draw your field's boundary on the map, or import it from a KML, Shapefile or GeoJSON file. Satellite readings start right after."}
            action={p.canWrite && !p.fields.length ? (
              <div className="wx-empty-acts">
                <Button variant="primary" onClick={() => p.onDrawField()}>Draw first field</Button>
                <Button onClick={p.onImport}>Import a file</Button>
                {p.onDetect && <Button variant="ghost" onClick={p.onDetect}>Detect fields automatically</Button>}
              </div>
            ) : undefined} />
        )}
        {groups.map((g) => {
          const isCollapsed = collapsed.includes(g.key);
          const gHa = g.items.reduce((s, x) => s + x.area_ha, 0);
          const allHidden = g.items.length > 0 && g.items.every((x) => hiddenSet.has(x.id));
          return (
            <section key={g.key} className="wx-group">
              <div className="wx-group-head">
                <button type="button" className="wx-group-toggle" aria-expanded={!isCollapsed} onClick={() => toggleGroup(g.key)}>
                  <ChevronDown size={15} className={isCollapsed ? "is-rot" : undefined} />
                  {g.key === "fav" && <Star size={13} className="wx-star-on" />}
                  <span className="truncate">{g.name}</span>
                  <span className="wx-group-meta num">{g.items.length} · {ha(gHa, 0)}</span>
                </button>
                <span className="wx-group-actions">
                  {g.farm && p.canWrite && (
                    <>
                      <button type="button" className="wx-mini-btn" title="Add field to this farm" aria-label={`Add field to ${g.name}`} onClick={() => p.onDrawField(g.farm!.id)}><Plus size={14} /></button>
                      <button type="button" className="wx-mini-btn wx-mini-btn--menu" title="Edit farm" aria-label={`Edit ${g.name}`} onClick={() => p.onEditFarm(g.farm!)}><Pencil size={13} /></button>
                    </>
                  )}
                  {g.items.length > 0 && (
                    <button type="button" className="wx-mini-btn" title={allHidden ? "Show on map" : "Hide on map"} aria-label={allHidden ? `Show ${g.name} on map` : `Hide ${g.name} on map`}
                      onClick={() => p.onToggleHidden(g.items.map((x) => x.id), !allHidden)}>
                      {allHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  )}
                </span>
                {p.onGroupMenu && (
                  <button type="button" className="wx-kebab" aria-label={`Options for ${g.name}`} aria-haspopup="menu" title="Options"
                    onClick={(e) => p.onGroupMenu!({ key: g.key, name: g.name, farm: g.farm ?? null, ids: g.items.map((x) => x.id) }, e.currentTarget.getBoundingClientRect())}>
                    <MoreVertical size={15} />
                  </button>
                )}
              </div>
              {!isCollapsed && g.items.length === 0 && <p className="wx-group-empty">No fields in this farm yet.</p>}
              {!isCollapsed && g.items.map((x) => {
                const checked = p.checked.includes(x.id);
                const hidden = hiddenSet.has(x.id);
                return (
                  <div key={`${g.key}:${x.id}`} className={`wx-row ${x.id === p.selectedId ? "is-active" : ""} ${checked ? "is-checked" : ""} ${hidden ? "is-hidden" : ""}`}
                    role="button" tabIndex={0} aria-label={`Open ${x.name}`} onClick={() => p.onOpenField(x.id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); p.onOpenField(x.id); } }}>
                    <button type="button" className={`wx-check ${checked ? "is-on" : ""}`} aria-pressed={checked} aria-label={checked ? `Deselect ${x.name}` : `Select ${x.name}`}
                      onClick={(e) => { e.stopPropagation(); p.onToggleCheck(x.id); }}>
                      {checked && <Check size={12} strokeWidth={3} />}
                    </button>
                    {(() => { const sb = p.stageOf?.(x.id); return sb ? <StageThumb field={x} sb={sb} scene={p.sceneOf?.(x.id)} /> : <FieldThumb field={x} />; })()}
                    <span className="wx-row-main">
                      <span className="wx-row-name"><span className="truncate">{x.name}</span>
                        {x.is_favorite && <Star size={12} className="wx-row-fav" aria-label="Favourite" />}
                        {hidden && <EyeOff size={12} className="wx-row-hid" aria-label="Hidden on the map" />}</span>
                      <span className="wx-row-sub truncate num">
                        {x.location_id && <span className="wx-loc" dir="ltr">{x.location_id}</span>}<span className="wx-row-ha">{ha(x.area_ha)}</span>{currentCrop(x) && <span className="wx-row-ha">· {currentCrop(x)!.crop}</span>}
                        {x.status !== "active" && <span className={`wx-status wx-status--${x.status}`}>{STATUS_LABEL[x.status]}</span>}
                      </span>
                    </span>
                    {(() => {
                      // the value the map shows for this field: its own view's index, else the farm map's index
                      const v = p.views?.[x.id];
                      const own = v?.index && v.value != null && INDEX_INFO[v.index] ? { ix: v.index, val: v.value, date: v.date, delta: null as number | null } : null;
                      const o = p.overview?.[x.id];
                      const r = own ?? (o && p.overviewIx ? { ix: p.overviewIx, val: o.value, date: o.date, delta: o.delta } : x.latest_ndvi != null ? { ix: "ndvi" as FieldIndex, val: x.latest_ndvi, date: x.latest_ndvi_date, delta: null } : null);
                      if (!r) return null;
                      return (
                        <span className="wx-row-val">
                          <span className="wx-row-num" title={`${INDEX_INFO[r.ix].label} ${num(r.val)}${r.date ? ` · ${date(r.date)}` : ""}`}>
                            <b className="num">{num(r.val)}</b>
                            {r.delta != null && Math.abs(r.delta) >= 0.01 && (
                              <span className={`wx-delta num ${r.delta <= -0.05 ? "is-drop" : r.delta < 0 ? "is-down" : "is-up"}`} title="Change since the previous clear image">
                                {r.delta > 0 ? "▲" : "▼"}{Math.abs(r.delta).toFixed(2)}
                              </span>
                            )}
                          </span>
                          {p.stageOf?.(x.id) ? <span className={`wx-stage-tag is-${p.stageOf(x.id)!.tone}`} title={p.stageOf(x.id)!.title}>{p.stageOf(x.id)!.text}</span> : <ValueRamp ix={r.ix} v={r.val} />}
                        </span>
                      );
                    })()}
                    {p.onFieldMenu && (
                      <button type="button" className="wx-kebab" aria-label={`Options for ${x.name}`} aria-haspopup="menu" title="Options"
                        onClick={(e) => { e.stopPropagation(); p.onFieldMenu!(x, e.currentTarget.getBoundingClientRect()); }}
                        onKeyDown={(e) => e.stopPropagation()}>
                        <MoreVertical size={16} />
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      {p.canWrite && <AddMenu onDraw={() => p.onDrawField()} onImport={p.onImport} onFarm={p.onCreateFarm} onDetect={p.onDetect} onAddData={p.onAddData} />}
    </aside>
  );
}

/** OneSoil-style round "+" at the bottom of the list: draw a field, import boundaries, new farm. */
function AddMenu({ onDraw, onImport, onFarm, onDetect, onAddData }: { onDraw: () => void; onImport: () => void; onFarm: () => void; onDetect?: () => void; onAddData?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const go = (fn: () => void) => { setOpen(false); fn(); };
  return (
    <div className="wx-fab-wrap" ref={ref}>
      {open && (
        <div className="wx-fab-menu" role="menu" aria-label="Add fields">
          {onDetect && <button type="button" role="menuitem" title="Click a field on the satellite image: its boundary is traced for you" onClick={() => go(onDetect)}>Select on map</button>}
          <button type="button" role="menuitem" title="Draw boundaries with polygon, rectangle, circle or freehand tools" onClick={() => go(onDraw)}>Draw fields</button>
          <button type="button" role="menuitem" title="Field boundaries from GeoJSON, KML / KMZ, Shapefile, File Geodatabase or GeoPackage" onClick={() => go(onImport)}>Upload file</button>
          {onAddData && <button type="button" role="menuitem" title="Map layers from KML, Shapefile, Geodatabase, Excel, ArcGIS, WFS, WMS, WMTS…" onClick={() => go(onAddData)}>Add GIS data</button>}
          <hr />
          <button type="button" role="menuitem" title="A farm that groups fields" onClick={() => go(onFarm)}>Create group</button>
        </div>
      )}
      <button type="button" className={`wx-fab ${open ? "is-open" : ""}`} aria-label="Add fields" aria-haspopup="menu" aria-expanded={open} title="Add fields" onClick={() => setOpen((o) => !o)}>
        <Plus size={22} strokeWidth={2.4} />
      </button>
    </div>
  );
}
