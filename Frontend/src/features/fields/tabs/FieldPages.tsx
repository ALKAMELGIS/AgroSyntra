import { Activity, Check, ClipboardList, FileText, FlaskConical, MapPin, Pencil, Plus, Shapes, Sprout, TestTubes, Tractor, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Spinner } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { imageUrl, releaseImageUrl, type FieldT, type Prescription, type SceneCandidate, type Season, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, ha, num, thumbPath } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { INDEX_INFO, indexColor, type FieldIndex } from "../indices";
import { FieldLayers } from "./FieldLayers";
import { OperationsTab } from "./OperationsTab";
import { ReportsTab } from "./ReportsTab";
import { KINDS, rateColorFor, rxColor } from "./RxEditor";
import { zoneName } from "./ZonesTab";

function usePath(path: string | null | undefined) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src;
}

/** One date of the report: the field's own index on that acquisition (clipped, contrast-stretched), loaded when it
 *  scrolls into view; the field outline in the date's mean colour stands in until then. */
function SceneThumb({ field, sceneId, index, mean }: { field: FieldT; sceneId: string; index: FieldIndex; mean: number | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const [src, setSrc] = useState<string | null>(null);
  const path = seen ? `/fields/${field.id}/scene-thumb/${encodeURIComponent(sceneId)}/${index}.png` : null;
  useEffect(() => {
    if (!path) return;
    let live = true;
    setBroken(false);
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => { if (live) setBroken(true); });
    return () => { live = false; setSrc(null); releaseImageUrl(path); };
  }, [path]);
  return (
    <span ref={ref} className="fp-scene-img">
      <svg viewBox="0 0 64 64" aria-hidden>
        <path d={thumbPath(field.geometry, 64, 6)} fill={mean != null ? indexColor(index, mean) : "rgba(255,255,255,.12)"} opacity={src && !broken ? 0 : 0.9}
          stroke={mean != null ? "none" : "rgba(255,255,255,.4)"} strokeDasharray={mean != null ? undefined : "3 3"} />
      </svg>
      {src && !broken && <img src={src} alt="" draggable={false} decoding="async" onError={() => setBroken(true)} />}
      {seen && !src && !broken && <span className="fp-scene-load" aria-hidden />}
    </span>
  );
}

const PRODUCTIVITY_RAMP = "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)";

/* ------------------------------------------------------------------ Field report (productivity) */

