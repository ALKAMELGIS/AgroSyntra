import { PlanGate } from "@/features/billing/PlanGate";
import { Activity, Check, ClipboardList, FileText, MapPin, Pencil, Plus, RotateCcw, Shapes, Sprout, TestTubes, Tractor, Undo2, X, ArrowLeft, Shovel } from "lucide-react";
import { SubTabs, useSubTab } from "./SubTabs";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Spinner } from "@/design-system/components";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { StaticBasemap } from "@/gis/StaticBasemap";
import { zoneColor, zonePalette } from "@/gis/mapStyle";
import { currentLang, t } from "@/lib/i18n";
import { liveTiles, resolveLive, useLiveConfig } from "@/lib/live";
import { API_BASE, authHeaders, imageUrl, releaseImageUrl, type FieldT, type Prescription, type SceneCandidate, type Season, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, ha, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { INDEX_INFO, indexColor, indexRampCss, type FieldIndex } from "../indices";
import { FieldLayers } from "./FieldLayers";
import { OperationsTab } from "./OperationsTab";
import { partName, ProductivitySummary } from "./ProductivitySummary";
import { chosenMask, renderView, sharesOf, useZoneGrid, useZoneView, whereFromShapes, whereOf, zoneShapes, type Where, type ZoneViewState, selKs, zoneChosen } from "./zoneView";
import { ReportsTab } from "./ReportsTab";
import { KINDS, RATE_RAMP, rateColorFor } from "./RxEditor";
import { zoneName } from "./ZonesTab";
import { scrollInside } from "@/lib/scrollInside";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** The decoded image behind a blob URL (the smooth productivity map), to dim it pixel by pixel. */
function useLoadedImage(src: string | null): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) { setImg(null); return; }
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = src;
    return () => { i.onload = null; };
  }, [src]);
  return img;
}

const zoneRampCss = (n: number) => {
  const pal = zonePalette(n), w = 100 / pal.length;
  return `linear-gradient(90deg, ${pal.map((c, i) => `${c} ${(i * w).toFixed(1)}% ${((i + 1) * w).toFixed(1)}%`).join(", ")})`;
};

function selName(zm: ZoneMapT, v: ZoneViewState): string | null {
  if (!v.sel) return null;
  if (v.sel.type === "zones") return v.sel.ks.map((k) => zm.class_names?.[k - 1] || t(zoneName(k, zm.n_zones))).join(" + ");
  return v.sel.type === "zone" ? zm.class_names?.[v.sel.k - 1] || t(zoneName(v.sel.k, zm.n_zones)) : partName(v.sel.id);
}

/** One line saying what the map shows now, next to Undo and Default. */
function viewText(zm: ZoneMapT, v: ZoneViewState, where: Where | null, season: string | null): string {
  const name = selName(zm, v);
  const what = name ? `${name}${where ? ` · ${num(where.ha, 1)} ${L("ha", "هكتار")}` : ""}` : L("Whole field", "الحقل كاملاً");
  const when = season ? L(`season ${season}`, `موسم ${season}`) : L("all seasons", "كل المواسم");
  return `${L("Showing", "المعروض")}: ${what} · ${when}${v.mode === "smooth" && v.season < 0 ? ` · ${L("gradient", "تدرج")}` : ""}`;
}

/** The map's caption, and when something is chosen: how much, where and in how many patches. */
function ZoneViewCaption({ zm, view, where, season }: { zm: ZoneMapT; view: ZoneViewState; where: Where | null; season: string | null }) {
  const name = selName(zm, view);
  const title = season ? L(`Season ${season}`, `موسم ${season}`) : zm.source === "productivity" ? L("Productivity map", "خريطة الإنتاجية") : zm.name;
  return (
    <div className="zv-cap">
      <span className="fd-preview-cap zv-cap-title">{title}</span>
      {name && where && (
        <div className="zv-info" role="status">
          <b>{name}</b>
          <span className="num">{num(where.ha, 1)} {L("ha", "هكتار")} · {num(where.pct, 0)}%</span>
          <span>{where.side} · {where.patches <= 1 ? L("one patch", "بقعة واحدة") : L(`${where.patches} patches, largest ${num(where.largestHa, 1)} ha`, `${where.patches} بقع، أكبرها ${num(where.largestHa, 1)} هكتار`)}</span>
        </div>
      )}
    </div>
  );
}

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

