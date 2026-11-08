import { ClipboardList, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Empty, Segmented, Skeleton } from "@/design-system/components";
import { PageHeader, SearchBox } from "@/design-system/PageHeader";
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
  const [q, setQ] = useState("");
  // newest first; search matches field, type, status and inputs
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const day = (o: Operation) => o.completed_date ?? o.planned_date ?? "";
    return [...(ops.data ?? [])].sort((a, b) => day(b).localeCompare(day(a))).filter((o) => !t || [names.get(o.field_id), o.kind, o.status, ...o.inputs.map((i) => i.product), o.notes]
      .some((x) => x?.toLowerCase().includes(t)));
  }, [ops.data, q, names]);
  const open = (o: Operation) => { if (can("operations:write")) setEdit(o); };
  return (
    <div className="page">
      <PageHeader title="Operations" icon={<ClipboardList size={22} />}
        sub={<span className="row wrap" style={{ gap: 6 }}><span className="chip-count">Operations <b>{ops.data?.length ?? "—"}</b></span><span className="chip-count">Fields <b>{fields.data?.length ?? "—"}</b></span></span>}
        actions={can("operations:write") && <Button variant="primary" icon={<Plus size={16} />} disabled={!fields.data?.length} title={fields.data && !fields.data.length ? "Add a field first" : undefined} onClick={() => setEdit("new")}>New operation</Button>}
        toolbar={<>
          <Segmented options={[{ id: "all", label: "All" }, { id: "planned", label: "Planned" }, { id: "in_progress", label: "In progress" }, { id: "done", label: "Done" }]} value={status} onChange={setStatus} />
          <span className="grow" />
          <SearchBox value={q} onChange={setQ} placeholder="Search field, type, product or notes" />
        </>} />
      {ops.loading ? <Skeleton rows={6} /> : !ops.data?.length ? (fields.data && !fields.data.length
        ? <Empty icon={<ClipboardList size={32} />} title="Add a field first" text="Operations are planned and recorded per field: draw or import your first field, then plan sowing, spraying or irrigation here."
            action={<Link className="btn btn-primary" to="/fields?draw=1">Add a field</Link>} />
        : <Empty icon={<ClipboardList size={32} />} title="No operations" text="Operations you plan or record on any field will appear here." />) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Field</th><th>Type</th><th>Status</th><th className="hide-sm">Planned</th><th>Completed</th><th className="hide-sm">Inputs</th><th className="hide-sm">Cost</th></tr></thead>
            <tbody>
              {!rows.length && <tr className="empty-row"><td colSpan={7}>Nothing matches your search.</td></tr>}
              {rows.map((o) => (
                <tr key={o.id} className="clickable" tabIndex={0} onClick={() => open(o)} onKeyDown={(e) => { if (e.key === "Enter") open(o); }}>
                  <td className="cell-main">{names.get(o.field_id) ?? "—"}</td>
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
      )}
      {edit && <OperationModal op={edit === "new" ? null : edit} fields={fields.data ?? []} seasons={seasons.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ops.reload(); }} />}
    </div>
  );
}
