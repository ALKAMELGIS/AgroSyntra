import { ClipboardList, Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, Spinner } from "@/design-system/components";
import type { FieldT, Operation, Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, titleCase } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { OperationModal } from "@/features/operations/OperationModal";

export const statusTone = (s: string) => (s === "done" ? "green" : s === "in_progress" ? "warn" : s === "cancelled" ? "danger" : undefined);

export function OperationsTab({ field, seasons }: { field: FieldT; seasons: Season[] }) {
  const { can } = useAuth();
  const ops = useApi<Operation[]>(`/operations?field_id=${field.id}`);
  const [edit, setEdit] = useState<Operation | "new" | null>(null);
  if (ops.loading) return <Spinner />;
  return (
    <>
      <div className="row between">
        <h3>Field operations</h3>
        {can("operations:write") && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEdit("new")}>Operation</Button>}
      </div>
      {!ops.data?.length && <Empty icon={<ClipboardList size={28} />} title="No operations" text="Plan and record tillage, planting, fertilising, spraying and harvest." />}
      {ops.data?.map((o) => (
        <div key={o.id} className="rx-card card-hover" onClick={() => can("operations:write") && setEdit(o)}>
          <div className="row between"><b>{titleCase(o.kind)}</b><Badge tone={statusTone(o.status)}>{titleCase(o.status)}</Badge></div>
          <span className="subtle">{o.completed_date ? `Done ${date(o.completed_date)}` : `Planned ${date(o.planned_date)}`}{o.cost != null ? ` · ${o.cost} ${o.currency}` : ""}</span>
          {o.inputs.length > 0 && <span className="subtle">{o.inputs.map((i) => `${i.product} ${i.rate} ${i.unit}`).join(" · ")}</span>}
        </div>
      ))}
      {edit && <OperationModal op={edit === "new" ? null : edit} fieldId={field.id} seasons={seasons} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ops.reload(); }} />}
    </>
  );
}