/** A report date's picture: the field's index on that acquisition (clipped, contrast-stretched) and where it lies,
 *  shared by the gallery card and the map viewer. */
type Thumb = { url: string; corners: number[][] | null };
const thumbs = new Map<string, Promise<Thumb>>();
function loadThumb(fieldId: string, sceneId: string, index: string): Promise<Thumb> {
  const path = `/fields/${fieldId}/scene-thumb/${encodeURIComponent(sceneId)}/${index}.png?v=3`; // v: earlier responses lacked corners
  let p = thumbs.get(path);
  if (!p) {
    p = fetch(`${API_BASE}/api/v1${path}`, { headers: authHeaders() }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      let corners: number[][] | null = null;
      try { corners = JSON.parse(r.headers.get("X-Corners") ?? "null"); } catch { corners = null; }
      return { url: URL.createObjectURL(await r.blob()), corners };
    });
    p.catch(() => thumbs.delete(path)); // asked again next time
    thumbs.set(path, p);
  }
  return p;
}
function useThumb(fieldId: string, sceneId: string, index: string, on: boolean) {
  const [t, setT] = useState<Thumb | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    setFailed(false);
    loadThumb(fieldId, sceneId, index).then((v) => { if (live) setT(v); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [fieldId, sceneId, index, on]);
  return { thumb: t, failed };
}

/** The live index layer of one date, clipped to the field (AOI) — the same tiles the main map streams. */
function useLiveLayer(field: FieldT, sceneId: string, sceneDate: string, index: FieldIndex, on: boolean) {
  const cfg = useLiveConfig();
  const [layer, setLayer] = useState<{ url: string; tileSize: number; bounds: [number, number, number, number] } | null>(null);
  useEffect(() => {
    if (!on || !cfg) return;
    let live = true;
    const t = liveTiles(cfg, field, sceneId, sceneDate, index);
    void resolveLive(t).then((tiles) => { if (live) setLayer({ url: tiles[0], tileSize: t.tileSize, bounds: t.bounds }); });
    return () => { live = false; };
  }, [on, cfg, field, sceneId, sceneDate, index]);
  return layer;
}

/** One date of the report on a satellite basemap: that date's index clipped to the field (one small picture per date,
 *  rendered once on the server and kept — a gallery of live tile layers would ask the server for ~100 tiles at
 *  seconds each). Loaded when it scrolls into view; the outline in the date's mean colour stands in until then. */
export function SceneThumb({ field, sceneId, index, mean }: { field: FieldT; sceneId: string; sceneDate?: string; index: FieldIndex; mean: number | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const { thumb, failed } = useThumb(field.id, sceneId, index, seen);
  return (
    <span ref={ref} className="fp-scene-img">
      {seen ? (
        <StaticBasemap bbox={field.bbox} pad={0.1} outline={field.geometry} outlineFill={mean != null ? `${indexColor(index, mean)}cc` : undefined}
          overlay={thumb?.url} overlayCorners={thumb?.corners}>
          {!thumb && !failed && <span className="fp-scene-load" aria-hidden />}
        </StaticBasemap>
      ) : null}
    </span>
  );
}

const REASONS: Record<string, string> = {
  cloudy_over_field: "Not used: clouds over the field", not_vegetated: "Not used: too little crop cover", season_full: "Not used: enough dates from this season",
  unreadable: "Not used: image could not be read", grid_mismatch: "Not used: different satellite grid",
};

/** Full-screen map of one report date (zoom, pan, step through the dates with the arrows or ← →). */
function SceneViewer({ field, neighbours, scenes, at, setAt, index, onClose }: {
  field: FieldT; neighbours: GeoJSON.FeatureCollection; scenes: SceneCandidate[]; at: number; setAt: (i: number) => void; index: FieldIndex; onClose: () => void;
}) {
  const sc = scenes[at];
  const layer = useLiveLayer(field, sc.id, sc.date, index, true);
  const { thumb } = useThumb(field.id, sc.id, index, true); // shown at once; the live tiles sharpen it as they arrive
  useEffect(() => { // read the neighbouring dates ahead so stepping is instant
    for (const k of [at - 1, at + 1]) if (scenes[k]) void loadThumb(field.id, scenes[k].id, index).catch(() => undefined);
  }, [at, scenes, field.id, index]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && at > 0) setAt(at - 1);
      else if (e.key === "ArrowRight" && at < scenes.length - 1) setAt(at + 1);
      else if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [at, scenes.length, setAt, onClose]);
  const m = sc.mean_index ?? sc.mean_ndvi;
  const used = sc.status !== "skipped";
  const label = `${date(sc.date)}${m != null ? ` · ${INDEX_INFO[index].label} ${num(m)}` : ""} · ${used ? "Used in the map" : REASONS[sc.reason ?? ""] ?? "Not used"}`;
  return (
    <FieldScenePreview field={field} neighbours={neighbours} label={label} overlayUrl={thumb?.url ?? null} corners={(thumb?.corners ?? null) as never} tiles={layer ? [layer.url] : null}
      ramp={indexRampCss(index, true)} rampLabels={["Min", "Max"]} showLegend overlayOpacity={1}
      expanded onCloseExpand={onClose} showNav canPrev={at > 0} canNext={at < scenes.length - 1} onPrev={() => setAt(at - 1)} onNext={() => setAt(at + 1)}
      placeholder={!thumb && !layer ? <span className="spinner" /> : undefined} />
  );
}

const PRODUCTIVITY_RAMP = "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)";

/* ------------------------------------------------------------------ Field report (productivity) */

export function ReportPage({ field, fields, zoneMaps, onOpenZones }: { field: FieldT; fields: FieldT[]; zoneMaps: ZoneMapT[] | undefined; onOpenZones: () => void }) {
  const { can, has } = useAuth();
  const zm = zoneMaps?.find((z) => z.source === "productivity") ?? zoneMaps?.find((z) => z.source !== "sampling");
  const src = usePath(zm?.image_url);
  const [viewing, setViewing] = useState<number | null>(null);
  const zv = useZoneView(zm?.id);
  const grid = useZoneGrid(zm);
  // older or edited maps have no pixel grid: their zones are drawn as shapes, which needs the map with its geometry
  const full = useApi<ZoneMapT>(zm && grid === null ? `/zone-maps/${zm.id}` : null, [zm?.id, grid === null]);
  const smoothImg = useLoadedImage(src);
  const overlay = useMemo(() => (grid && (zv.view.mode === "classes" || zv.view.sel || zv.view.season >= 0) ? renderView(grid, zv.view, smoothImg) : null),
    [grid, zv.view, smoothImg]);
  // zone borders graded by how many classes apart the neighbours are; for the all-seasons zones only
  const edgesApi = useApi<GeoJSON.FeatureCollection>(zm ? `/zone-maps/${zm.id}/edges` : null, [zm?.id]);
  const edges = zv.view.season < 0 && (zv.view.mode === "classes" || grid === null) ? edgesApi.data ?? null : null;
  const shapes = useMemo(() => (grid === null && full.data ? zoneShapes(full.data, zv.view) : null), [grid, full.data, zv.view]);
  const where = useMemo<Where | null>(() => {
    if (!zm || !zv.view.sel) return null;
    if (grid) return whereOf(grid, chosenMask(grid, zv.view).on);
    if (!full.data) return null;
    const sel = zv.view.sel;
    return whereFromShapes(full.data, field, (k) => zoneChosen(sel, k, zm.n_zones));
  }, [zm, grid, full.data, zv.view, field]);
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
  // where each zone lies (its side of the field), for the table
  const zoneSides = useMemo(() => {
    const out: Record<number, string> = {};
    if (!zm) return out;
    for (let k = 1; k <= zm.n_zones; k++) {
      const sel = { ...zv.view, sel: { type: "zone" as const, k } };
      const w = grid ? whereOf(grid, chosenMask(grid, sel).on) : full.data ? whereFromShapes(full.data, field, (c) => c === k) : null;
      if (w) out[k] = w.side;
    }
    return out;
  }, [zm, grid, full.data, field, zv.view]);
  const seasonShares = useMemo(() => (grid && zv.view.season >= 0 ? sharesOf(grid, zv.view.season) : null), [grid, zv.view.season]);
  if (zoneMaps === undefined) return <Spinner />;
  if (!zm) {
    return (
      <div className="fp-empty">
        <Shapes size={28} />
        <h3>No productivity map yet</h3>
        <p>Productivity zones split the field into areas that performed consistently high or low over several seasons of Sentinel-2 imagery. They are the base for variable-rate prescriptions.</p>
        {can("analysis:run") && (has("zones") ? <Button variant="primary" icon={<Plus size={15} />} onClick={onOpenZones}>Build productivity map</Button> : <PlanGate plan="Professional" />)}
      </div>
    );
  }
  const s = zm.stats;
  const scenes: SceneCandidate[] = (s.candidates?.length ? s.candidates : zm.scenes) ?? [];
  const ix: FieldIndex = zm.params?.index && zm.params.index in INDEX_INFO ? zm.params.index : "ndvi";
  return (
    <div className="fp">
      <div className="fp-report">
        <div className="fp-report-map">
          <FieldScenePreview field={field} neighbours={neighbours} label={zm.source === "productivity" ? "Productivity map" : zm.name}
            overlayUrl={shapes ? null : overlay ?? src} corners={zm.corners} zones={shapes} edges={edges}
            zoneColors={Array.from({ length: zm.n_zones }, (_, i) => zoneColor(i + 1, zm.n_zones))}
            ramp={zv.view.mode === "classes" || zv.view.season >= 0 || shapes ? zoneRampCss(zm.n_zones) : PRODUCTIVITY_RAMP} rampLabels={["Low", "High"]} showLegend overlayOpacity={1}
            overlayResampling={overlay && !(zv.view.mode === "smooth" && zv.view.season < 0) ? "nearest" : "linear"}
            legendKeys={classes.length ? (
              <span className="fd-keychips" role="group" aria-label={L("Productivity zones: tap one to see it on the map", "مناطق الإنتاجية: اضغط واحدة لتراها على الخريطة")}>
                {classes.map((c) => {
                  const on = selKs(zv.view.sel).includes(c.cls);
                  const pct = grid && zv.view.season >= 0 ? seasonShares?.[c.cls - 1]?.pct ?? c.pct : c.pct;
                  return (
                    <button key={c.cls} type="button" aria-pressed={on} title={`${c.name} · ${num(c.area, 1)} ${ha}`} aria-label={`${c.name} · ${num(pct, 0)}%`}
                      onClick={() => zv.pickClass(c.cls)}>
                      <i style={{ background: zoneColor(c.cls, zm.n_zones) }} /><span className="num">{num(pct, 0)}%</span>
                    </button>
                  );
                })}
                {zv.view.sel?.type === "zone" && (
                  <button type="button" className="fd-keychips-reset" onClick={zv.clearSel} aria-label={L("Show the whole field", "إظهار الحقل كاملاً")} title={L("Show the whole field", "إظهار الحقل كاملاً")}>
                    <RotateCcw size={12} aria-hidden />
                  </button>
                )}
              </span>
            ) : undefined}
            placeholder={zm.image_url && !src && !overlay ? <span className="spinner" /> : undefined}
            topLeft={<ZoneViewCaption zm={zm} view={zv.view} where={where} season={grid?.seasons[zv.view.season]?.label ?? null} />} />
          <div className="zvb" role="toolbar" aria-label={L("Map view", "عرض الخريطة")}>
            <div className="zvb-modes" role="group" aria-label={L("Colours", "الألوان")}>
              <button type="button" aria-pressed={zv.view.mode === "classes"} onClick={() => zv.set({ mode: "classes" })}>{L("Zones", "المناطق")}</button>
              <button type="button" aria-pressed={zv.view.mode === "smooth"} onClick={() => zv.set({ mode: "smooth" })} disabled={!!shapes}>{L("Gradient", "التدرج")}</button>
            </div>
            <span className="zvb-now" aria-live="polite"><i className={zv.isDefault ? "" : "on"} aria-hidden />{viewText(zm, zv.view, where, grid?.seasons[zv.view.season]?.label ?? null)}</span>
            <button type="button" className="zvb-btn" onClick={zv.undo} disabled={!zv.canUndo}
              title={zv.canUndo ? L(`Back to the previous view (${zv.steps} kept)`, `رجوع إلى العرض السابق (${zv.steps} خطوات محفوظة)`) : L("Nothing to undo", "لا يوجد تغيير للتراجع عنه")}>
              <Undo2 size={15} aria-hidden /> {L("Undo", "تراجع")}
            </button>
            <button type="button" className="zvb-btn zvb-btn--main" onClick={zv.reset} disabled={zv.isDefault}
              title={L("Everything back to default: the whole field, all seasons, zone colours", "كل شيء إلى الافتراضي: الحقل كاملاً، كل المواسم، ألوان المناطق")}>
              <RotateCcw size={15} aria-hidden /> {L("Default", "الافتراضي")}
            </button>
          </div>
        </div>
        <div className="fp-report-side">
          <ProductivitySummary zm={zm} scenes={scenes} grid={grid} zv={zv} where={zv.view.sel?.type === "part" ? where : null} />
          <div className="fp-box">
            <div className="fp-box-head">
              <h4>Distribution of productivity zones</h4>
              {(zv.view.sel?.type === "zone" || zv.view.sel?.type === "zones") && (
                <button type="button" className="zvb-btn zvb-btn--sm" onClick={() => zv.set({ sel: null })}><RotateCcw size={13} aria-hidden /> {L("All zones", "كل المناطق")}</button>
              )}
            </div>
            <table className="fp-table fp-table--pick">
              <thead><tr><th>Productivity zone</th><th>Area</th><th>{L("Where", "أين")}</th><th className="ta-r">Yield deviation</th></tr></thead>
              <tbody>
                {classes.map((c) => {
                  const on = selKs(zv.view.sel).includes(c.cls);
                  const share = grid && zv.view.season >= 0 ? seasonShares?.[c.cls - 1] : null;
                  return (
                    <tr key={c.cls} className={on ? "is-on" : ""} aria-selected={on} tabIndex={0} onClick={() => zv.pickClass(c.cls)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); zv.pickClass(c.cls); } }}>
                      <td><span className="fp-zone"><i style={{ background: zoneColor(c.cls, zm.n_zones) }} aria-hidden /><b>{c.name}</b></span></td>
                      <td className="num">{share ? `${ha(share.ha, 2)}, ${num(share.pct, 1)}%` : `${ha(c.area, 2)}, ${num(c.pct, 1)}%`}</td>
                      <td className="subtle">{zoneSides[c.cls] ?? "—"}</td>
                      <td className="ta-r"><span className={`fp-dev ${c.rel == null ? "" : c.rel > 1 ? "is-up" : c.rel < -1 ? "is-down" : "is-mid"}`}>{c.rel == null ? "—" : `${c.rel > 0 ? "+" : ""}${num(c.rel, 0)}%`}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {grid && zv.view.season >= 0 && <p className="subtle fp-note">{L("Areas are for the season shown; yield deviation is for all seasons.", "المساحات للموسم المعروض، وانحراف الإنتاج لكل المواسم.")}</p>}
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
          {scenes.map((sc, i) => {
            const used = sc.status !== "skipped";
            const m = sc.mean_index ?? sc.mean_ndvi;
            return (
              <button type="button" key={sc.id} className={`fp-scene ${used ? "" : "is-off"}`} title={used ? "Open on the map" : REASONS[sc.reason ?? ""] ?? "Not used"}
                onClick={() => setViewing(i)} aria-label={`${date(sc.date)}${m != null ? `, ${INDEX_INFO[ix].label} ${num(m)}` : ""}, ${used ? "used" : "not used"} — open on the map`}>
                <span className={`fp-scene-mark ${used ? "is-on" : ""}`}>{used ? <Check size={11} /> : <X size={11} />}</span>
                <SceneThumb field={field} sceneId={sc.id} sceneDate={sc.date} index={ix} mean={m ?? null} />
                <span className="fp-scene-date">{new Date(`${sc.date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
                {m != null && <small className="num subtle">{`${INDEX_INFO[ix].label} ${num(m)}`}</small>}
              </button>
            );
          })}
        </div>
      ) : <p className="subtle">This map was imported or drawn — no satellite images were used.</p>}
      {viewing != null && scenes[viewing] && (
        <SceneViewer field={field} neighbours={neighbours} scenes={scenes} at={viewing} setAt={setViewing} index={ix} onClose={() => setViewing(null)} />
      )}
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

/** The prescription at a glance: each zone in its rate's colour (light = less, dark = more) and nothing else, so the
 *  picture says what the machine will do. One rate everywhere is one colour; trial check strips are hatched. */
function RxThumb({ id }: { id: string }) {
  const d = useApi<Prescription>(`/prescriptions/${id}`, [id]);
  const p = d.data;
  if (!p?.geojson) return <div className="fp-rx-thumb">{d.loading ? <span className="spinner" /> : null}</div>;
  const pr = p.products[0];
  const rate = (f: GeoJSON.Feature) => Number(f.properties?.[pr?.name ?? ""] ?? pr?.standard_rate ?? 0);
  const vals = p.geojson.features.map(rate);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const path = project(p.geojson, 300, 190);
  const strips = p.trial_geojson && p.trial?.enabled ? p.trial_geojson : null;
  return (
    <svg className="fp-rx-thumb" viewBox="0 0 300 190" aria-hidden>
      <defs>
        <pattern id={`hatch-${id}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="#FFFFFF" strokeWidth="1.4" strokeOpacity=".75" /></pattern>
        <filter id={`lift-${id}`} x="-5%" y="-5%" width="110%" height="110%"><feDropShadow dx="0" dy="1" stdDeviation="1.4" floodColor="#0E1210" floodOpacity=".25" /></filter>
      </defs>
      <g filter={`url(#lift-${id})`}>
        {p.geojson.features.map((f, i) => {
          if (!f.geometry) return null;
          const c = rateColorFor(rate(f), lo, hi);
          return <path key={i} d={path(f.geometry)} fill={c} stroke={c} strokeWidth={0.6} strokeLinejoin="round" />;
        })}
      </g>
      {strips?.features.map((f, i) => f.geometry && f.properties?.role === "control" && <path key={`s${i}`} d={path(f.geometry)} fill={`url(#hatch-${id})`} stroke="#FFFFFF" strokeOpacity=".9" strokeWidth={1} />)}
    </svg>
  );
}

/** Under the picture: the rate scale (lowest to highest, in the map's colours), or the one rate used everywhere. */
function RxKey({ lo, hi, unit, fmt }: { lo: number; hi: number; unit: string; fmt: (v: number) => string }) {
  const ar = currentLang() === "ar";
  if (!(hi > lo)) {
    return <span className="fp-rx-key"><i style={{ background: rateColorFor(lo, lo, hi) }} /><span className="num" data-no-i18n>{fmt(lo)} {unit}</span><span className="subtle">{ar ? "· نفس المعدل في كل الحقل" : "· the same rate everywhere"}</span></span>;
  }
  return (
    <span className="fp-rx-key" dir="ltr">
      <span className="num" data-no-i18n>{fmt(lo)}</span>
      <i className="fp-rx-ramp" style={{ background: `linear-gradient(90deg, ${RATE_RAMP.join(", ")})` }} />
      <span className="num" data-no-i18n>{fmt(hi)} {unit}</span>
    </span>
  );
}

export function RxGallery({ field, zoneMaps, onOpen, onNew }: { field: FieldT; zoneMaps: ZoneMapT[] | undefined; onOpen: (id: string) => void; onNew: () => void }) {
  const { can, has } = useAuth();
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
          {can("prescriptions:write") && (has("prescriptions") ? <Button variant="primary" icon={<Plus size={15} />} onClick={onNew}>{zoneMaps?.length ? "New prescription map" : "Build zones first"}</Button> : <PlanGate plan="Professional" />)}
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
                    <small className="subtle">{currentLang() === "ar" ? "مبنية على " : "Based on "}{zm ? (zm.source === "productivity" ? t("Productivity map") : zm.source === "vegetation" ? t("Vegetation map") : zm.name) : t("zones")}</small>
                    <RxThumb id={p.id} />
                    <span className="fp-rx-lines">
                      {p.summary.products.map((s, si) => {
                        const rates = s.per_zone.map((z) => z.rate);
                        const lo = rates.length ? Math.min(...rates) : s.avg_rate, hi = rates.length ? Math.max(...rates) : s.avg_rate;
                        return (
                          <span key={s.name} className="fp-rx-prod">
                            <b>{s.name}</b>
                            {si === 0 ? <RxKey lo={lo} hi={hi} unit={s.unit} fmt={fmt} /> : <span className="num" data-no-i18n>{hi > lo ? `${fmt(lo)}–${fmt(hi)}` : fmt(lo)} {s.unit}</span>}
                          </span>
                        );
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
/** The Data hub: cards for what you can bring in or record. Each card opens its own page ("← Data / …"), so the
 *  result of a click is always in view; Operations, the everyday record, stays listed under the cards. */
export function DataPage({ field, seasons, onTool, onYield }: { field: FieldT; seasons: Season[]; onTool: (t: "sampling" | "notes") => void; onYield?: () => void }) {
  const [view, setView] = useState<DataView | null>(null);
  const [sub, setSub] = useSubTab("data", ["records", "import"] as const, "records");
  const imports = [
    { id: "ec", label: "Electrical conductivity", hint: "Veris, EM38 or Shapefile surveys → soil EC map", icon: Activity, act: () => setView("ec") },
    { id: "soil", label: "Soil analysis results", hint: "Lab results per point → a map for each property", icon: TestTubes, act: () => setView("soil") },
    { id: "as_applied", label: "As-applied maps", hint: "Seed, fertiliser and spray rates the machine applied", icon: Tractor, act: () => setView("as_applied") },
    { id: "yield", label: "Yield maps", hint: "Yield-monitor files → cleaned yield map and analysis", icon: Sprout, act: () => onYield?.() },
  ] as const;
  const tiles = [
    { id: "operations", label: "Operations", hint: "Planting, spraying, fertilising, harvest records", icon: ClipboardList, act: () => setView("operations") },
    { id: "sampling", label: "Soil sampling", hint: "Sampling plans, points and lab results — on the map", icon: Shovel, act: () => onTool("sampling") },
    { id: "notes", label: "Scouting notes", hint: "Geotagged notes and photos — on the map", icon: MapPin, act: () => onTool("notes") },
    { id: "reports", label: "Reports", hint: "Field and weather reports (PDF, Word, Excel), share links and exports", icon: FileText, act: () => setView("reports") },
  ] as const;
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { scrollInside(top.current, { block: "start" }); }, [view]);
  if (view) {
    const t = [...imports, ...tiles].find((x) => x.id === view)!;
    return (
      <div className="fp" ref={top}>
        <nav className="fdx-crumbs" aria-label="Breadcrumb">
          <button type="button" className="fdx-back" onClick={() => setView(null)}><ArrowLeft size={15} /> Data</button>
          <span aria-hidden>/</span><b>{t.label}</b>
        </nav>
        {view === "operations" ? <OperationsTab field={field} seasons={seasons} />
          : view === "reports" ? <ReportsTab field={field} /> : <FieldLayers field={field} kind={view} />}
      </div>
    );
  }
  return (
    <div className="fp" ref={top}>
      <SubTabs label="Data views" value={sub} onChange={setSub} tabs={[
        { id: "records", label: "Records", Icon: ClipboardList },
        { id: "import", label: "Import field data", Icon: Activity },
      ]} />
      <div className="fp-tiles">
        {(sub === "import" ? imports : tiles).map((t) => (
          <button key={t.id} type="button" className="fp-tile" onClick={t.act}>
            <t.icon size={18} /><b>{t.label}</b><small>{t.hint}</small>
          </button>
        ))}
      </div>
      {sub === "records" && <div className="fp-box"><OperationsTab field={field} seasons={seasons} /></div>}
    </div>
  );
}

