import { Plus, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { cropColor } from "../fields/crops";
import { addDays, daysBetween, isLate, kindLabel, L, opDate, today, type FieldPlan, type Op } from "./planningData";

type Item = { key: string; p: FieldPlan; ops: Op[]; date: string };
type Section = { id: string; title: string; late?: boolean; items: Item[] };

const product = (o: Op) => (o.inputs?.[0]?.product && o.inputs[0].product !== "Water" ? o.inputs[0].product : "");
const mondayOf = (d: string) => { const w = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; return addDays(d, -w); };
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en-GB", { ...o, timeZone: "UTC" });

/** Phone schedule: an agenda instead of the Gantt — late first, then this week, then month by month. A job repeated in a
 *  section (scouting rounds, irrigation) is one line with its count. */
export function PhoneAgenda({ plans, names }: { plans: FieldPlan[]; names: Map<string, string> }) {
  const nav = useNavigate();
  const [fieldF, setFieldF] = useState("");
  const [ownerF, setOwnerF] = useState("");
  const [showDone, setShowDone] = useState(false);
  const t = today();
  const wk0 = mondayOf(t), wk1 = addDays(wk0, 6);
  const all = plans.flatMap((p) => p.ops);
  const done = all.filter((o) => o.status === "done").length;
  const pct = all.length ? Math.round((100 * done) / all.length) : 0;
  const late = all.filter(isLate).length;
  const owners = useMemo(() => [...new Set(all.map((o) => o.assignee_id).filter(Boolean) as string[])], [all]);

  const sections = useMemo(() => {
    const map = new Map<string, Section>();
    const sec = (id: string, title: string, lateS = false) => map.get(id) ?? (map.set(id, { id, title, late: lateS, items: [] }), map.get(id)!);
    for (const p of plans) {
      if (fieldF && p.field.id !== fieldF) continue;
      for (const o of p.ops) {
        if (ownerF && o.assignee_id !== ownerF) continue;
        const d = opDate(o)!;
        let s: Section;
        if (isLate(o)) s = sec("late", L("Late", "متأخر"), true);
        else if (d >= wk0 && d <= wk1) s = sec("week", `${L("This week", "هذا الأسبوع")} · ${fmt(wk0, { day: "numeric" })}–${fmt(wk1, { day: "numeric", month: "short" })}`);
        else if (d > wk1) s = sec(d.slice(0, 7), fmt(d, { month: "long", year: d.slice(0, 4) === t.slice(0, 4) ? undefined : "numeric" }));
        else { if (!showDone) continue; s = sec("earlier", L("Earlier", "سابقاً")); }
        const k = `${p.field.id}|${o.kind}|${product(o)}|${s.id}`;
        const it = s.items.find((i) => i.key === k);
        if (it) it.ops.push(o); else s.items.push({ key: k, p, ops: [o], date: d });
      }
    }
    const order = (id: string) => (id === "late" ? "0" : id === "week" ? "1" : id === "earlier" ? "9" : `2${id}`);
    const out = [...map.values()].sort((a, b) => order(a.id).localeCompare(order(b.id)));
    for (const s of out) {
      for (const i of s.items) { i.ops.sort((a, b) => opDate(a)!.localeCompare(opDate(b)!)); i.date = s.id === "earlier" ? opDate(i.ops[i.ops.length - 1])! : opDate(i.ops[0])!; }
      s.items.sort((a, b) => (s.id === "earlier" ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
    }
    return out;
  }, [plans, fieldF, ownerF, showDone, wk0, wk1, t]);
  const earlierCount = plans.reduce((n, p) => n + p.ops.filter((o) => !isLate(o) && opDate(o)! < wk0).length, 0);

  return (
    <div className="pa" data-no-i18n>
      <section className="pa-sum">
        <svg width="36" height="36" viewBox="0 0 36 36" role="img" aria-label={L(`${pct}% of the season's jobs done`, `أُنجز ${pct}% من أعمال الموسم`)}>
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--surface-sunken)" strokeWidth="4" />
          <circle cx="18" cy="18" r="15" fill="none" stroke="var(--accent)" strokeWidth="4" strokeDasharray={`${(94.25 * pct) / 100} 94.25`} transform="rotate(-90 18 18)" />
        </svg>
        <div><b className="num">{L(`${done} of ${all.length} jobs`, `${done} من ${all.length} عملاً`)}</b><small>{L(`Season ${pct}% done`, `تقدّم الموسم ${pct}%`)}</small></div>
        {late > 0 && <span className="pa-late num">{L(`${late} late`, `${late} متأخر`)}</span>}
      </section>

      <div className="pa-filters">
        <div className="pa-chips" role="group" aria-label={L("Field", "الحقل")}>
          <button type="button" aria-pressed={!fieldF} onClick={() => setFieldF("")}>{L("All fields", "كل الحقول")}</button>
          {plans.map((p) => <button key={p.field.id} type="button" aria-pressed={fieldF === p.field.id} onClick={() => setFieldF(fieldF === p.field.id ? "" : p.field.id)}>{p.field.name}</button>)}
        </div>
        {owners.length > 0 && (
          <label className={`pa-owner ${ownerF ? "is-on" : ""}`}>
            <SlidersHorizontal size={16} aria-hidden />
            <select value={ownerF} onChange={(e) => setOwnerF(e.target.value)} aria-label={L("Owner", "المسؤول")}>
              <option value="">{L("Everyone", "الجميع")}</option>
              {owners.map((id) => <option key={id} value={id}>{names.get(id) ?? "—"}</option>)}
            </select>
          </label>
        )}
      </div>

      {sections.length === 0 && <p className="pl-muted pa-empty">{L("Nothing planned ahead.", "لا أعمال قادمة.")}</p>}
      {sections.map((s) => (
        <section key={s.id} className="pa-sec">
          <h2 className={s.late ? "is-late" : ""}>{s.title}</h2>
          <ul>
            {s.items.map((i) => {
              const o = i.ops[0], n = i.ops.length, c = i.p.crops[0];
              const dn = i.ops.filter((x) => x.status === "done").length;
              const who = i.ops.map((x) => x.assignee_id && names.get(x.assignee_id)).find(Boolean);
              const ago = s.late ? daysBetween(i.date, t) : 0;
              const st = s.late ? null : dn === n ? "done" : null;
              return (
                <li key={i.key} className={s.late ? "is-late" : ""}>
                  <span className="pa-date num"><b>{fmt(i.date, { day: "numeric" })}</b><small>{fmt(i.date, { month: "short" })}</small></span>
                  <span className="pa-what">
                    <b>{kindLabel(o.kind)}{product(o) ? ` · ${product(o)}` : ""}{n > 1 && <em className="num"> ×{n}</em>}</b>
                    <small>{[i.p.field.name, who, s.late ? L(`${ago} d late`, `منذ ${ago} يوم`) : n > 1 && dn && dn < n ? L(`${dn} of ${n} done`, `${dn} من ${n} تمّ`) : null].filter(Boolean).join(" · ")}</small>
                  </span>
                  {st === "done" ? <span className="pl-chip is-done">{L("Done", "تمّ")}</span>
                    : o.kind === "harvest" ? <i className="pa-ms" aria-label={L("Harvest", "حصاد")} />
                    : <i className="pa-dot" style={{ background: c ? cropColor(c.crop) : "var(--text-3)" }} aria-hidden />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {earlierCount > 0 && <button type="button" className="pa-more" onClick={() => setShowDone(!showDone)}>{showDone ? L("Hide earlier jobs", "إخفاء الأعمال السابقة") : L(`Show ${earlierCount} earlier jobs`, `عرض ${earlierCount} عملاً سابقاً`)}</button>}

      <div className="pa-new"><button type="button" className="pl-btn is-primary" onClick={() => nav("/operations")}><Plus size={16} />{L("New job", "عمل جديد")}</button></div>
    </div>
  );
}
