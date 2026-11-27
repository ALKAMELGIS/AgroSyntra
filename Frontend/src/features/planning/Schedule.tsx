import { ChevronDown, Download, Plus, TriangleAlert } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import { cropColor } from "../fields/crops";
import { PhoneAgenda } from "./PhoneAgenda";
import { addDays, daysBetween, dm, isLate, kindLabel, L, opDate, today, usePlanning, type FieldPlan, type Op } from "./planningData";

type Data = ReturnType<typeof usePlanning>;
type Scale = "season" | "month" | "week";
type Row =
  | { t: "group"; p: FieldPlan }
  | { t: "empty"; p: FieldPlan }
  | { t: "task"; p: FieldPlan; ops: Op[]; label: string; owner: string | null; recurring: boolean };

const TASKW = 360; // the task table beside the chart (narrower on phones, see css)
const PX: Record<Exclude<Scale, "season">, number> = { month: 9, week: 26 };

const product = (o: Op) => (o.inputs?.[0]?.product && o.inputs[0].product !== "Water" ? o.inputs[0].product : "");
const stateOf = (ops: Op[]) => ops.some(isLate) ? "late" : ops.every((o) => o.status === "done") ? "done" : ops.some((o) => o.status === "done" || o.status === "in_progress") ? "doing" : "planned";

/** Jobs of one field as Gantt rows: a job repeated three times or more (cuts, irrigation rounds) is one row of ticks. */
function taskRows(p: FieldPlan, names: Map<string, string>): Row[] {
  const by = new Map<string, Op[]>();
  for (const o of p.ops) { const k = `${o.kind}|${product(o)}`; by.set(k, [...(by.get(k) ?? []), o]); }
  const rows: Row[] = [];
  for (const ops of by.values()) {
    const owner = ops.find((o) => o.assignee_id)?.assignee_id;
    const who = owner ? names.get(owner) ?? null : null;
    const label = `${kindLabel(ops[0].kind)}${product(ops[0]) ? ` · ${product(ops[0])}` : ""}`;
    if (ops.length >= 3) rows.push({ t: "task", p, ops, label, owner: who, recurring: true });
    else for (const o of ops) rows.push({ t: "task", p, ops: [o], label, owner: o.assignee_id ? names.get(o.assignee_id) ?? null : who, recurring: false });
  }
  return rows.sort((a, b) => opDate((a as { ops: Op[] }).ops[0])!.localeCompare(opDate((b as { ops: Op[] }).ops[0])!));
}

