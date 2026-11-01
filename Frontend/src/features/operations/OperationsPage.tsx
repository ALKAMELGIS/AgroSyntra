import { ClipboardList, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, Empty, Segmented, Spinner } from "@/design-system/components";
import type { FieldT, Operation, Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, titleCase } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { statusTone } from "@/features/fields/tabs/OperationsTab";
import { OperationModal } from "./OperationModal";

export default function OperationsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"all" | "planned" | "in_progress" | "done">("all");
  const ops = useApi<Operation[]>(`/operations${status !== "all" ? `?status=${status}` : ""}`);
  const fields = useApi<FieldT[]>("/fields");
  const seasons = useApi<Season[]>("/seasons");
  const [edit, setEdit] = useState<Operation | "new" | null>(null);
  const names = useMemo(() => new Map((fields.data ?? []).map((f) => [f.id, f.name])), [fields.data]);
  return (
    <div className="page">
      <div className="row between wrap">
        <div><h1>Operations</h1></div>
        {can("operations:write") && <Button variant="primary" icon={<Plus size={16} />} disabled={!fields.data?.length} onClick={() => setEdit("new")}>New operation</Button>}
      </div>
      <Segmented options={[{ id: "all", label: "All" }, { id: "planned", label: "Planned" }, { id: "in_progress", label: "In progress" }, { id: "done", label: "Done" }]} value={status} onChange={setStatus} />
      {ops.loading ? <Spinner /> : !ops.data?.length ? <Empty icon={<ClipboardList size={32} />} title="No operations" text="Operations you plan or record on any field will appear here." /> : (
        <div className="card">
          <div className="card-head"><h3>All operations</h3><span className="subtle">{ops.data.length} total</span></div>
          <div className="table-wrap" style={{ marginTop: 16 }}>
          <table className="table">
            <thead><tr><th>Field</th><th>Type</th><th>Status</th><th className="hide-sm">Planned</th><th>Completed</th><th className="hide-sm">Inputs</th><th className="hide-sm">Cost</th></tr></thead>
            <tbody>
              {ops.data.map((o) => (
                <tr key={o.id} style={{ cursor: "pointer" }} onClick={() => can("operations:write") && setEdit(o)}>
                  <td><b>{names.get(o.field_id) ?? "—"}</b></td>
                  <td>{titleCase(o.kind)}</td>
                  <td><Badge tone={statusTone(o.status)}>{titleCase(o.status)}</Badge></td>
                  <td className="hide-sm">{date(o.planned_date)}</td>
                  <td>{date(o.completed_date)}</td>
                  <td className="subtle hide-sm">{o.inputs.map((i) => `${i.product} ${i.rate} ${i.unit}`).join(", ") || "—"}</td>
                  <td className="num hide-sm">{o.cost != null ? `${o.cost} ${o.currency}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
      {edit && <OperationModal op={edit === "new" ? null : edit} fields={fields.data ?? []} seasons={seasons.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ops.reload(); }} />}
    </div>
  );
}
