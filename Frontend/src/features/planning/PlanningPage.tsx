import { CalendarRange, ChevronDown, Plus, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { NavLink, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { Alert } from "@/design-system/components";
import { num } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";
import { cropColor } from "../fields/crops";
import { Schedule } from "./Schedule";
import { addDays, dm, inkOn, isLate, kindLabel, L, opDate, today, usePlanning, type FieldPlan } from "./planningData";
import "./planning.css";

/** The three views of planning, shared by the Season plan, the Crop rotation and the Schedule. */
export function PlanningTabs() {
  return (
    <nav className="pl-tabs" aria-label={L("Planning", "التخطيط")} data-no-i18n>
      <NavLink to="/planning" end>{L("Season plan", "خطة الموسم")}</NavLink>
      <NavLink to="/rotation" end>{L("Crop rotation", "الدورة الزراعية")}</NavLink>
      <NavLink to="/planning/schedule">{L("Schedule", "جدول الأعمال")}</NavLink>
    </nav>
  );
}

/**
 * Planning: /planning (the season plan: what grows where, the target, what is wrong, the next jobs, what to buy) and
 * /planning/schedule (every job of the season on a Gantt chart). The crop rotation keeps its page at /rotation.
 */
export default function PlanningPage() {
  const [sp, setSp] = useSearchParams();
  const data = usePlanning(sp.get("season"));
  const pick = (id: string) => { const n = new URLSearchParams(sp); n.set("season", id); setSp(n, { replace: true }); };
  const head = (title: string) => (
    <header className="pl-head" data-no-i18n>
      <div className="pl-title">
        <p>{L("Planning", "التخطيط")}{data.season ? ` · ${data.season.name}` : ""}</p>
        <h1>{title}</h1>
      </div>
      {data.seasons.length > 1 && (
        <label className="pl-season">
          <select aria-label={L("Season", "الموسم")} value={data.season?.id ?? ""} onChange={(e) => pick(e.target.value)}>
            {[...data.seasons].reverse().map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden />
        </label>
      )}
      <PlanningTabs />
    </header>
  );
  if (data.error) return <div className="pl-page"><Alert tone="error">{errorMessage(data.error)}</Alert></div>;
  return (
    <div className="pl-page">
      <Routes>
        <Route index element={<>{head(L("Season plan", "خطة الموسم"))}<SeasonPlan data={data} /></>} />
        <Route path="schedule" element={<>{head(L("Schedule", "جدول الأعمال"))}<Schedule data={data} /></>} />
      </Routes>
    </div>
  );
}

type Data = ReturnType<typeof usePlanning>;

function SeasonPlan({ data }: { data: Data }) {
  const nav = useNavigate();
  const { season, plans, loading } = data;
  const [open, setOpen] = useState<string | null>(null);
  const t = today();
  const sum = season ? data.rot.data?.summary?.[season.id] : undefined;
  const total = plans.reduce((s, p) => s + p.field.area_ha, 0);
  const planted = plans.filter((p) => p.crops.length).reduce((s, p) => s + p.field.area_ha, 0);
  const production = plans.reduce((s, p) => s + (p.production ?? 0), 0);
  const allOps = plans.flatMap((p) => p.ops);
  const done = allOps.filter((o) => o.status === "done").length;
  const late = allOps.filter(isLate).length;
  const empty = plans.filter((p) => !p.crops.length);
  const risky = plans.filter((p) => p.worst === "risk");
  const ready = plans.length ? Math.round((100 * plans.filter((p) => p.crops.length && p.worst !== "risk").length) / plans.length) : 0;
  const next = useMemo(() => plans.flatMap((p) => p.ops.filter((o) => o.status !== "done" && opDate(o)! <= addDays(t, 14)).map((o) => ({ o, p })))
    .sort((a, b) => opDate(a.o)!.localeCompare(opDate(b.o)!)).slice(0, 6), [plans, t]);
  // what to buy: planned jobs' products, rate × area
  const buy = useMemo(() => {
    const m = new Map<string, { product: string; unit: string; total: number; fields: Set<string> }>();
    for (const p of plans) for (const o of p.ops) {
      if (o.status === "done") continue;
      for (const it of o.inputs ?? []) {
        if (!it.product || it.product === "Water" || it.rate == null) continue;
        const per = /\/ha$/.test(it.unit);
        const unit = per ? it.unit.replace("/ha", "") : it.unit;
        const k = `${it.product.toLowerCase()}|${unit}`;
        const r = m.get(k) ?? { product: it.product, unit, total: 0, fields: new Set<string>() };
        r.total += per ? it.rate * (o.area_ha ?? p.field.area_ha) : it.rate;
        r.fields.add(p.field.name);
        m.set(k, r);
      }
    }
    return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 6);
  }, [plans]);
  if (loading) return <div className="pl-loading" />;
  if (!season) return (
    <div className="pl-empty"><CalendarRange size={26} /><b>{L("No season yet", "لا يوجد موسم بعد")}</b>
      <p>{L("Create a season on the Crop rotation page to plan what grows where.", "أنشئ موسماً من صفحة الدورة الزراعية لتخطط ماذا يُزرع وأين.")}</p>
      <button type="button" className="pl-btn is-primary" onClick={() => nav("/rotation/season/new")}><Plus size={15} />{L("New season", "موسم جديد")}</button></div>
  );
  const status = empty.length || risky.length;
  return (
    <div className="pl-plan" data-no-i18n>
      <section className={`pl-verdict ${status ? "is-watch" : "is-good"}`}>
        <div>
          <b>{status ? L(`The plan is ${ready}% ready`, `الخطة جاهزة بنسبة ${ready}%`) + (empty.length ? L(` — ${empty.length} field(s) without a crop`, ` — ${empty.length} حقول بلا محصول`) : "") + (risky.length ? L(`, ${risky.length} rotation risk`, `، و${risky.length} خطر في الدورة`) : "")
            : L("The plan is ready: every field has its crop and no rotation risk", "الخطة جاهزة: لكل حقل محصوله ولا خطر في الدورة")}</b>
          <p>{[...empty.map((p) => L(`${p.field.name} has no crop yet.`, `${p.field.name} بلا محصول بعد.`)), ...risky.map((p) => `${p.field.name}: ${p.notes.find((n) => n.level === "risk")?.message ?? ""}`)].slice(0, 3).join(" ")
            || L(`${season.name}: ${dm(season.start_date)} – ${dm(season.end_date)}.`, `${season.name}: ${dm(season.start_date)} – ${dm(season.end_date)}.`)}</p>
        </div>
        {status ? <button type="button" className="pl-btn" onClick={() => nav("/rotation")}>{L("Fix in Crop rotation", "عالجها في الدورة الزراعية")}</button> : null}
      </section>

      <section className="pl-kpis">
        <div><small>{L("Area planned", "المساحة المخططة")}</small><b className="num">{num(planted, 1)} <em>{L(`of ${num(total, 1)} ha`, `من ${num(total, 1)} هكتار`)}</em></b>
          <span className="pl-meter"><i style={{ width: `${total ? (100 * planted) / total : 0}%` }} /></span></div>
        <div><small>{L("Production target", "الإنتاج المستهدف")}</small><b className="num">{production ? num(production, 0) : "—"} <em>{L("t", "طن")}</em></b>
          <span>{production ? plans.filter((p) => p.production).map((p) => `${p.crops[0].crop} ${num(p.production!, 0)}`).slice(0, 3).join(" · ") : L("Add a target yield to each crop", "أضف الإنتاج المستهدف لكل محصول")}</span></div>
        <div><small>{L("Jobs this season", "أعمال الموسم")}</small><b className="num">{done} <em>{L(`done of ${allOps.length}`, `تمّت من ${allOps.length}`)}</em></b>
          <span className="pl-meter"><i style={{ width: `${allOps.length ? (100 * done) / allOps.length : 0}%` }} /></span></div>
        <div className={late ? "is-late" : ""}><small>{L("Overdue", "متأخر")}</small><b className="num">{late}</b>
          <span>{late ? L("jobs past their date", "أعمال تجاوزت موعدها") : L("nothing late", "لا شيء متأخر")}</span></div>
      </section>

      {sum && sum.crops.length > 0 && (
        <section className="pl-card">
          <h2>{L("What grows where", "ماذا يُزرع وأين")}</h2>
          <div className="pl-areabar">
            {sum.crops.map((c) => <span key={c.crop} style={{ flex: c.area_ha, background: cropColor(c.crop), color: inkOn(cropColor(c.crop)) }} title={`${c.crop} · ${num(c.area_ha, 1)} ha`}><b>{c.crop}</b><em className="num">{num(c.area_ha, 1)} {L("ha", "هـ")}</em></span>)}
            {sum.total_ha - sum.planted_ha > 0.05 && <span className="is-empty" style={{ flex: sum.total_ha - sum.planted_ha }}><b>{L("No crop", "بلا محصول")}</b><em className="num">{num(sum.total_ha - sum.planted_ha, 1)} {L("ha", "هـ")}</em></span>}
          </div>
        </section>
      )}

      <section className="pl-card pl-fields">
        <div className="pl-card-h"><h2>{L("Fields", "الحقول")}</h2><span>{L("Tap a field for its jobs", "اضغط حقلاً لعرض أعماله")}</span></div>
        <div className="pl-table" role="table">
          <div role="row" className="pl-tr pl-th">
            <span role="columnheader">{L("Field", "الحقل")}</span><span role="columnheader">{L("Before → this season", "قبله ← هذا الموسم")}</span><span role="columnheader">{L("Rotation", "الدورة")}</span>
            <span role="columnheader">{L("Sowing", "الزراعة")}</span><span role="columnheader">{L("Harvest", "الحصاد")}</span><span role="columnheader" className="num">{L("Target", "الهدف")}</span>
            <span role="columnheader" className="num">{L("Production", "الإنتاج")}</span><span role="columnheader">{L("Jobs", "الأعمال")}</span>
          </div>
          {plans.map((p) => <PlanRow key={p.field.id} p={p} open={open === p.field.id} onToggle={() => setOpen(open === p.field.id ? null : p.field.id)} names={data.names} />)}
        </div>
      </section>

      <div className="pl-two">
        <section className="pl-card">
          <div className="pl-card-h"><h2>{L("Next two weeks", "الأسبوعان القادمان")}</h2><button type="button" className="pl-link" onClick={() => nav("/planning/schedule")}>{L("Whole schedule", "كل جدول الأعمال")} ›</button></div>
          {next.length === 0 ? <p className="pl-muted">{L("No jobs planned in the next two weeks.", "لا أعمال مخططة في الأسبوعين القادمين.")}</p> : (
            <ul className="pl-list">
              {next.map(({ o, p }) => (
                <li key={o.id} className={isLate(o) ? "is-late" : ""}>
                  <span className="num pl-list-d">{isLate(o) ? L(`${-Math.round((Date.parse(o.planned_date!) - Date.parse(t)) / 864e5)} d late`, `متأخر ${-Math.round((Date.parse(o.planned_date!) - Date.parse(t)) / 864e5)} يوم`) : dm(opDate(o)!)}</span>
                  <span className="pl-list-t"><b>{kindLabel(o.kind)}{o.inputs?.[0]?.product && o.inputs[0].product !== "Water" ? ` · ${o.inputs[0].product}` : ""}</b><small>{p.field.name}{o.assignee_id && data.names.get(o.assignee_id) ? ` · ${data.names.get(o.assignee_id)}` : ""}</small></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="pl-card">
          <div className="pl-card-h"><h2>{L("To buy for the season", "ما نحتاج شراءه للموسم")}</h2></div>
          {buy.length === 0 ? <p className="pl-muted">{L("Planned jobs with a product and a rate show here, summed over the fields.", "تظهر هنا الأعمال المخططة التي لها منتج ومعدّل، مجموعة على الحقول.")}</p> : (
            <ul className="pl-list">
              {buy.map((b) => (
                <li key={b.product + b.unit}><span className="pl-list-t"><b>{b.product}</b><small>{[...b.fields].join(" · ")}</small></span><span className="num pl-buy">{num(b.total >= 1000 && b.unit === "kg" ? b.total / 1000 : b.total, b.total >= 1000 && b.unit === "kg" ? 1 : 0)} {b.total >= 1000 && b.unit === "kg" ? L("t", "طن") : b.unit}</span></li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function PlanRow({ p, open, onToggle, names }: { p: FieldPlan; open: boolean; onToggle: () => void; names: Map<string, string> }) {
  const nav = useNavigate();
  const c = p.crops[0];
  const VERDICT = { risk: [L("Risk", "خطر"), "is-risk"], caution: [L("Caution", "تنبيه"), "is-caution"], good: [L("Good", "مناسبة"), "is-good"] } as const;
  const done = p.ops.filter((o) => o.status === "done").length;
  return (
    <>
      <button type="button" role="row" className={`pl-tr ${open ? "is-open" : ""}`} onClick={onToggle} aria-expanded={open}>
        <span role="cell" className="pl-fname"><i style={{ background: c ? cropColor(c.crop) : "transparent" }} className={c ? "" : "is-none"} /><span><b>{p.field.name}</b><small className="num">{num(p.field.area_ha, 1)} {L("ha", "هكتار")}</small></span></span>
        <span role="cell" className="pl-crops">{p.prev ? <><span className="pl-prev">{p.prev}</span><span className="pl-prev" aria-hidden>{L("→", "←")}</span></> : null}{c ? <b>{c.crop}</b> : <em className="pl-none">{L("Not chosen", "لم يُحدَّد")}</em>}</span>
        <span role="cell">{p.worst ? <span className={`pl-chip ${VERDICT[p.worst][1]}`} title={p.notes.map((n) => n.message).join(" · ")}>{p.worst === "risk" && <TriangleAlert size={12} aria-hidden />}{VERDICT[p.worst][0]}</span> : <span className="pl-muted">—</span>}</span>
        <span role="cell" className="num pl-c-opt">{c?.sowing_date ? dm(c.sowing_date) : "—"}</span>
        <span role="cell" className="num pl-c-opt">{c?.harvest_date ? dm(c.harvest_date) : "—"}</span>
        <span role="cell" className="num pl-c-opt">{p.target ? `${num(p.target, 1)} ${L("t/ha", "ط/هـ")}` : "—"}</span>
        <span role="cell" className="num pl-c-opt">{p.production ? `${num(p.production, 0)} ${L("t", "طن")}` : "—"}</span>
        <span role="cell" className="num">{p.ops.length ? <>{done}/{p.ops.length}{p.late ? <em className="pl-late"> · {L(`${p.late} late`, `${p.late} متأخر`)}</em> : null}</> : !c ? <span className="pl-link" onClick={(e) => { e.stopPropagation(); nav("/rotation"); }}>{L("Choose crop", "اختر المحصول")}</span> : "—"}</span>
      </button>
      {open && (
        <div className="pl-detail">
          {p.notes.length > 0 && <ul className="pl-notes">{p.notes.map((n, i) => <li key={i} className={`is-${n.level}`}>{n.message}</li>)}</ul>}
          {p.ops.length === 0 ? <p className="pl-muted">{L("No jobs in this season yet.", "لا أعمال في هذا الموسم بعد.")}</p> : (
            <ul className="pl-list pl-list--tight">
              {p.ops.map((o) => (
                <li key={o.id} className={isLate(o) ? "is-late" : o.status === "done" ? "is-done" : ""}>
                  <span className="num pl-list-d">{dm(opDate(o)!)}</span>
                  <span className="pl-list-t"><b>{kindLabel(o.kind)}{o.inputs?.[0]?.product && o.inputs[0].product !== "Water" ? ` · ${o.inputs[0].product}` : ""}</b>
                    <small>{o.status === "done" ? L("Done", "تمّ") : isLate(o) ? L("Overdue", "متأخر") : L("Planned", "مخطط")}{o.assignee_id && names.get(o.assignee_id) ? ` · ${names.get(o.assignee_id)}` : ""}</small></span>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="pl-btn" onClick={() => nav(`/manage/${p.field.id}`)}>{L("Open the field", "افتح الحقل")}</button>
        </div>
      )}
    </>
  );
}
