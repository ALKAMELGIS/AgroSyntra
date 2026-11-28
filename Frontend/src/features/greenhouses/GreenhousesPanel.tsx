import { Plus, Search, Warehouse } from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, Button } from "@/design-system/components";
import { WorkspaceModes } from "@/features/fields/WorkspaceModes";
import type { Farm } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";
import { L, label, m2, STATUS_COLOR, STATUSES, TYPES, type Greenhouse } from "./model";
import "./greenhouses.css";

/**
 * Greenhouses tool of the fields workspace (replaces the field list while /greenhouses is open, like Sensors and Fleet):
 * the registry grouped by farm, a search, type and status filters, and Register. Each greenhouse is a field on the shared map.
 */
export function GreenhousesPanel({ list, farms, selectedId, canWrite, onOpen, onRegister }: {
  list: { data?: Greenhouse[]; error?: unknown }; farms: Farm[]; selectedId: string | null; canWrite: boolean;
  onOpen: (g: Greenhouse) => void; onRegister: () => void;
}) {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [peek, setPeek] = useState(false);
  const all = list.data ?? [];
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((g) => (!type || g.gh_type === type) && (!status || g.status === status)
      && (!s || [g.code, g.name, g.manager, g.supervisor].some((v) => v.toLowerCase().includes(s))));
  }, [all, q, type, status]);
  const groups = useMemo(() => {
    const by = new Map<string, Greenhouse[]>();
    for (const g of shown) { const k = g.farm_id ?? ""; by.set(k, [...(by.get(k) ?? []), g]); }
    return [...by.entries()].map(([k, items]) => ({ key: k, name: farms.find((f) => f.id === k)?.name ?? L("Without farm", "بدون مزرعة"), items: items.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })) }))
      .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : a.name.localeCompare(b.name)));
  }, [shown, farms]);
  const typesHere = TYPES.filter((t) => all.some((g) => g.gh_type === t.id));
  const statusesHere = STATUSES.filter((t) => all.some((g) => g.status === t.id));

  return (
    <aside className="wx-explorer fl gh-panel" aria-label={L("Greenhouses", "البيوت المحمية")} data-sheet={peek ? "peek" : "open"}>
      <button type="button" className="fl-grab" aria-label={peek ? L("Expand panel", "توسيع اللوحة") : L("Collapse panel", "طي اللوحة")} onClick={() => setPeek(!peek)}><span /></button>
      <header className="wx-explorer-head">
        <WorkspaceModes />
        <div className="row between">
          <div className="col" style={{ gap: 0 }}>
            <strong className="wx-explorer-title">{L("Greenhouses", "البيوت المحمية")}</strong>
            <span className="subtle num">{L(`${all.length} registered · ${m2(all.reduce((s, g) => s + (g.total_area_m2 ?? g.area_m2), 0))}`, `${all.length} مسجّل · ${m2(all.reduce((s, g) => s + (g.total_area_m2 ?? g.area_m2), 0))}`)}</span>
          </div>
          {canWrite && <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={onRegister}>{L("Register", "تسجيل")}</Button>}
        </div>
        {all.length > 0 && (
          <>
            <label className="gh-search"><Search size={15} aria-hidden /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Search", "بحث")} aria-label={L("Search greenhouses", "ابحث في البيوت")} /></label>
            {(typesHere.length > 1 || statusesHere.length > 1) && (
              <div className="gh-filter">
                {typesHere.length > 1 && typesHere.map((t) => <button key={t.id} type="button" className="gh-chip gh-chip--sm" aria-pressed={type === t.id} onClick={() => setType(type === t.id ? "" : t.id)}>{label(TYPES, t.id)}</button>)}
                {statusesHere.length > 1 && statusesHere.map((t) => <button key={t.id} type="button" className="gh-chip gh-chip--sm" aria-pressed={status === t.id} onClick={() => setStatus(status === t.id ? "" : t.id)}><i style={{ background: STATUS_COLOR[t.id as Greenhouse["status"]] }} />{label(STATUSES, t.id)}</button>)}
              </div>
            )}
          </>
        )}
      </header>
      {list.error ? <div className="sn-pad"><Alert tone="error">{errorMessage(list.error as Error)}</Alert></div>
        : !list.data ? <div className="sn-pad"><div className="sn-skel" /><div className="sn-skel" /></div>
        : !all.length ? (
          <div className="sn-empty">
            <span className="sn-empty-ico"><Warehouse size={26} /></span>
            <h2>{L("No greenhouses yet", "لا توجد بيوت محمية بعد")}</h2>
            <p>{L("Register a greenhouse on one of your fields, or draw it from its size.", "سجّل بيتاً محمياً على أحد حقولك، أو ارسمه من مقاساته.")}</p>
            {canWrite && <Button variant="primary" onClick={onRegister}>{L("Register a greenhouse", "تسجيل بيت محمي")}</Button>}
          </div>
        ) : !shown.length ? <div className="sn-empty sn-empty--small"><p>{L("Nothing matches your search.", "لا توجد نتائج مطابقة لبحثك.")}</p></div>
        : groups.map((grp) => (
          <section key={grp.key} className="gh-group">
            <h3 className="gh-group-title"><span className="truncate">{grp.name}</span><small className="num">{grp.items.length}</small></h3>
            <ul className="sn-list">
              {grp.items.map((g) => (
                <li key={g.id}>
                  <button type="button" className={`sn-item gh-item ${g.field_id === selectedId ? "is-sel" : ""}`} onClick={() => onOpen(g)} aria-current={g.field_id === selectedId ? "true" : undefined}>
                    <span className="sn-item-top">
                      <span className="gh-dot" style={{ background: STATUS_COLOR[g.status] }} title={label(STATUSES, g.status)} />
                      <b className="truncate"><span className="gh-code num">{g.code}</span> {g.name}</b>
                      <small className="subtle num">{m2(g.total_area_m2 ?? g.area_m2)}</small>
                    </span>
                    <span className="sn-item-sub subtle truncate">{[label(TYPES, g.gh_type), label(STATUSES, g.status), g.manager].filter(Boolean).join(" · ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </aside>
  );
}
