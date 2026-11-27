import { ChevronDown, ClipboardList, Plus } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Empty, Segmented, Skeleton } from "@/design-system/components";
import { PageHeader, SearchBox } from "@/design-system/PageHeader";
import type { FieldT, Operation, Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, titleCase } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { statusTone } from "@/features/fields/tabs/OperationsTab";
import { OperationModal } from "./OperationModal";
import "./operations.css";

type Group = { key: string; ops: Operation[]; day: string };
const PAGE = 40;
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const day = (o: Operation) => o.completed_date ?? o.planned_date ?? "";
const inputsOf = (o: Operation) => o.inputs.map((i) => `${i.product} ${i.rate} ${i.unit}`).join(", ");

export default function OperationsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"all" | "planned" | "in_progress" | "done">("all");
  const ops = useApi<Operation[]>(`/operations${status !== "all" ? `?status=${status}` : ""}`);
  const fields = useApi<FieldT[]>("/fields");
  const seasons = useApi<Season[]>("/seasons");
  const [edit, setEdit] = useState<Operation | "new" | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const names = useMemo(() => new Map((fields.data ?? []).map((f) => [f.id, f.name])), [fields.data]);
  const [q, setQ] = useState("");
  // newest first; the same job on the same field, day and status (irrigation rounds, scouting) is one row with its count
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = [...(ops.data ?? [])].sort((a, b) => day(b).localeCompare(day(a))).filter((o) => !t || [names.get(o.field_id), o.kind, o.status, ...o.inputs.map((i) => i.product), o.notes]
      .some((x) => x?.toLowerCase().includes(t)));
    const out: Group[] = [];
    const idx = new Map<string, Group>();
    for (const o of list) {
      const k = `${o.field_id}|${o.kind}|${o.status}|${day(o)}|${o.inputs.map((i) => i.product).join("+")}`;
      const g = idx.get(k);
      if (g) g.ops.push(o); else { const n = { key: k, ops: [o], day: day(o) }; idx.set(k, n); out.push(n); }
    }
    return out;
  }, [ops.data, q, names]);
  const open = (o: Operation) => { if (can("operations:write")) setEdit(o); };
  const pick = (g: Group) => (g.ops.length === 1 ? open(g.ops[0]) : setOpenKey(openKey === g.key ? null : g.key));
  const shown = groups.slice(0, limit);
  const total = ops.data?.length;
  return (
    <div className="page">
      <PageHeader title="Operations"
        sub={total != null && fields.data ? <span data-no-i18n>{L(`${total} operations · ${fields.data.length} fields`, `${total} عملية · ${fields.data.length} حقول`)}</span> : undefined}
        actions={can("operations:write") && <Button variant="primary" icon={<Plus size={16} />} disabled={!fields.data?.length} title={fields.data && !fields.data.length ? "Add a field first" : undefined} onClick={() => setEdit("new")}>New operation</Button>}
        toolbar={<>
          <Segmented options={[{ id: "all", label: "All" }, { id: "planned", label: "Planned" }, { id: "in_progress", label: "In progress" }, { id: "done", label: "Done" }]} value={status} onChange={(v) => { setStatus(v); setLimit(PAGE); }} />
          <span className="grow" />
          <SearchBox value={q} onChange={(v) => { setQ(v); setLimit(PAGE); }} placeholder="Search field, type, product or notes" />
        </>} />
      {ops.loading ? <Skeleton rows={6} /> : !ops.data?.length ? (fields.data && !fields.data.length
        ? <Empty icon={<ClipboardList size={32} />} title="Add a field first" text="Operations are planned and recorded per field: draw or import your first field, then plan sowing, spraying or irrigation here."
            action={<Link className="btn btn-primary" to="/fields?draw=1">Add a field</Link>} />
        : <Empty icon={<ClipboardList size={32} />} title="No operations" text="Operations you plan or record on any field will appear here." />) : (
        <>
          <div className="table-wrap op-table">
            <table className="table">
              <thead><tr><th>Field</th><th>Type</th><th>Status</th><th>Date</th><th>Inputs</th><th className="num">Cost</th></tr></thead>
              <tbody>
                {!groups.length && <tr className="empty-row"><td colSpan={6}>Nothing matches your search.</td></tr>}
                {shown.map((g) => {
                  const o = g.ops[0], many = g.ops.length > 1, isOpen = openKey === g.key;
                  return (
                    <Fragment key={g.key}>
                      <tr className="clickable" tabIndex={0} aria-expanded={many ? isOpen : undefined} onClick={() => pick(g)} onKeyDown={(e) => { if (e.key === "Enter") pick(g); }}>
                        <td className="cell-main">{names.get(o.field_id) ?? "—"}</td>
                        <td>{titleCase(o.kind)}{many && <span className="op-count num">×{g.ops.length}</span>}{many && <ChevronDown size={14} className={`op-chev ${isOpen ? "is-open" : ""}`} aria-hidden />}</td>
                        <td><Badge tone={statusTone(o.status)}>{titleCase(o.status)}</Badge></td>
                        <td className="num">{date(g.day || null)}</td>
                        <td className="subtle">{inputsOf(o) || "—"}</td>
                        <td className="num">{o.cost != null ? `${g.ops.reduce((s, x) => s + (x.cost ?? 0), 0)} ${o.currency}` : "—"}</td>
                      </tr>
                      {isOpen && g.ops.map((x, i) => (
                        <tr key={x.id} className="clickable op-sub" tabIndex={0} onClick={() => open(x)} onKeyDown={(e) => { if (e.key === "Enter") open(x); }}>
                          <td /><td className="subtle num">{titleCase(x.kind)} {i + 1}</td><td /><td className="num">{date(day(x) || null)}</td><td className="subtle">{inputsOf(x) || "—"}</td><td className="num">{x.cost != null ? `${x.cost} ${x.currency}` : "—"}</td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="op-list">
            {!groups.length && <li className="subtle">Nothing matches your search.</li>}
            {shown.map((g) => {
              const o = g.ops[0];
              return (
                <li key={g.key}>
                  <button type="button" onClick={() => (g.ops.length === 1 ? open(o) : setOpenKey(openKey === g.key ? null : g.key))}>
                    <span className="op-li-main"><b>{titleCase(o.kind)}{g.ops.length > 1 && <span className="op-count num">×{g.ops.length}</span>}</b>
                      <small>{[names.get(o.field_id), inputsOf(o)].filter(Boolean).join(" · ")}</small></span>
                    <span className="op-li-end"><Badge tone={statusTone(o.status)}>{titleCase(o.status)}</Badge><small className="num">{date(g.day || null)}</small></span>
                  </button>
                  {openKey === g.key && g.ops.length > 1 && (
                    <ul className="op-li-sub">{g.ops.map((x, i) => <li key={x.id}><button type="button" onClick={() => open(x)}><span className="num">{titleCase(x.kind)} {i + 1}</span><small className="num">{date(day(x) || null)}</small></button></li>)}</ul>
                  )}
                </li>
              );
            })}
          </ul>
          {groups.length > limit && <button type="button" className="btn btn-secondary op-more" onClick={() => setLimit(limit + PAGE)}><span data-no-i18n>{L(`Show ${Math.min(PAGE, groups.length - limit)} more`, `عرض ${Math.min(PAGE, groups.length - limit)} أخرى`)}</span></button>}
        </>
      )}
      {edit && <OperationModal op={edit === "new" ? null : edit} fields={fields.data ?? []} seasons={seasons.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ops.reload(); }} />}
    </div>
  );
}