export function ReportPage({ field, fields, zoneMaps, onOpenZones }: { field: FieldT; fields: FieldT[]; zoneMaps: ZoneMapT[] | undefined; onOpenZones: () => void }) {
  const { can } = useAuth();
  const zm = zoneMaps?.find((z) => z.source === "productivity") ?? zoneMaps?.find((z) => z.source !== "sampling");
  const src = usePath(zm?.image_url);
  const neighbours = useMemo<GeoJSON.FeatureCollection>(() => ({ type: "FeatureCollection",
    features: fields.filter((f) => f.id !== field.id).map((f) => ({ type: "Feature", geometry: f.geometry, properties: {} })) }), [fields, field.id]);
  const classes = useMemo(() => {
    if (!zm) return [];
    const by = new Map<number, { area: number; rel: number; w: number }>();
    for (const z of zm.zones) {
      const a = by.get(z.zone_class) ?? { area: 0, rel: 0, w: 0 };
      a.area += z.area_ha;
      if (z.rel_pct != null) { a.rel += z.rel_pct * z.area_ha; a.w += z.area_ha; }
      by.set(z.zone_class, a);
    }
    const total = [...by.values()].reduce((s, v) => s + v.area, 0) || 1;
    return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([c, v]) => ({
      cls: c, name: zm.class_names?.[c - 1] || zoneName(c, zm.n_zones), area: v.area, pct: (v.area / total) * 100, rel: v.w ? v.rel / v.w : null,
    }));
  }, [zm]);
  if (zoneMaps === undefined) return <Spinner />;
  if (!zm) {
    return (
      <div className="fp-empty">
        <Shapes size={28} />
        <h3>No productivity map yet</h3>
        <p>Productivity zones split the field into areas that performed consistently high or low over several seasons of Sentinel-2 imagery. They are the base for variable-rate prescriptions.</p>
        {can("analysis:run") && <Button variant="primary" icon={<Plus size={15} />} onClick={onOpenZones}>Build productivity map</Button>}
      </div>
    );
  }
  const s = zm.stats;
  const scenes: SceneCandidate[] = (s.candidates?.length ? s.candidates : zm.scenes) ?? [];
  const ix: FieldIndex = zm.params?.index && zm.params.index in INDEX_INFO ? zm.params.index : "ndvi";
  return (
    <div className="fp">
      <div className="fp-report">
        <FieldScenePreview field={field} neighbours={neighbours} label={zm.source === "productivity" ? "Productivity map" : zm.name}
          overlayUrl={src} corners={zm.corners} ramp={PRODUCTIVITY_RAMP} rampLabels={["Min", "Max"]} showLegend overlayOpacity={1}
          placeholder={zm.image_url && !src ? <span className="spinner" /> : undefined} />
        <div className="fp-report-side">
          <div className="zt-kpis">
            <div className="zt-kpi zt-kpi--dark">
              <span className="zt-kpi-val num">{s.stable_pct != null ? `${num(s.stable_pct, 0)}%` : "—"}</span>
              <span className="zt-kpi-label">Field stable area</span>
              <span className="zt-kpi-hint">Areas of low and high productivity persisting from year to year.</span>
              <span className="zt-kpi-meter"><span style={{ height: `${s.stable_pct ?? 0}%` }} /></span>
            </div>
            <div className="zt-kpi zt-kpi--dark">
              <span className="zt-kpi-val num">{s.seasons_used ?? "—"}<small>/{s.seasons_available ?? "—"}</small></span>
              <span className="zt-kpi-label">Seasons used</span>
              <span className="zt-kpi-hint">Number of seasons used in the calculation of the productivity map.</span>
            </div>
          </div>
          <div className="fp-box">
            <h4>Distribution of productivity zones</h4>
            <table className="fp-table">
              <thead><tr><th>Productivity zone</th><th>Area</th><th className="ta-r">Yield deviation</th></tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.cls}>
                    <td><b>{c.name}</b></td>
                    <td className="num">{ha(c.area, 2)}, {num(c.pct, 1)}%</td>
                    <td className="ta-r"><span className={`fp-dev ${c.rel == null ? "" : c.rel > 1 ? "is-up" : c.rel < -1 ? "is-down" : "is-mid"}`}>{c.rel == null ? "—" : `${c.rel > 0 ? "+" : ""}${num(c.rel, 0)}%`}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {zm.stale && <p className="alert alert-warning">The boundary changed after this map was built — rebuild it.</p>}
          </div>
        </div>
      </div>
      <div className="fp-sat-head">
        <h3>{`${INDEX_INFO[ix].label} images used in the calculation`}</h3>
        {can("analysis:run") && <Button size="sm" icon={<Pencil size={14} />} onClick={onOpenZones}>Edit</Button>}
      </div>
      {scenes.length ? (
        <div className="fp-scenes">
          {scenes.map((sc) => {
            const used = sc.status !== "skipped";
            const m = sc.mean_index ?? sc.mean_ndvi;
            return (
              <div key={sc.id} className={`fp-scene ${used ? "" : "is-off"}`} title={sc.reason ?? undefined}>
                <span className={`fp-scene-mark ${used ? "is-on" : ""}`}>{used ? <Check size={11} /> : <X size={11} />}</span>
                <SceneThumb field={field} sceneId={sc.id} index={ix} mean={m ?? null} />
                <span className="fp-scene-date">{new Date(`${sc.date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
                {m != null && <small className="num subtle">{`${INDEX_INFO[ix].label} ${num(m)}`}</small>}
              </div>
            );
          })}
        </div>
      ) : <p className="subtle">This map was imported or drawn — no satellite images were used.</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Prescription maps (cards) */

function project(fc: GeoJSON.FeatureCollection, w: number, h: number, pad = 10) {
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") { const [x, y] = c as number[]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    else if (Array.isArray(c)) c.forEach(walk);
  };
  fc.features.forEach((f) => f.geometry && "coordinates" in f.geometry && walk(f.geometry.coordinates));
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const sx = (w - 2 * pad) / Math.max((x1 - x0) * k, 1e-9), sy = (h - 2 * pad) / Math.max(y1 - y0, 1e-9);
  const s = Math.min(sx, sy);
  const ox = (w - (x1 - x0) * k * s) / 2, oy = (h - (y1 - y0) * s) / 2;
  const ring = (r: number[][]) => r.map(([x, y], i) => `${i ? "L" : "M"}${(ox + (x - x0) * k * s).toFixed(1)},${(oy + (y1 - y) * s).toFixed(1)}`).join("") + "Z";
  return (g: GeoJSON.Geometry): string => g.type === "Polygon" ? g.coordinates.map(ring).join("") : g.type === "MultiPolygon" ? g.coordinates.flatMap((p) => p.map(ring)).join("") : "";
}

function RxThumb({ id }: { id: string }) {
  const d = useApi<Prescription>(`/prescriptions/${id}`, [id]);
  const p = d.data;
  if (!p?.geojson) return <div className="fp-rx-thumb">{d.loading ? <span className="spinner" /> : null}</div>;
  const pr = p.products[0];
  const rate = (f: GeoJSON.Feature) => Number(f.properties?.[pr?.name ?? ""] ?? pr?.standard_rate ?? 0);
  const vals = p.geojson.features.map(rate);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const path = project(p.geojson, 300, 190);
  const nz = Math.max(1, ...p.geojson.features.map((f) => Number(f.properties?.zone) || 0));
  const strips = p.trial_geojson && p.trial?.enabled ? p.trial_geojson : null;
  return (
    <svg className="fp-rx-thumb" viewBox="0 0 300 190" aria-hidden>
      <defs><pattern id={`hatch-${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#0E1210" strokeWidth="1.2" strokeOpacity=".55" /></pattern></defs>
      {p.geojson.features.map((f, i) => f.geometry && <path key={i} d={path(f.geometry)} fill={f.properties?.role === "control" ? rateColorFor(rate(f), lo, hi) : rxColor(Number(f.properties?.zone), nz, rate(f), lo, hi)} stroke="#0E1210" strokeOpacity=".7" strokeWidth={0.8} />)}
      {strips?.features.map((f, i) => f.geometry && f.properties?.role === "control" && <path key={`s${i}`} d={path(f.geometry)} fill={`url(#hatch-${id})`} stroke="#0E1210" strokeWidth={0.8} />)}
    </svg>
  );
}

export function RxGallery({ field, zoneMaps, onOpen, onNew }: { field: FieldT; zoneMaps: ZoneMapT[] | undefined; onOpen: (id: string) => void; onNew: () => void }) {
  const { can } = useAuth();
  const list = useApi<Prescription[]>(`/fields/${field.id}/prescriptions`, [field.id]);
  const years = useMemo(() => {
    const m = new Map<string, Prescription[]>();
    for (const p of list.data ?? []) { const y = (p.application_date ?? p.created_at).slice(0, 4); m.set(y, [...(m.get(y) ?? []), p]); }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [list.data]);
  const [closed, setClosed] = useState<string[]>([]);
  if (list.loading) return <Spinner />;
  const fmt = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : num(v, v % 1 ? 1 : 0));
  return (
    <div className="fp">
      {!list.data?.length && (
        <div className="fp-empty">
          <ClipboardList size={28} />
          <h3>No prescription maps yet</h3>
          <p>Variable-rate seeding, fertiliser, crop-protection and irrigation maps built on the field's zones, ready for your terminal (Shapefile, GeoJSON, CSV, GeoTIFF).</p>
          {can("prescriptions:write") && <Button variant="primary" icon={<Plus size={15} />} onClick={onNew}>{zoneMaps?.length ? "New prescription map" : "Build zones first"}</Button>}
        </div>
      )}
      {years.map(([y, items], yi) => (
        <section key={y}>
          <button type="button" className="fp-year" aria-expanded={!closed.includes(y)} onClick={() => setClosed((c) => (c.includes(y) ? c.filter((x) => x !== y) : [...c, y]))}>{y}</button>
          {!closed.includes(y) && (
            <div className="fp-rx-grid">
              {yi === 0 && can("prescriptions:write") && (
                <button type="button" className="fp-rx fp-rx--new" onClick={onNew}><Plus size={22} /><b>New prescription map</b><small>From productivity or vegetation zones</small></button>
              )}
              {items.map((p) => {
                const k = KINDS.find((x) => x.id === p.kind) ?? KINDS[KINDS.length - 1];
                const zm = zoneMaps?.find((z) => z.id === p.zone_map_id);
                return (
                  <button key={p.id} type="button" className="fp-rx" onClick={() => onOpen(p.id)}>
                    <span className="fp-rx-top subtle"><k.icon size={14} /> {date(p.application_date ?? p.created_at)}{p.summary.valid === false || zm?.stale ? <span className="fp-rx-warn">Check</span> : null}</span>
                    <b className="fp-rx-title">{p.name || k.label}</b>
                    <small className="subtle">Based on {zm ? (zm.source === "productivity" ? "Productivity map" : zm.source === "vegetation" ? "Vegetation map" : zm.name) : "zones"}</small>
                    <RxThumb id={p.id} />
                    <span className="fp-rx-lines">
                      {p.summary.products.map((s) => {
                        const rates = s.per_zone.map((z) => z.rate);
                        return <span key={s.name} className="num">{s.name} {rates.length ? `${fmt(Math.min(...rates))}–${fmt(Math.max(...rates))}` : fmt(s.avg_rate)} {s.unit}</span>;
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Data */

type DataView = "operations" | "reports" | "ec" | "soil" | "as_applied";
export function DataPage({ field, seasons, onTool, onYield }: { field: FieldT; seasons: Season[]; onTool: (t: "sampling" | "notes") => void; onYield?: () => void }) {
  const [view, setView] = useState<DataView>("operations");
  const imports = [
    { id: "ec", label: "Electrical conductivity", hint: "Veris, EM38 or Shapefile surveys → soil EC map", icon: Activity, act: () => setView("ec") },
    { id: "soil", label: "Soil analysis results", hint: "Lab results per point → a map for each property", icon: TestTubes, act: () => setView("soil") },
    { id: "as_applied", label: "As-applied maps", hint: "Seed, fertiliser and spray rates the machine applied", icon: Tractor, act: () => setView("as_applied") },
    { id: "yield", label: "Yield maps", hint: "Yield-monitor files → cleaned yield map and analysis", icon: Sprout, act: () => onYield?.() },
  ] as const;
  const tiles = [
    { id: "operations", label: "Operations", hint: "Planting, spraying, fertilising, harvest records", icon: ClipboardList, act: () => setView("operations") },
    { id: "sampling", label: "Soil sampling", hint: "Sampling plans, points and lab results — on the map", icon: FlaskConical, act: () => onTool("sampling") },
    { id: "notes", label: "Scouting notes", hint: "Geotagged notes and photos — on the map", icon: MapPin, act: () => onTool("notes") },
    { id: "reports", label: "Reports", hint: "Field report (PDF, Word, Excel), share link and exports", icon: FileText, act: () => setView("reports") },
  ] as const;
  return (
    <div className="fp">
      <h4 className="fp-group">Import field data</h4>
      <div className="fp-tiles">
        {imports.map((t) => (
          <button key={t.id} type="button" className="fp-tile" aria-pressed={view === t.id} onClick={t.act}>
            <t.icon size={18} /><b>{t.label}</b><small>{t.hint}</small>
          </button>
        ))}
      </div>
      <h4 className="fp-group">Records</h4>
      <div className="fp-tiles">
        {tiles.map((t) => (
          <button key={t.id} type="button" className="fp-tile" aria-pressed={view === t.id} onClick={t.act}>
            <t.icon size={18} /><b>{t.label}</b><small>{t.hint}</small>
          </button>
        ))}
      </div>
      <div className="fp-box">
        {view === "operations" ? <OperationsTab field={field} seasons={seasons} />
          : view === "reports" ? <ReportsTab field={field} /> : <FieldLayers field={field} kind={view} />}
      </div>
    </div>
  );
}

