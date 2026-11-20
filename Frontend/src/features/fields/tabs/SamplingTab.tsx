import { askConfirm } from "@/design-system/confirm";
import { Download, FlaskConical, Grid3x3, Layers, MapPinned, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { zonePalette } from "@/gis/mapStyle";
import { Alert, Badge, Button, Empty, Field, Input, Modal, Progress, Segmented, Select, Spinner, useToast } from "@/design-system/components";
import { api, download, type FieldT, type Job, type SamplePointT, type SamplingPlanT, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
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

      {sel && (
        <div className="sm-view">
          <SamplingZonesMap field={field} zm={sel} />
          <aside className="sm-side">
            {sel.stats && (
              <dl className="sm-stats">
                <div><dt>Zones</dt><dd>{sel.stats.count}</dd></div>
                <div><dt>Average size</dt><dd>{ha(sel.stats.avg_ha)}</dd></div>
                <div><dt>Smallest / largest</dt><dd>{ha(sel.stats.min_ha)} / {ha(sel.stats.max_ha)}</dd></div>
              </dl>
            )}
            {!!sel.scenes.length && (
              <div className="sm-scenes">
                <span>Built from {sel.scenes.length} clear scenes</span>
                <p>{sel.scenes.map((s) => date(s.date)).join(" · ")}</p>
              </div>
            )}
            <div className="sm-actions">
              <Button size="sm" icon={<Download size={14} />} onClick={() => download(`/zone-maps/${sel.id}/export?format=geojson`, "sampling-zones.geojson")}>GeoJSON</Button>
              <Button size="sm" icon={<Download size={14} />} onClick={() => download(`/zone-maps/${sel.id}/export?format=csv`, "sampling-zones.csv")}>CSV</Button>
              {can("prescriptions:write") && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => remove(sel.id)}>Delete</Button>}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Sampling zones on their own map, each zone coloured by how productive it was (5 classes, low red to high green). */
const SAMPLING_CLASSES = 5;
function SamplingZonesMap({ field, zm }: { field: FieldT; zm: ZoneMapT }) {
  const pal = zonePalette(SAMPLING_CLASSES);
  const fc = useMemo(() => {
    const feats = zm.geojson?.features ?? [];
    const vals = feats.map((f) => f.properties?.mean_value).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    const classOf = (v: unknown) => {
      if (typeof v !== "number" || !vals.length) return 3;
      const rank = vals.findIndex((x) => x >= v);
      return Math.min(SAMPLING_CLASSES, Math.floor((rank / vals.length) * SAMPLING_CLASSES) + 1);
    };
    return { type: "FeatureCollection", features: feats.map((f) => ({ ...f, properties: { ...f.properties, color: pal[classOf(f.properties?.mean_value) - 1] } })) } as GeoJSON.FeatureCollection;
  }, [zm.geojson, pal]);
  if (!zm.geojson) return null;
  const ramp = `linear-gradient(90deg,${pal.map((c, i) => `${c} ${(i / pal.length) * 100}% ${((i + 1) / pal.length) * 100}%`).join(",")})`;
  return (
    <div className="sm-map">
      <FieldScenePreview field={field} label={zm.name} overlayUrl={null} corners={null} zones={fc} ramp={ramp} rampLabels={["Low", "High"]} showLegend />
    </div>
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
