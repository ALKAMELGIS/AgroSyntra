import { FlaskConical, Plus } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Empty, Field, Input, Modal, Select, Skeleton, Spinner, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { GisMap } from "@/gis/GisMap";
import "./trials.css";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

type TrialSummary = { id: string; field_id: string; name: string; status: string; treatments: number; plots: number };
type Trial = {
  id: string; field_id: string; name: string; objective: string; status: string;
  treatments: { id: string; name: string; description: string; is_control: boolean }[];
  plots: { id: string; label: string; treatment_id: string; area_ha: number; geometry: GeoJSON.MultiPolygon }[];
  observations: { id: string; plot_id: string; observed_on: string; metric: string; value: number }[];
  results: { treatment_id: string; metric: string; n: number; mean: number; vs_control_pct: number | null }[];
};

export default function TrialsPage() {
  const { can, has } = useAuth();
  const toast = useToast();
  const list = useApi<TrialSummary[]>("/trials");
  const fields = useApi<FieldT[]>("/fields");
  const [sel, setSel] = useState<string | null>(null);
  const trial = useApi<Trial>(sel ? `/trials/${sel}` : null);
  const [creating, setCreating] = useState(false);
  const [drawFor, setDrawFor] = useState<string | null>(null);
  const [tName, setTName] = useState("");
  const [obs, setObs] = useState({ plot_id: "", metric: "yield_t_ha", value: "", observed_on: new Date().toISOString().slice(0, 10) });

  const field = fields.data?.find((f) => f.id === trial.data?.field_id);
  const post = async (path: string, body: unknown) => {
    try { trial.setData(await api<Trial>(path, { body })); list.reload(); } catch (e) { toast(errorMessage(e), true); }
  };

  return (
    <div className="page">
      <PageHeader title="Field trials" icon={<FlaskConical size={22} />}
        sub={<span className="chip-count">Trials <b>{list.data?.length ?? "—"}</b></span>}
        actions={can("trials:write") && <Button variant="primary" icon={<Plus size={16} />} disabled={!fields.data?.length} title={fields.data && !fields.data.length ? "Add a field first" : undefined} onClick={() => (has("trials") ? setCreating(true) : toast("Trials is included in the Professional plan — see Billing to upgrade"))}>New trial</Button>} />
      {list.data && !list.data.length ? (
        <Empty icon={<FlaskConical size={28} />} title="No trials yet"
          text="A trial compares treatments on strips inside one field (rates, varieties, products), so you can measure what really pays off."
          action={can("trials:write") && !!fields.data?.length && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>Create the first trial</Button>} />
      ) : (
      <div className="grid trial-layout">
        <div className="col">
          {list.loading && <Skeleton kind="cards" rows={3} />}
          {list.data?.map((t) => (
            <button key={t.id} className={`card card-hover${sel === t.id ? " trial-item-active" : ""}`} style={{ textAlign: "left" }} onClick={() => setSel(t.id)}>
              <div className="row between"><b>{t.name}</b><Badge>{t.status}</Badge></div>
              <span className="subtle">{t.treatments} treatments · {t.plots} plots</span>
            </button>
          ))}
        </div>
        {trial.data && field ? (
          <div className="col gap-4">
            <div className="card col gap-3">
              <div className="card-head">
                <h2>{trial.data.name}</h2>
                <Badge tone={trial.data.status === "active" ? "green" : "navy"}>{trial.data.status}</Badge>
              </div>
              {trial.data.objective && <p className="muted">{trial.data.objective}</p>}
              <h3>Treatments</h3>
              <div className="row wrap">{trial.data.treatments.map((t) => <Badge key={t.id} tone={t.is_control ? "navy" : "green"}>{t.name}{t.is_control ? " (control)" : ""}</Badge>)}</div>
              {can("trials:write") && (
                <div className="row">
                  <Input placeholder="Treatment name, e.g. N +30 kg/ha" value={tName} onChange={(e) => setTName(e.target.value)} />
                  <Button onClick={() => { if (tName) { post(`/trials/${trial.data!.id}/treatments`, { name: tName, is_control: trial.data!.treatments.length === 0 }); setTName(""); } }}>Add</Button>
                </div>
              )}
            </div>
            <div className="card col gap-3">
              <div className="card-head row between wrap"><h3>Plots</h3>
                {can("trials:write") && trial.data.treatments.length > 0 && (
                  <Select style={{ width: "min(240px, 100%)" }} value="" onChange={(e) => setDrawFor(e.target.value || null)} options={[{ value: "", label: "Draw plot for…" }, ...trial.data.treatments.map((t) => ({ value: t.id, label: t.name }))]} />
                )}
              </div>
              <div style={{ height: 320, borderRadius: 14, overflow: "hidden" }}>
                <GisMap fields={[field]} selectedId={field.id} fitTo={field.bbox}
                  zones={{ fc: { type: "FeatureCollection", features: trial.data.plots.map((p, i) => ({ type: "Feature", geometry: p.geometry, properties: { zone: (trial.data!.treatments.findIndex((t) => t.id === p.treatment_id) % 3) + 1, i } })) }, n: 3 }}
                  drawing={!!drawFor} onDrawCancel={() => setDrawFor(null)}
                  onDrawComplete={(g) => { post(`/trials/${trial.data!.id}/plots`, { treatment_id: drawFor, label: `P${trial.data!.plots.length + 1}`, geometry: g }); setDrawFor(null); }} />
              </div>
            </div>
            <div className="card col gap-3">
              <div className="card-head"><h3>Observations & results</h3></div>
              {can("trials:write") && trial.data.plots.length > 0 && (
                <div className="grid grid-4">
                  <Select value={obs.plot_id} onChange={(e) => setObs({ ...obs, plot_id: e.target.value })} options={[{ value: "", label: "Plot…" }, ...trial.data.plots.map((p) => ({ value: p.id, label: `${p.label} · ${trial.data!.treatments.find((t) => t.id === p.treatment_id)?.name}` }))]} />
                  <Input value={obs.metric} onChange={(e) => setObs({ ...obs, metric: e.target.value })} aria-label="Metric" />
                  <Input type="number" step="any" placeholder="Value" value={obs.value} onChange={(e) => setObs({ ...obs, value: e.target.value })} />
                  <Button variant="primary" disabled={!obs.plot_id || obs.value === ""} onClick={() => { post(`/trials/${trial.data!.id}/observations`, { ...obs, value: Number(obs.value) }); setObs({ ...obs, value: "" }); }}>Record</Button>
                </div>
              )}
              {trial.data.results.length ? (
                <div className="table-wrap"><table className="table">
                  <thead><tr><th>Treatment</th><th>Metric</th><th>n</th><th>Mean</th><th>vs control</th></tr></thead>
                  <tbody>{trial.data.results.map((r) => (
                    <tr key={r.treatment_id + r.metric}>
                      <td>{trial.data!.treatments.find((t) => t.id === r.treatment_id)?.name}</td><td>{r.metric}</td><td>{r.n}</td><td className="num">{num(r.mean, 3)}</td>
                      <td className="num" style={{ color: (r.vs_control_pct ?? 0) >= 0 ? "var(--accent-strong)" : "var(--c-danger)" }}>{r.vs_control_pct == null ? "—" : `${r.vs_control_pct > 0 ? "+" : ""}${num(r.vs_control_pct, 1)}%`}</td>
                    </tr>))}</tbody>
                </table></div>
              ) : <Alert tone="info">Record observations (yield, plant count, NDVI…) per plot to compare treatments.</Alert>}
            </div>
          </div>
        ) : sel ? <Spinner /> : <Empty title="Select a trial" text="Pick a trial on the left to see its strips and results." />}
      </div>
      )}
      {creating && <NewTrial fields={fields.data ?? []} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); list.reload(); setSel(id); }} />}
    </div>
  );
}

function NewTrial({ fields, onClose, onCreated }: { fields: FieldT[]; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ field_id: fields[0]?.id ?? "", name: "", objective: "" });
  const save = async () => {
    try { onCreated((await api<{ id: string }>("/trials", { body: { ...f, status: "active" } })).id); } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title="New trial" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name} onClick={save}>Create</Button></>}>
      <Field label="Field"><Select value={f.field_id} onChange={(e) => setF({ ...f, field_id: e.target.value })} options={fields.map((x) => ({ value: x.id, label: x.name }))} /></Field>
      <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Hybrid comparison 2026" /></Field>
      <Field label="Objective"><textarea className="textarea" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></Field>
    </Modal>
  );
}