export function Schedule({ data }: { data: Data }) {
  const nav = useNavigate();
  const { season, plans, names, loading } = data;
  const [scale, setScale] = useState<Scale>("season");
  const [fieldF, setFieldF] = useState("");
  const [ownerF, setOwnerF] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const wrap = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(900);
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setAvail(el.clientWidth));
    ro.observe(el); setAvail(el.clientWidth);
    return () => ro.disconnect();
  }, [loading, season?.id]);
  const t = today();
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)"); const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on); return () => mq.removeEventListener("change", on);
  }, []);

  const shown = plans.filter((p) => (!fieldF || p.field.id === fieldF) && (!ownerF || p.ops.some((o) => o.assignee_id === ownerF)));
  const rows: Row[] = useMemo(() => shown.flatMap((p) => {
    const g: Row = { t: p.crops.length ? "group" : "empty", p };
    if (!p.crops.length && !p.ops.length) return [g];
    if (closed.has(p.field.id)) return [g];
    return [g, ...taskRows(p, names).filter((r) => !ownerF || (r as { ops: Op[] }).ops.some((o) => o.assignee_id === ownerF))];
  }), [shown, names, closed, ownerF]);
  const owners = useMemo(() => {
    const ids = new Set(plans.flatMap((p) => p.ops.map((o) => o.assignee_id).filter(Boolean) as string[]));
    return [...ids].map((id) => [id, names.get(id) ?? "—"] as const);
  }, [plans, names]);

  if (loading) return <div className="pl-loading" />;
  if (!season) return <p className="pl-muted" style={{ padding: 24 }}>{L("Create a season first.", "أنشئ موسماً أولاً.")}</p>;
  if (phone) return <PhoneAgenda plans={plans} names={names} />;

  const start = season.start_date, end = season.end_date, days = Math.max(1, daysBetween(start, end) + 1);
  const taskW = avail < 640 ? 168 : avail < 900 ? 264 : TASKW;
  const px = scale === "season" ? Math.max(0.4, (avail - taskW - 2) / days) : PX[scale];
  const chartW = Math.round(days * px);
  const x = (d: string) => Math.max(0, Math.min(chartW, daysBetween(start, d) * px));
  const rtl = currentLang() === "ar";

  // header: years then months
  const months: { y: number; m: number; from: number; to: number }[] = [];
  for (let d = start; d <= end;) {
    const dt = new Date(`${d}T00:00:00Z`); const nx = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    months.push({ y: dt.getUTCFullYear(), m: dt.getUTCMonth(), from: x(d), to: x(nx > end ? addDays(end, 1) : nx) });
    d = nx;
  }
  const years = months.reduce<{ y: number; from: number; to: number }[]>((a, mo) => { const l = a[a.length - 1]; if (l && l.y === mo.y) l.to = mo.to; else a.push({ y: mo.y, from: mo.from, to: mo.to }); return a; }, []);
  const mName = (m: number) => new Date(Date.UTC(2026, m, 1)).toLocaleDateString(rtl ? "ar" : "en-GB", { month: scale === "season" && px * 30 < 52 ? "narrow" : "short", timeZone: "UTC" });
  const weeks = scale === "week" ? Array.from({ length: Math.ceil(days / 7) }, (_, i) => addDays(start, i * 7)) : [];

  // summary
  const all = plans.flatMap((p) => p.ops);
  const done = all.filter((o) => o.status === "done").length;
  const pct = all.length ? Math.round((100 * done) / all.length) : 0;
  const week = all.filter((o) => o.status !== "done" && opDate(o)! >= t && opDate(o)! <= addDays(t, 6)).length;
  const late = all.filter(isLate).length;
  const nextMs = plans.flatMap((p) => [...p.crops.filter((c) => c.harvest_date && c.harvest_date >= t).map((c) => ({ d: c.harvest_date!, what: L(`${c.crop} harvest`, `حصاد ${c.crop}`), f: p.field.name })),
    ...p.ops.filter((o) => o.kind === "harvest" && o.status !== "done" && opDate(o)! >= t).map((o) => ({ d: opDate(o)!, what: kindLabel("harvest"), f: p.field.name }))]).sort((a, b) => a.d.localeCompare(b.d))[0];
  const showToday = t >= start && t <= end;

  const exportCsv = () => {
    const lines = [["Field", "Crop", "Job", "Date", "Status", "Owner"].join(",")];
    for (const p of plans) for (const o of p.ops) lines.push([p.field.name, p.crops[0]?.crop ?? "", `${o.kind}${product(o) ? ` ${product(o)}` : ""}`, opDate(o), isLate(o) ? "late" : o.status, o.assignee_id ? names.get(o.assignee_id) ?? "" : ""].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv" })); a.download = `schedule-${season.name}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const toggle = (id: string) => setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const STATUS = { late: [L("Late", "متأخر"), "is-late"], done: [L("Done", "تمّ"), "is-done"], doing: [L("In progress", "جارٍ"), "is-doing"], planned: [L("Planned", "مخطط"), "is-planned"] } as const;

  return (
    <div className="pl-gantt-page" data-no-i18n>
      <section className="pl-gsum">
        <div className="pl-ring" style={{ ["--p" as string]: pct }} role="img" aria-label={L(`${pct}% of the season's jobs done`, `أُنجز ${pct}% من أعمال الموسم`)}><b className="num">{pct}%</b></div>
        <div><small>{L("Season progress", "تقدّم الموسم")}</small><b className="num">{done} / {all.length}</b><span>{L("jobs done", "عمل منجز")}</span></div>
        <div><small>{L("This week", "هذا الأسبوع")}</small><b className="num">{week}</b><span>{L("jobs due", "عمل مستحق")}</span></div>
        <div className={late ? "is-late" : ""}><small>{L("Late", "متأخر")}</small><b className="num">{late}</b><span>{late ? L("past their date", "تجاوزت موعدها") : L("on time", "في موعدها")}</span></div>
        <div><small>{L("Next milestone", "المحطة القادمة")}</small><b>{nextMs ? nextMs.what : "—"}</b><span className="num">{nextMs ? `${nextMs.f} · ${dm(nextMs.d)}` : ""}</span></div>
      </section>

      <div className="pl-gbar">
        <div className="pl-seg" role="group" aria-label={L("Scale", "المقياس")}>
          {(["week", "month", "season"] as const).map((s) => <button key={s} type="button" aria-pressed={scale === s} onClick={() => setScale(s)}>{s === "week" ? L("Week", "أسبوع") : s === "month" ? L("Month", "شهر") : L("Season", "موسم")}</button>)}
        </div>
        <label className="pl-season"><select value={fieldF} onChange={(e) => setFieldF(e.target.value)} aria-label={L("Field", "الحقل")}>
          <option value="">{L("All fields", "كل الحقول")}</option>
          {plans.map((p) => <option key={p.field.id} value={p.field.id}>{p.field.name}</option>)}
        </select><ChevronDown size={15} aria-hidden /></label>
        {owners.length > 0 && (
          <label className="pl-season"><select value={ownerF} onChange={(e) => setOwnerF(e.target.value)} aria-label={L("Owner", "المسؤول")}>
            <option value="">{L("Everyone", "الجميع")}</option>
            {owners.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select><ChevronDown size={15} aria-hidden /></label>
        )}
        <span className="pl-gbar-end">
          <button type="button" className="pl-btn" onClick={exportCsv} aria-label={L("Export the schedule (CSV)", "تصدير الجدول (CSV)")}><Download size={15} /><span className="pl-hide-sm">{L("Export", "تصدير")}</span></button>
          <button type="button" className="pl-btn is-primary" onClick={() => nav("/operations")}><Plus size={15} /><span className="pl-hide-sm">{L("New job", "عمل جديد")}</span></button>
        </span>
      </div>

      <div className="pl-gwrap" ref={wrap}>
        <div className="pl-gantt" style={{ ["--taskw" as string]: `${taskW}px`, width: taskW + chartW }}>
          <div className="pl-grow pl-ghead">
            <div className="pl-gcell"><span>{L("Job", "العمل")}</span><span className="pl-gcol-d">{L("Date", "التاريخ")}</span><span className="pl-gcol-s">{L("Status", "الحالة")}</span></div>
            <div className="pl-gtime" style={{ width: chartW }}>
              <div className="pl-gyears">{years.map((y) => <span key={y.y} style={{ insetInlineStart: y.from, width: y.to - y.from }} className="num">{y.y}</span>)}</div>
              <div className="pl-gmonths">{months.map((m) => <span key={`${m.y}-${m.m}`} style={{ insetInlineStart: m.from, width: m.to - m.from }}>{mName(m.m)}</span>)}</div>
              {weeks.length > 0 && <div className="pl-gweeks">{weeks.map((w) => <span key={w} className="num" style={{ insetInlineStart: x(w), width: 7 * px }}>{new Date(`${w}T00:00:00Z`).getUTCDate()}</span>)}</div>}
              {showToday && <span className="pl-today-pill num" style={{ insetInlineStart: x(t) }}>{dm(t)}</span>}
            </div>
          </div>
          <div className="pl-gbody">
            <div className="pl-ggrid" style={{ insetInlineStart: taskW, width: chartW }} aria-hidden>
              {months.slice(1).map((m) => <i key={`${m.y}-${m.m}`} style={{ insetInlineStart: m.from }} />)}
              {showToday && <b style={{ insetInlineStart: x(t) }} />}
            </div>
            {rows.map((r, i) => {
              const p = r.p, crop = p.crops[0], color = crop ? cropColor(crop.crop) : "var(--text-3)";
              if (r.t === "empty") return (
                <div key={`e${p.field.id}`} className="pl-grow is-empty">
                  <div className="pl-gcell"><span className="pl-gname"><i className="is-none" /><b>{p.field.name}</b><small className="num">{num(p.field.area_ha, 1)} {L("ha", "هـ")}</small></span></div>
                  <div className="pl-gtime" style={{ width: chartW }}><button type="button" className="pl-choose" onClick={() => nav("/rotation")}>{L("No crop this season — choose one", "لا محصول هذا الموسم — اختر محصولاً")}</button></div>
                </div>
              );
              if (r.t === "group") {
                const s = crop.sowing_date ?? start, h = crop.harvest_date ?? end;
                const dn = p.ops.filter((o) => o.status === "done").length;
                const st = p.ops.length ? stateOf(p.ops) : null;
                return (
                  <div key={`g${p.field.id}`} className={`pl-grow is-group ${p.late ? "has-late" : ""}`}>
                    <div className="pl-gcell">
                      <button type="button" className="pl-gname" onClick={() => toggle(p.field.id)} aria-expanded={!closed.has(p.field.id)}>
                        <i style={{ background: color }} /><b>{p.field.name}</b><small>{crop.crop} · <span className="num">{num(p.field.area_ha, 1)}</span> {L("ha", "هـ")} · <span className="num">{p.ops.length}</span> {L("jobs", "أعمال")}</small>
                      </button>
                      {st && <span className={`pl-chip pl-gcol-s ${STATUS[st][1]}`}>{STATUS[st][0]}</span>}
                    </div>
                    <div className="pl-gtime" style={{ width: chartW }}>
                      <span className="pl-sumbar" style={{ insetInlineStart: x(s), width: Math.max(6, x(h) - x(s)), ["--c" as string]: color }} title={`${crop.crop}: ${dm(s)} – ${dm(h)}`}>
                        <i style={{ width: `${p.ops.length ? (100 * dn) / p.ops.length : 0}%` }} />
                      </span>
                      {crop.harvest_date && <span className="pl-ms" style={{ insetInlineStart: x(crop.harvest_date), ["--c" as string]: color }} title={L(`Harvest ${dm(crop.harvest_date)}`, `الحصاد ${dm(crop.harvest_date)}`)} />}
                    </div>
                  </div>
                );
              }
              const st = stateOf(r.ops);
              const first = opDate(r.ops[0])!, last = opDate(r.ops[r.ops.length - 1])!;
              const ini = r.owner ? r.owner.trim().charAt(0).toUpperCase() : "";
              const minW = Math.max(14, px * 3);
              const harvest = r.ops[0].kind === "harvest" && !r.recurring;
              const lx = harvest ? x(first) + 14 : r.recurring ? x(last) + 14 : x(first) + minW + 6;
              const labelEnd = lx + r.label.length * 6.6 > chartW;
              return (
                <div key={`t${i}`} className={`pl-grow is-task ${st === "late" ? "is-late" : ""}`}>
                  <div className="pl-gcell">
                    <span className="pl-gtask">{ini ? <em className="pl-ava" title={r.owner!}>{ini}</em> : <em className="pl-ava is-none" />}<span>{r.label}{r.recurring && <small className="num"> ×{r.ops.length}</small>}</span></span>
                    <span className="pl-gcol-d num">{first === last ? dm(first) : `${dm(first)} – ${dm(last)}`}</span>
                    <span className={`pl-chip pl-gcol-s ${STATUS[st][1]}`}>{st === "late" && <TriangleAlert size={11} aria-hidden />}{STATUS[st][0]}</span>
                  </div>
                  <div className="pl-gtime" style={{ width: chartW, ["--c" as string]: color }}>
                    {r.recurring ? (
                      <>
                        <span className="pl-rline" style={{ insetInlineStart: x(first), width: Math.max(2, x(last) - x(first)) }} />
                        {r.ops.map((o, k) => <span key={o.id} className={`pl-tick ${o.status === "done" ? "is-done" : isLate(o) ? "is-late" : ""}`} style={{ insetInlineStart: x(opDate(o)!) }} title={`${r.label} ${k + 1} · ${dm(opDate(o)!)}`}>{px >= 6 ? <b className="num">{k + 1}</b> : null}</span>)}
                      </>
                    ) : harvest ? (
                      <span className={`pl-ms is-task ${st === "done" ? "is-done" : ""} ${st === "late" ? "is-late" : ""}`} style={{ insetInlineStart: x(first) }} title={`${r.label} · ${dm(first)}`} />
                    ) : (
                      <span className={`pl-bar is-${st}`} style={{ insetInlineStart: x(first), width: minW }} title={`${r.label} · ${dm(first)}`}>{st === "doing" && <i />}</span>
                    )}
                    {!labelEnd && <span className="pl-blabel" style={{ insetInlineStart: lx }}>{r.label}</span>}
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="pl-muted" style={{ padding: 20 }}>{L("No jobs match the filters.", "لا أعمال تطابق التصفية.")}</p>}
          </div>
        </div>
      </div>
      <div className="pl-glegend">
        <span><i className="pl-bar is-done" />{L("Done", "تمّ")}</span><span><i className="pl-bar is-doing" />{L("In progress", "جارٍ")}</span>
        <span><i className="pl-bar is-planned" />{L("Planned", "مخطط")}</span><span><i className="pl-bar is-late" />{L("Late", "متأخر")}</span>
        <span><i className="pl-ms is-legend" />{L("Harvest", "حصاد")}</span><span><i className="pl-tick is-legend" />{L("Repeated job", "عمل متكرر")}</span>
      </div>
    </div>
  );
}
