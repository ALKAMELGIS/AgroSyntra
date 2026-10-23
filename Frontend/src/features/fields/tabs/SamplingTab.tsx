import { Download, FlaskConical, Grid3x3, Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Empty, Field, Input, Modal, Segmented, Select, Spinner, useToast } from "@/design-system/components";
import { api, download, type FieldT, type SamplePointT, type SamplingPlanT, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

const LAB = [["ph", "pH"], ["om", "OM %"], ["n", "N mg/kg"], ["p", "P mg/kg"], ["k", "K mg/kg"]] as const;

export function SamplingTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const plans = useApi<SamplingPlanT[]>(`/fields/${field.id}/sampling-plans`);
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`);
  const [sel, setSel] = useState<string | null>(null);
  const plan = useApi<SamplingPlanT>(sel ? `/sampling-plans/${sel}` : null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SamplePointT | null>(null);

  useEffect(() => { if (!sel && plans.data?.length) setSel(plans.data[0].id); }, [plans.data, sel]);
  useEffect(() => {
    if (!plan.data?.points) return;
    setLayers({
      points: { type: "FeatureCollection", features: plan.data.points.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { number: p.number, status: p.status } })) },
      legend: { title: `${plan.data.name}`, items: [{ color: "#ffffff", label: "Pending" }, { color: "#16B364", label: "Collected / analysed" }] },
    });
    return () => setLayers({ points: null, legend: null });
  }, [plan.data, setLayers]);

  if (plans.loading) return <Spinner />;
  return (
    <>
      <div className="row between">
        <h3>Soil sampling</h3>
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
      {creating && <PlanModal field={field} zoneMaps={zms.data ?? []} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); plans.reload(); setSel(p.id); toast(`${p.point_count} sampling points placed · 1 credit`); }} />}
      {editing && <ResultsModal point={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); plan.reload(); plans.reload(); }} />}
    </>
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
