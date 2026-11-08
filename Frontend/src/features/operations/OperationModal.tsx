import { askConfirm } from "@/design-system/confirm";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import { Button, Field, Input, Modal, Select, useToast } from "@/design-system/components";
import { api, type FieldT, type Operation, type Season } from "@/lib/api";
import { titleCase } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";

const KINDS = ["tillage", "planting", "fertilizing", "spraying", "irrigation", "harvest", "scouting", "other"];
const STATUSES = ["planned", "in_progress", "done", "cancelled"];

export function OperationModal({ op, fieldId, fields, seasons, onClose, onSaved }:
  { op: Operation | null; fieldId?: string; fields?: FieldT[]; seasons: Season[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    field_id: op?.field_id ?? fieldId ?? fields?.[0]?.id ?? "", season_id: op?.season_id ?? seasons[0]?.id ?? "",
    kind: op?.kind ?? "spraying", status: op?.status ?? "planned", planned_date: op ? op.planned_date ?? "" : new Date().toLocaleDateString("en-CA"), completed_date: op?.completed_date ?? "",
    cost: op?.cost != null ? String(op.cost) : "", currency: op?.currency ?? "AED", notes: op?.notes ?? "",
  });
  const [inputs, setInputs] = useState(op?.inputs ?? []);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    // marking it done fills today's date, so the record is complete without another step
    setF({ ...f, [k]: v, ...(k === "status" && v === "done" && !f.completed_date ? { completed_date: new Date().toLocaleDateString("en-CA") } : {}) });
  };

  const save = async () => {
    setBusy(true);
    const body = { ...f, season_id: f.season_id || null, planned_date: f.planned_date || null, completed_date: f.completed_date || null,
      cost: f.cost ? Number(f.cost) : null, inputs: inputs.filter((i) => i.product) };
    try {
      await api(op ? `/operations/${op.id}` : "/operations", { method: op ? "PUT" : "POST", body });
      onSaved();
    } catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!op || !(await askConfirm("Delete this operation?"))) return;
    try { await api(`/operations/${op.id}`, { method: "DELETE" }); onSaved(); }
    catch (e) { toast(errorMessage(e), true); }
  };

  return (
    <Modal title={op ? "Edit operation" : "New operation"} onClose={onClose}
      footer={<>{op && <Button variant="ghost" icon={<Trash2 size={14} />} onClick={remove}>Delete</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!f.field_id} onClick={save}>Save</Button></>}>
      {fields && <Field label="Field"><Select value={f.field_id} onChange={set("field_id")} options={fields.map((x) => ({ value: x.id, label: x.name }))} /></Field>}
      <div className="grid grid-2">
        <Field label="Type"><Select value={f.kind} onChange={set("kind")} options={KINDS.map((k) => ({ value: k, label: titleCase(k) }))} /></Field>
        <Field label="Status"><Select value={f.status} onChange={set("status")} options={STATUSES.map((k) => ({ value: k, label: titleCase(k) }))} /></Field>
        <Field label="Planned"><DateInput value={f.planned_date} onChange={(v) => setF({ ...f, planned_date: v })} aria-label="Planned" /></Field>
        <Field label="Completed"><DateInput value={f.completed_date} onChange={(v) => setF({ ...f, completed_date: v })} aria-label="Completed" /></Field>
        {seasons.length > 0 && <Field label="Season"><Select value={f.season_id} onChange={set("season_id")} options={[{ value: "", label: "—" }, ...seasons.map((s) => ({ value: s.id, label: s.name }))]} /></Field>}
        <Field label="Cost"><Input type="number" min={0} value={f.cost} onChange={set("cost")} /></Field>
      </div>
      <div className="col">
        <span className="field-label">Inputs</span>
        {inputs.map((i, idx) => (
          <div key={idx} className="row wrap">
            <Input placeholder="Product" value={i.product} onChange={(e) => setInputs(inputs.map((x, j) => j === idx ? { ...x, product: e.target.value } : x))} />
            <Input type="number" placeholder="Rate" style={{ width: 90 }} value={i.rate} onChange={(e) => setInputs(inputs.map((x, j) => j === idx ? { ...x, rate: Number(e.target.value) } : x))} />
            <Input placeholder="Unit" style={{ width: 80 }} value={i.unit} onChange={(e) => setInputs(inputs.map((x, j) => j === idx ? { ...x, unit: e.target.value } : x))} />
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setInputs(inputs.filter((_, j) => j !== idx))} aria-label="Remove input" />
          </div>
        ))}
        <Button size="sm" icon={<Plus size={14} />} style={{ alignSelf: "flex-start" }} onClick={() => setInputs([...inputs, { product: "", rate: 0, unit: "l/ha" }])}>Add input</Button>
      </div>
      <Field label="Notes"><textarea className="textarea" value={f.notes} onChange={set("notes")} /></Field>
    </Modal>
  );
}
