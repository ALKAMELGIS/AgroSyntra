import { askConfirm } from "@/design-system/confirm";
import { Download, FlaskConical, Grid3x3, Layers, MapPinned, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { zonePalette } from "@/gis/mapStyle";
import { Alert, Badge, Button, Empty, Field, Input, Modal, Progress, Segmented, Select, Spinner, useToast } from "@/design-system/components";
import { addLayers, patchLayer, type GisLayer } from "@/features/gis/store";
import { api, download, type FieldT, type Job, type SamplePointT, type SamplingPlanT, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { currentLang } from "@/lib/i18n";
import { date, ha } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

const LAB = [["ph", "pH"], ["om", "OM %"], ["n", "N mg/kg"], ["p", "P mg/kg"], ["k", "K mg/kg"]] as const;

export function SamplingTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`);
  const vraMaps = zms.data?.filter((z) => z.source !== "sampling") ?? [];
  const samplingMaps = zms.data?.filter((z) => z.source === "sampling") ?? [];

  const plans = useApi<SamplingPlanT[]>(`/fields/${field.id}/sampling-plans`);
  const [sel, setSel] = useState<string | null>(null);
  const plan = useApi<SamplingPlanT>(sel ? `/sampling-plans/${sel}` : null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SamplePointT | null>(null);

  const [selSmId, setSelSmId] = useState<string | null>(null);
  const sm = useApi<ZoneMapT>(selSmId ? `/zone-maps/${selSmId}` : null);
  const [view, setView] = useState<"map" | "plan">("map");

  useEffect(() => { if (!selSmId && samplingMaps.length) setSelSmId(samplingMaps[0].id); }, [samplingMaps, selSmId]);
  useEffect(() => { if (!sel && plans.data?.length) setSel(plans.data[0].id); }, [plans.data, sel]);

  useEffect(() => {
    if (view !== "map" || !sm.data?.geojson) return;
    setLayers({
      zones: { fc: sm.data.geojson, n: sm.data.n_zones, colorBy: "productivity" },
      legend: { title: "Soil sampling zones", ramp: "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855)", labels: ["Low", "High"] },
    });
    return () => setLayers({ zones: null, legend: null });
  }, [sm.data, view, setLayers]);

  useEffect(() => {
    if (view !== "plan" || !plan.data?.points) return;
    setLayers({
      points: { type: "FeatureCollection", features: plan.data.points.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { number: p.number, status: p.status } })) },
      legend: { title: `${plan.data.name}`, items: [{ color: "#ffffff", label: "Pending" }, { color: "#167046", label: "Collected / analysed" }] },
    });
    return () => setLayers({ points: null, legend: null });
  }, [plan.data, view, setLayers]);

  if (zms.loading || plans.loading) return <Spinner />;
  return (
    <>
      <div className="seg" style={{ flex: "none" }}>
        <button aria-pressed={view === "map"} onClick={() => setView("map")}>Soil sampling map</button>
        <button aria-pressed={view === "plan"} onClick={() => setView("plan")}>Sampling plan</button>
      </div>

      {view === "map" && (
        <SamplingMapBuilder
          field={field}
          vraMaps={vraMaps}
          samplingMaps={samplingMaps}
          selId={selSmId}
          onSelect={setSelSmId}
          sel={sm.data ?? null}
          onBuilt={(id) => { zms.reload(); setSelSmId(id); }}
        />
      )}

      {view === "plan" && (
        <>
          <div className="row between">
            <h3>Sampling plan</h3>
            {can("sampling:write") && <Button size="sm" variant="primary" icon={<FlaskConical size={15} />} onClick={() => setCreating(true)}>Sampling plan</Button>}
          </div>
          {!plans.data?.length && <Empty icon={<FlaskConical size={28} />} title="No sampling plans" text="Generate grid or zone-based sampling points, collect them with the mobile app, and enter lab results." />}
          {!!plans.data?.length && (
            <Select value={sel ?? ""} onChange={(e) => setSel(e.target.value)} options={plans.data.map((p) => ({ value: p.id, label: `${p.name} · ${p.strategy} · ${p.collected}/${p.point_count} · ${date(p.created_at)}` }))} />
          )}
          {plan.data && (
            <>
              <div className="row wrap">
                <Badge tone={plan.data.status === "completed" ? "green" : plan.data.status === "in_progress" ? "warn" : undefined}>{plan.data.status}</Badge>
                <span className="subtle">{plan.data.point_count} points · {plan.data.strategy === "grid" ? `${plan.data.params.cell_size_ha} ha grid` : `${plan.data.params.points_per_zone} per zone`} · buffer {plan.data.params.buffer_m} m</span>
                <span className="grow" />
                <Button size="sm" icon={<Download size={14} />} onClick={() => download(`/sampling-plans/${plan.data!.id}/export?format=geojson`, "sampling.geojson")}>GeoJSON</Button>
                <Button size="sm" icon={<Download size={14} />} onClick={() => download(`/sampling-plans/${plan.data!.id}/export?format=csv`, "sampling.csv")}>CSV</Button>
              </div>
              {plan.data.recommendations?.map((r, i) => <Alert key={i} tone={r.severity === "warning" ? "warning" : "info"}>{r.message}</Alert>)}
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>#</th><th>Zone</th>{LAB.map(([, l]) => <th key={l}>{l}</th>)}<th></th></tr></thead>
                  <tbody>
                    {plan.data.points?.map((p) => (
                      <tr key={p.id}>
                        <td><b>{p.number}</b></td>
                        <td>{p.zone_class ?? "—"}</td>
                        {LAB.map(([k]) => <td key={k} className="num">{p.results[k] ?? "—"}</td>)}
                        <td>{can("sampling:write") && <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>Results</Button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {creating && <PlanModal field={field} zoneMaps={vraMaps} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); plans.reload(); setSel(p.id); setView("plan"); toast(`${p.point_count} sampling points placed · 1 credit`); }} />}
      {editing && <ResultsModal point={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); plan.reload(); plans.reload(); }} />}
    </>
  );
}

function SamplingMapBuilder({ field, vraMaps, samplingMaps, selId, onSelect, sel, onBuilt }: {
  field: FieldT; vraMaps: ZoneMapT[]; samplingMaps: ZoneMapT[]; selId: string | null; onSelect: (id: string) => void; sel: ZoneMapT | null; onBuilt: (id: string) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const [matchVra, setMatchVra] = useState(false);
  const [vraId, setVraId] = useState(vraMaps[0]?.id ?? "");
  const [f, setF] = useState({ name: "Soil sampling map", zone_size_ha: 5, start_number: 1, complexity: "medium" as "low" | "medium" | "high", shape: "natural" as "natural" | "compact" });
  const [withPoints, setWithPoints] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId, (j) => {
    setJobId(null);
    if (j.status === "succeeded") { toast(`Soil sampling zones built from ${j.result.scenes} clear scenes`); finish(j.result.zone_map_id); }
    else toast(`Zone build failed: ${j.error} — credits refunded`, true);
  });

  const finish = async (zoneMapId: string) => {
    onBuilt(zoneMapId);
    setOpen(false);
    if (withPoints) {
      try {
        const p = await api<SamplingPlanT>(`/fields/${field.id}/sampling-plans`, { body: { name: `${f.name} points`, strategy: "zones", zone_map_id: zoneMapId, points_per_zone: 3, buffer_m: 8, start_number: f.start_number } });
        toast(`${p.point_count} sampling points placed on the new zones`);
      } catch (e) { toast(errorMessage(e), true); }
    }
  };

  const build = async () => {
    try {
      if (matchVra) {
        if (!vraId) { toast("Pick a productivity zone map to match", true); return; }
        const zm = await api<ZoneMapT>(`/fields/${field.id}/sampling-zones`, { body: { name: f.name, match_vra: true, source_zone_map_id: vraId } });
        toast(`${zm.zones.length} zones matched from VRA map`);
        await finish(zm.id);
      } else {
        const r = await api<Job & { async?: boolean }>(`/fields/${field.id}/sampling-zones`, { body: { name: f.name, zone_size_ha: f.zone_size_ha, complexity: f.complexity, shape: f.shape } });
        setJobId(r.id);
      }
    } catch (e) { toast(errorMessage(e), true); }
  };

  const remove = async (id: string) => {
    if (!(await askConfirm("Delete this soil sampling map?"))) return;
    await api(`/zone-maps/${id}`, { method: "DELETE" }).catch((e) => toast(errorMessage(e), true));
    onSelect("");
  };

  // the build form stays folded once a map exists; "New map" opens it
  const [open, setOpen] = useState(false);
  const showForm = can("analysis:run") && (open || !samplingMaps.length);
  return (
    <div className="sm">
      {!!samplingMaps.length && (
        <div className="sm-bar">
          <Select value={selId ?? ""} onChange={(e) => onSelect(e.target.value)} aria-label="Soil sampling map"
            options={samplingMaps.map((z) => ({ value: z.id, label: `${z.name} · ${date(z.created_at)}` }))} />
          {can("analysis:run") && <Button variant={open ? "secondary" : "primary"} icon={open ? <X size={15} /> : <Plus size={15} />} onClick={() => setOpen((v) => !v)}>{open ? "Close" : "New map"}</Button>}
        </div>
      )}

      {showForm && (
        <div className="sm-form">
          <h3>Build soil sampling map</h3>
          <label className="sm-check">
            <input type="checkbox" checked={matchVra} onChange={(e) => setMatchVra(e.target.checked)} disabled={!vraMaps.length} />
            Match with VRA zones
          </label>
          {matchVra ? (
            vraMaps.length ? (
              <Field label="VRA zone map"><Select value={vraId} onChange={(e) => setVraId(e.target.value)} options={vraMaps.map((z) => ({ value: z.id, label: z.name }))} /></Field>
            ) : <Alert tone="warning"><Layers size={16} /> No productivity zone map yet — build one in the Productivity tab first, or uncheck this to build fresh zones.</Alert>
          ) : (
            <div className="sm-fields">
              <Field label="Zone shape"><Select value={f.shape} onChange={(e) => setF({ ...f, shape: e.target.value as typeof f.shape })} options={[{ value: "natural", label: "Natural" }, { value: "compact", label: "Compact" }]} /></Field>
              <Field label="Zone size (ha)"><Input type="number" min={0.5} max={50} step={0.5} value={f.zone_size_ha} onChange={(e) => setF({ ...f, zone_size_ha: Number(e.target.value) })} /></Field>
              <Field label="Detail"><Select value={f.complexity} onChange={(e) => setF({ ...f, complexity: e.target.value as typeof f.complexity })} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} /></Field>
              <Field label="Numbering starts at"><Input type="number" min={0} value={f.start_number} onChange={(e) => setF({ ...f, start_number: Number(e.target.value) })} /></Field>
            </div>
          )}
          <div className="sm-form-foot">
            <label className="sm-check">
              <input type="checkbox" checked={withPoints} onChange={(e) => setWithPoints(e.target.checked)} />
              Also place sampling points on these zones
            </label>
            <Button variant="primary" icon={<MapPinned size={15} />} loading={!!jobId} onClick={build}>Build sampling map</Button>
          </div>
          {job && job.status !== "succeeded" && <><Progress value={job.status === "running" ? 0.5 : 0.1} /><span className="subtle">{job.status}… reading imagery and segmenting zones can take a minute.</span></>}
        </div>
      )}

      {!samplingMaps.length && !jobId && <Empty icon={<Grid3x3 size={28} />} title="No soil sampling maps" text="Build one above to get productivity-aware zones ready for lab sampling." />}

      {sel && <SamplingReport field={field} zm={sel} canDelete={can("prescriptions:write")} onDelete={() => remove(sel.id)} />}
    </div>
  );
}

/** Sampling zones coloured by how productive each was, 5 classes from low (red) to high (green). */
const SAMPLING_CLASSES = 5;
const LEVELS = ["Low", "Below average", "Average", "Above average", "High"];
const LEVELS_AR = ["منخفضة", "أقل من المتوسط", "متوسطة", "أعلى من المتوسط", "عالية"];
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
/** numbers and hectares kept left-to-right inside Arabic sentences */
const n2 = (v: number, d = 1) => `\u2066${v.toFixed(d)}\u2069`;

/** A point well inside a polygon (the zone's label spot): the grid point farthest from the edges. */
function insidePoint(g: GeoJSON.Geometry): [number, number] | null {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  if (!polys.length) return null;
  const area = (r: number[][]) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0));
  const poly = polys.reduce((m, p) => (area(p[0]) > area(m[0]) ? p : m));
  const ring = poly[0];
  const inside = (x: number, y: number) => poly.reduce((acc, r) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return acc !== c;
  }, false);
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best: [number, number] | null = null, bestD = -1;
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
    const x = x0 + ((x1 - x0) * i) / 16, y = y0 + ((y1 - y0) * j) / 16;
    if (!inside(x, y)) continue;
    let d = Infinity;
    for (const r of poly) for (const p of r) d = Math.min(d, (p[0] - x) ** 2 + (p[1] - y) ** 2);
    if (d > bestD) { bestD = d; best = [x, y]; }
  }
  return best ?? [(x0 + x1) / 2, (y0 + y1) / 2];
}

type ZoneLine = { id: string; no: number; cls: number; color: string; area: number; pct: number; uniform: number | null; center: [number, number] | null };

function SamplingReport({ field, zm, canDelete, onDelete }: { field: FieldT; zm: ZoneMapT; canDelete: boolean; onDelete: () => void }) {
  const toast = useToast();
  const pal = zonePalette(SAMPLING_CLASSES);
  const [selZone, setSelZone] = useState<string | null>(null);
  const [show, setShow] = useState<"zones" | "points">("zones");
  const plans = useApi<SamplingPlanT[]>(`/fields/${field.id}/sampling-plans`, [zm.id]);
  const planId = plans.data?.find((p) => p.zone_map_id === zm.id)?.id ?? null;
  const plan = useApi<SamplingPlanT>(planId ? `/sampling-plans/${planId}` : null);
  const start = Number(zm.params?.start_number ?? 1);

  const { fc, rows } = useMemo(() => {
    const feats = zm.geojson?.features ?? [];
    const vals = feats.map((f) => f.properties?.mean_value).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    const classOf = (v: unknown) => {
      if (typeof v !== "number" || !vals.length) return 3;
      return Math.min(SAMPLING_CLASSES, Math.floor((vals.findIndex((x) => x >= v) / vals.length) * SAMPLING_CLASSES) + 1);
    };
    const total = feats.reduce((a, f) => a + (Number(f.properties?.area_ha) || 0), 0) || 1;
    const rows: ZoneLine[] = feats.map((f) => {
      const cls = classOf(f.properties?.mean_value);
      return { id: String(f.properties?.zone_id), no: Number(f.properties?.zone) + start - 1, cls, color: pal[cls - 1], area: Number(f.properties?.area_ha) || 0,
        pct: ((Number(f.properties?.area_ha) || 0) / total) * 100, uniform: f.properties?.homogeneity_pct ?? null, center: insidePoint(f.geometry) };
    }).sort((a, b) => a.no - b.no);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const fc = { type: "FeatureCollection", features: feats.map((f) => {
      const r = byId.get(String(f.properties?.zone_id))!;
      return { ...f, properties: { ...f.properties, color: r.color, label: r.no, center: r.center, level: LEVELS[r.cls - 1] } };
    }) } as GeoJSON.FeatureCollection;
    return { fc, rows };
  }, [zm.geojson, pal, start]);

  const pts = useMemo(() => (plan.data?.points?.length ? { type: "FeatureCollection", features: plan.data.points.map((p) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { label: p.number, done: p.status !== "pending", zone: p.zone_class, lat: p.lat, lon: p.lon } })) } as GeoJSON.FeatureCollection : null), [plan.data]);

  const [adding, setAdding] = useState(false);
  const [exp, setExp] = useState(false);
  const addToMap = async () => {
    setAdding(true);
    try {
      const made: GisLayer[] = [];
      const send = async (data: GeoJSON.FeatureCollection, name: string, file: string) => {
        const form = new FormData();
        form.append("file", new Blob([JSON.stringify(data)], { type: "application/geo+json" }), file);
        form.append("name", name);
        made.push(...(await api<GisLayer[]>("/gis/layers/file", { form })));
      };
      const flat = { ...fc, features: fc.features.map((f) => ({ ...f, properties: { zone: f.properties?.label, level: f.properties?.level, area_ha: f.properties?.area_ha, color: f.properties?.color } })) };
      await send(flat, `${field.name} · soil sampling zones`, "soil-sampling-zones.geojson");
      if (pts) await send({ ...pts, features: pts.features.map((f) => ({ ...f, properties: { point: f.properties?.label, zone: f.properties?.zone, lat: f.properties?.lat, lon: f.properties?.lon } })) }, `${field.name} · sampling points`, "sampling-points.geojson");
      await addLayers(made);
      const [zl, pl] = made;
      if (zl) await patchLayer(zl.id, { style: { fill_opacity: 0.85, stroke: "#ffffff", width: 1.2, label_field: "zone" } });
      if (pl) await patchLayer(pl.id, { style: { color: "#ffffff", symbol: "circle", size: 10, label_field: "point" } });
      toast(made.length > 1 ? "Zones and sampling points added to the map layers" : "Zones added to the map layers");
    } catch (e) { toast(errorMessage(e), true); } finally { setAdding(false); }
  };

  if (!zm.geojson) return null;
  const st = zm.stats;
  const ramp = `linear-gradient(90deg,${pal.map((c, i) => `${c} ${(i / pal.length) * 100}% ${((i + 1) / pal.length) * 100}%`).join(",")})`;
  const shapeName = zm.params?.shape === "compact" ? "Compact cells" : zm.method?.startsWith("vra:") ? "Matched to productivity zones" : "Natural";
  const shapeAr = zm.params?.shape === "compact" ? "خلايا منتظمة" : zm.method?.startsWith("vra:") ? "مطابق لمناطق الإنتاجية" : "طبيعي";
  const done = plan.data?.points?.filter((p) => p.status !== "pending").length ?? 0;
  const ll = (c: [number, number] | null) => (c ? <><span>{c[1].toFixed(5)},</span> <span>{c[0].toFixed(5)}</span></> : "—");
  return (
    <section className="sm-panel">
      <header className="sm-head">
        <div className="sm-stat">
          <Grid3x3 size={16} aria-hidden />
          <b className="num">{st?.count ?? rows.length}</b>
          <span data-no-i18n>{L(`zones · ${ha(st?.avg_ha ?? 0)} avg (${(st?.min_ha ?? 0).toFixed(1)}–${(st?.max_ha ?? 0).toFixed(1)})`, `منطقة · متوسط ${n2(st?.avg_ha ?? 0)} هكتار (${n2(st?.min_ha ?? 0)}–${n2(st?.max_ha ?? 0)})`)}</span>
        </div>
        <div className="sm-stat">
          <MapPinned size={16} aria-hidden />
          <b className="num">{plan.data?.point_count ?? 0}</b>
          <span data-no-i18n>{plan.data ? L(`points · ${done} collected`, `نقطة · جُمع ${n2(done, 0)}`) : L("points · none placed yet", "نقطة · لم توضع بعد")}</span>
        </div>
        <span className="grow" />
        <div className="zvb-modes" role="group" aria-label="Show">
          <button type="button" aria-pressed={show === "zones"} onClick={() => setShow("zones")}>{L("Zones", "المناطق")}</button>
          <button type="button" aria-pressed={show === "points"} onClick={() => setShow("points")} disabled={!pts} title={pts ? undefined : L("No sampling points on this map yet", "لا توجد نقاط على هذه الخريطة بعد")}>{L("Points", "النقاط")}</button>
        </div>
        <Button size="sm" className="sm-ib" icon={<Layers size={15} />} loading={adding} onClick={addToMap} aria-label={L("Add to map layers", "إضافة إلى طبقات الخريطة")} title={L("Add to map layers", "إضافة إلى طبقات الخريطة")}><span className="sm-lbl">{L("Add to map layers", "إضافة إلى طبقات الخريطة")}</span></Button>
        <div className="sm-exp">
          <Button size="sm" className="sm-ib" icon={<Download size={15} />} aria-expanded={exp} aria-haspopup="menu" aria-label={L("Export", "تصدير")} title={L("Export", "تصدير")} onClick={() => setExp((v) => !v)}><span className="sm-lbl">{L("Export", "تصدير")}</span></Button>
          {exp && (
            <div className="sm-exp-menu" role="menu" onMouseLeave={() => setExp(false)}>
              <button type="button" role="menuitem" onClick={() => { setExp(false); download(`/zone-maps/${zm.id}/export?format=geojson`, "sampling-zones.geojson"); }}>GeoJSON <small>{L("zones for GIS", "المناطق لبرامج GIS")}</small></button>
              <button type="button" role="menuitem" onClick={() => { setExp(false); download(`/zone-maps/${zm.id}/export?format=csv`, "sampling-zones.csv"); }}>CSV <small>{L("table for Excel", "جدول لـ Excel")}</small></button>
            </div>
          )}
        </div>
        {canDelete && <button type="button" className="sm-del" onClick={onDelete} aria-label="Delete soil sampling map" title="Delete soil sampling map"><Trash2 size={15} /></button>}
      </header>

      <div className="sm-body">
        <div className="sm-map">
          <FieldScenePreview field={field} label={zm.name} overlayUrl={null} corners={null} zones={fc} ramp={ramp} rampLabels={["Low", "High"]} showLegend
            zoneLabels={show === "zones"} points={show === "points" ? pts : null} selectedZone={selZone} onZoneClick={setSelZone} />
        </div>
        {show === "points" && plan.data?.points?.length ? (
          <div className="sm-table" role="table" aria-label="Sampling points">
            <div role="row" className="sm-tr sm-tr--pts sm-th"><span role="columnheader">{L("Point", "النقطة")}</span><span role="columnheader">{L("Zone", "المنطقة")}</span><span role="columnheader">{L("Latitude, longitude", "خط العرض، خط الطول")}</span><span role="columnheader">{L("Status", "الحالة")}</span></div>
            {plan.data.points.map((p) => (
              <div role="row" key={p.id} className="sm-tr sm-tr--pts">
                <span role="cell"><b>{p.number}</b></span><span role="cell">{p.zone_class == null ? "—" : p.zone_class + start - 1}</span>
                <span role="cell" className="num sm-ll" dir="ltr">{p.lat.toFixed(6)}, {p.lon.toFixed(6)}</span><span role="cell">{p.status === "pending" ? L("To collect", "للجمع") : L("Collected", "جُمعت")}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="sm-table" role="table" aria-label="Soil sampling zones">
            <div role="row" className="sm-tr sm-th"><span role="columnheader">{L("Zone", "المنطقة")}</span><span role="columnheader">{L("Area", "المساحة")}</span><span role="columnheader">{L("Productivity", "الإنتاجية")}</span><span role="columnheader" className="sm-opt">{L("Uniform", "التجانس")}</span><span role="columnheader">{L("Centre (lat, lon)", "المركز (عرض، طول)")}</span></div>
            {rows.map((r) => (
              <button type="button" role="row" key={r.id} className={`sm-tr${selZone === r.id ? " is-sel" : ""}`} onClick={() => setSelZone(selZone === r.id ? null : r.id)} aria-pressed={selZone === r.id}>
                <span role="cell"><i style={{ background: r.color }} aria-hidden /><b>{r.no}</b></span>
                <span role="cell" className="num" data-no-i18n>{n2(r.area, 2)} {L("ha", "هكتار")} <small>{`\u2066${r.pct.toFixed(1)}%\u2069`}</small></span>
                <span role="cell" data-no-i18n>{L(LEVELS[r.cls - 1], LEVELS_AR[r.cls - 1])}</span>
                <span role="cell" className="num sm-opt">{r.uniform == null ? "—" : `${Math.round(r.uniform)}%`}</span>
                <span role="cell" className="num sm-ll" dir="ltr">{ll(r.center)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="sm-foot" data-no-i18n>{L(`${shapeName} split · ${zm.scenes.length} clear scenes: `, `تقسيم ${shapeAr} · ${n2(zm.scenes.length, 0)} صور صافية: `)}<span className="num">{zm.scenes.map((x) => date(x.date)).join(" · ")}</span></p>
    </section>
  );
}

function PlanModal({ field, zoneMaps, onClose, onCreated }: { field: FieldT; zoneMaps: ZoneMapT[]; onClose: () => void; onCreated: (p: SamplingPlanT) => void }) {
  const toast = useToast();
  const [strategy, setStrategy] = useState<"grid" | "zones">(zoneMaps.length ? "zones" : "grid");
  const [f, setF] = useState({ name: "Soil sampling", zone_map_id: zoneMaps[0]?.id ?? "", cell_size_ha: 3, points_per_zone: 3, buffer_m: 8, start_number: 1 });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { onCreated(await api<SamplingPlanT>(`/fields/${field.id}/sampling-plans`, { body: { ...f, strategy, zone_map_id: strategy === "zones" ? f.zone_map_id : null } })); }
    catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };
  const n = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  return (
    <Modal title="Soil sampling plan" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Generate points</Button></>}>
      <Segmented options={[{ id: "zones", label: "By zones" }, { id: "grid", label: "Grid" }]} value={strategy} onChange={setStrategy} />
      <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {strategy === "zones" ? (
        zoneMaps.length ? (
          <div className="grid grid-2">
            <Field label="Zone map"><Select value={f.zone_map_id} onChange={(e) => setF({ ...f, zone_map_id: e.target.value })} options={zoneMaps.map((z) => ({ value: z.id, label: z.name }))} /></Field>
            <Field label="Points per zone"><Input type="number" min={1} max={50} value={f.points_per_zone} onChange={n("points_per_zone")} /></Field>
          </div>
        ) : <Alert tone="warning"><Layers size={16} /> No zone map yet — build one in the Productivity tab or use a grid.</Alert>
      ) : (
        <Field label="Cell size (ha)" hint="One composite sample per cell"><Input type="number" min={0.25} step={0.25} value={f.cell_size_ha} onChange={n("cell_size_ha")} /></Field>
      )}
      <div className="grid grid-2">
        <Field label="Edge buffer (m)" hint="Keep points away from headlands & zone borders"><Input type="number" min={0} value={f.buffer_m} onChange={n("buffer_m")} /></Field>
        <Field label="Numbering starts at"><Input type="number" min={0} value={f.start_number} onChange={n("start_number")} /></Field>
      </div>
      <p className="subtle row"><Grid3x3 size={14} /> Points are ordered in a serpentine route for efficient collection.</p>
    </Modal>
  );
}

function ResultsModal({ point, onClose, onSaved }: { point: SamplePointT; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [r, setR] = useState<Record<string, string>>(Object.fromEntries(LAB.map(([k]) => [k, point.results[k] != null ? String(point.results[k]) : ""])));
  const save = async () => {
    const results = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)]));
    try { await api(`/sample-points/${point.id}`, { method: "PATCH", body: { results } }); onSaved(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title={`Lab results · point ${point.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid grid-2">
        {LAB.map(([k, l]) => <Field key={k} label={l}><Input type="number" step="any" value={r[k]} onChange={(e) => setR({ ...r, [k]: e.target.value })} /></Field>)}
      </div>
    </Modal>
  );
}
