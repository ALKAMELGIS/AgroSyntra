import { Bookmark, Brain, CalendarClock, Check, ChevronDown, ClipboardCheck, ClipboardPlus, Droplets, FileText, Loader2, Mail, MapPin, Sprout, Table2, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useToast } from "@/design-system/components";
import { api, download } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { RecommendationsPane } from "./Recommendations";

/** What the Advisor prepared: confirmed here, carried out on the server under the user's own role. */
export type Command = {
  id: string; action: "log" | "plan" | "done" | "postpone" | "set_crop" | "note" | "send_report"; kind: string; field?: string | null; field_id?: string | null;
  date?: string; summary: string; status?: "proposed" | "confirmed" | "cancelled" | "failed"; allowed?: boolean;
  rotation?: "risk" | "caution" | "good" | null; sheet?: string; secondary?: boolean; operation_id?: string; water?: { gross_mm: number; volume_m3: number; status: string };
};
export type FarmTable = { kind: string; title: string; columns: { key: string; label: string; num: boolean }[]; rows: Record<string, string | number | null>[] };

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

const ICON: Record<Command["action"], ReactNode> = {
  log: <ClipboardCheck size={16} />, plan: <ClipboardPlus size={16} />, done: <Check size={16} />, postpone: <CalendarClock size={16} />,
  set_crop: <Sprout size={16} />, note: <MapPin size={16} />, send_report: <Mail size={16} />,
};
const DONE_LABEL = (a: Command["action"]) => ({
  log: L("Saved", "حُفظ"), plan: L("Planned", "جُدوِل"), done: L("Marked done", "سُجّل كمنجَز"), postpone: L("Postponed", "أُجّل"),
  set_crop: L("Crop set", "حُدّد المحصول"), note: L("Note pinned", "ثُبّتت الملاحظة"), send_report: L("Sent", "أُرسل"),
})[a];

function here(): Promise<{ lat: number; lon: number } | null> {
  if (!("geolocation" in navigator)) return Promise.resolve(null);
  return new Promise((res) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(null), { timeout: 6000, maximumAge: 60000 }));
}

/** Records, planned jobs, crops, notes and reports to send: nothing happens until the user confirms each one. */
export function Commands({ items, title }: { items: Command[]; title?: string }) {
  const toast = useToast();
  const [state, setState] = useState<Record<string, Command["status"] | "busy">>(() => Object.fromEntries(items.filter((c) => c.status && c.status !== "proposed").map((c) => [c.id, c.status])));
  const decide = async (c: Command, ok: boolean) => {
    setState((s) => ({ ...s, [c.id]: "busy" }));
    try {
      const body = ok && c.action === "note" ? await here() : null;
      const r = await api<{ status: Command["status"] }>(`/assistant/actions/${c.id}/${ok ? "confirm" : "cancel"}`, { method: "POST", body: body ?? undefined });
      setState((s) => ({ ...s, [c.id]: r.status }));
    } catch (e) {
      setState((s) => { const { [c.id]: _x, ...rest } = s; return rest; });
      toast(errorMessage(e), true);
    }
  };
  const open = items.filter((c) => !state[c.id] && c.allowed !== false);
  return (
    <div className="adv-cmds">
      <p className="adv-cmds-h">{title ?? L("To confirm", "بانتظار تأكيدك")}{open.length > 1 && (
        <button type="button" className="adv-cmds-all" onClick={() => open.filter((c) => !c.secondary).forEach((c) => void decide(c, true))}>{L("Confirm all", "أكّد الكل")}</button>
      )}</p>
      <ul>
        {items.map((c) => {
          const st = state[c.id];
          return (
            <li key={c.id} className={`${st ? `is-${st}` : ""}${c.secondary ? " is-secondary" : ""}`}>
              <span className="adv-cmd-ico" aria-hidden>{ICON[c.action] ?? <ClipboardPlus size={16} />}</span>
              <span className="adv-cmd-t">
                {c.summary}
                {c.rotation && <em className={`adv-rot is-${c.rotation}`}>{c.rotation === "risk" ? L("Rotation risk", "خطر في الدورة") : c.rotation === "caution" ? L("Rotation caution", "تنبيه في الدورة") : L("Good rotation", "دورة مناسبة")}</em>}
                {c.sheet && <button type="button" className="adv-cmd-link" onClick={() => void download(c.sheet!.replace(/^\/api\/v1/, ""), "scouting-sheet.pdf").catch((e) => toast(errorMessage(e), true))}><FileText size={13} aria-hidden />{L("Scouting sheet", "ورقة الكشف")}</button>}
              </span>
              {st === "confirmed" ? <span className="adv-cmd-s is-done"><Check size={14} aria-hidden />{DONE_LABEL(c.action)}</span>
                : st === "cancelled" ? <span className="adv-cmd-s">{L("Cancelled", "أُلغي")}</span>
                : st === "failed" ? <span className="adv-cmd-s is-bad">{L("Failed", "تعذّر")}</span>
                : c.allowed === false ? <span className="adv-cmd-s">{c.action === "send_report" ? L("Owner or admin confirms", "يؤكّده المالك أو المدير") : L("Needs an agronomist", "يؤكّده المهندس الزراعي")}</span>
                : (
                  <span className="adv-cmd-b">
                    <button type="button" className={c.secondary ? "adv-cmd-sec" : "adv-cmd-ok"} disabled={st === "busy"} onClick={() => void decide(c, true)}>
                      {st === "busy" ? <Loader2 size={14} className="spin" aria-hidden /> : c.secondary ? null : <Check size={14} aria-hidden />}
                      {c.action === "done" ? L("Done", "تمّ") : c.action === "postpone" ? L("Postpone", "أجّل") : c.action === "send_report" ? L("Send", "أرسل") : L("Confirm", "تأكيد")}
                    </button>
                    {!c.secondary && <button type="button" className="adv-cmd-x" disabled={st === "busy"} onClick={() => void decide(c, false)} aria-label={L("Cancel", "إلغاء")} title={L("Cancel", "إلغاء")}><X size={14} /></button>}
                  </span>
                )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function csv(t: FarmTable): string {
  const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "﻿" + [t.columns.map((c) => q(c.label)).join(","), ...t.rows.map((r) => t.columns.map((c) => q(r[c.key])).join(","))].join("\n");
}

/** A table of the whole farm, exactly as the server read it, with an Excel copy. */
export function FarmTableView({ table }: { table: FarmTable }) {
  const save = () => {
    const url = URL.createObjectURL(new Blob([csv(table)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${table.kind}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const fmt = (v: unknown) => (v == null ? "—" : typeof v === "number" ? v.toLocaleString(currentLang() === "ar" ? "ar" : "en", { maximumFractionDigits: 2 }) : String(v));
  return (
    <div className="adv-table">
      <div className="adv-table-h"><Table2 size={15} aria-hidden /><b>{table.title}</b><button type="button" className="adv-act-b" onClick={save}>Excel</button></div>
      {table.rows.length === 0 ? <p className="adv-table-empty">{L("Nothing to show yet.", "لا شيء لعرضه بعد.")}</p> : (
        <div className="adv-table-w">
          <table>
            <thead><tr>{table.columns.map((c) => <th key={c.key} className={c.num ? "num" : ""}>{c.label}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{table.columns.map((c) => <td key={c.key} className={c.num ? "num" : ""}>{fmt(r[c.key])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function MemoryNote({ facts }: { facts: string[] }) {
  return <p className="adv-mem"><Bookmark size={14} aria-hidden /><span>{facts.join(" · ")}</span></p>;
}

/** The start of the chat: today's priorities, each ready to confirm, and next week's irrigation in one tap. */
export function TodayCard({ onPlan }: { onPlan: (items: Command[]) => void }) {
  const ar = currentLang() === "ar";
  const toast = useToast();
  const t = useApi<{ items: Command[] }>(`/assistant/today?lang=${ar ? "ar" : "en"}`, [ar]);
  const [busy, setBusy] = useState(false);
  const plan = async () => {
    setBusy(true);
    try { onPlan((await api<{ items: Command[] }>(`/assistant/irrigation-week?lang=${ar ? "ar" : "en"}`, { method: "POST" })).items); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const items = t.data?.items ?? [];
  return (
    <section className="adv-today" data-no-i18n>
      <header><h4>{L("Today", "اليوم")}</h4>
        <button type="button" className="adv-act-b" onClick={() => void plan()} disabled={busy}>{busy ? <Loader2 size={14} className="spin" aria-hidden /> : <Droplets size={14} aria-hidden />}{L("Plan this week's irrigation", "خطّط ري الأسبوع")}</button>
      </header>
      {!t.data ? <p className="adv-today-empty">{L("Looking at your farm…", "أراجع مزرعتك…")}</p>
        : items.length === 0 ? <p className="adv-today-empty">{L("Nothing waiting today: no overdue jobs, no field to scout.", "لا شيء ينتظرك اليوم: لا أعمال متأخرة ولا حقول تحتاج كشفاً.")}</p>
        : <Commands items={items} title={L("First today", "أولويات اليوم")} />}
    </section>
  );
}

/** Chat-first start: what waits for the person folded into one line ("3 waiting for your OK"); a tap opens the list. */
export function TodayBar() {
  const ar = currentLang() === "ar";
  const t = useApi<{ items: Command[] }>(`/assistant/today?lang=${ar ? "ar" : "en"}`, [ar]);
  const [open, setOpen] = useState(false);
  const items = t.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section className={`adv-wait${open ? " is-open" : ""}`} data-no-i18n>
      <button type="button" className="adv-wait-bar" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <b className="num">{items.length}</b><span>{L("Waiting for your OK", "بانتظار موافقتك")}</span><em>{open ? L("Hide", "إخفاء") : L("Review", "راجِع")}<ChevronDown size={14} aria-hidden /></em>
      </button>
      {open && <Commands items={items} title="" />}
    </section>
  );
}

type Logged = { id: string; action: Command["action"]; summary: string; status: string; source: string; created_at: string; decided_at: string | null; asked_by: string | null; decided_by: string | null; result: { error?: string } };
type Fact = { id: string; text: string; updated_at: string };

/** The log of what the Advisor prepared and what became of it, and the farm's memory. */
export function ActivityPane() {
  const ar = currentLang() === "ar";
  const toast = useToast();
  const log = useApi<Logged[]>("/assistant/actions?limit=80", []);
  const mem = useApi<Fact[]>("/assistant/memory", []);
  const [fact, setFact] = useState("");
  const add = async () => {
    if (fact.trim().length < 3) return;
    try { await api("/assistant/memory", { method: "POST", body: { text: fact.trim() } }); setFact(""); mem.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const del = async (id: string) => { try { await api(`/assistant/memory/${id}`, { method: "DELETE" }); mem.reload(); } catch (e) { toast(errorMessage(e), true); } };
  const when = (s: string) => new Date(s).toLocaleString(ar ? "ar" : "en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const STATUS: Record<string, string> = { proposed: L("Waiting", "بانتظار"), confirmed: L("Confirmed", "مؤكَّد"), cancelled: L("Cancelled", "ملغى"), failed: L("Failed", "تعذّر") };
  return (
    <section className="asst-pane adv-activity" data-no-i18n>
      <div className="adv-act-col">
        <h3><Brain size={16} aria-hidden />{L("Farm memory", "ذاكرة المزرعة")}</h3>
        <p className="subtle">{L("Facts the Advisor uses in every answer: prices, quotas, rules, the team.", "معلومات يستعملها المستشار في كل إجابة: الأسعار، الحصص، القواعد، الفريق.")}</p>
        <form className="adv-mem-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input className="input" value={fact} onChange={(e) => setFact(e.target.value)} maxLength={500} placeholder={L("e.g. A bale of alfalfa sells at 45 AED", "مثال: سعر بالة البرسيم 45 درهم")} aria-label={L("New fact", "معلومة جديدة")} />
          <button type="submit" className="adv-cmd-ok" disabled={fact.trim().length < 3}>{L("Keep", "احفظ")}</button>
        </form>
        <ul className="adv-mem-list">
          {(mem.data ?? []).map((f) => (
            <li key={f.id}><span>{f.text}</span><button type="button" className="adv-cmd-x" onClick={() => void del(f.id)} aria-label={L("Forget", "احذف")} title={L("Forget", "احذف")}><Trash2 size={14} /></button></li>
          ))}
          {mem.data && mem.data.length === 0 && <li className="adv-mem-empty">{L("Nothing kept yet. Tell the Advisor “remember that …”.", "لا شيء محفوظ بعد. قل للمستشار «تذكّر أن …».")}</li>}
        </ul>
      </div>
      <RecommendationsPane />
      <div className="adv-act-col">
        <h3><ClipboardCheck size={16} aria-hidden />{L("What the Advisor did", "ما نفّذه المستشار")}</h3>
        <p className="subtle">{L("Every record, job, crop, note and report it prepared: who asked, who confirmed.", "كل تسجيل وعمل ومحصول وملاحظة وتقرير جهّزه: من طلبه ومن أكّده.")}</p>
        <ul className="adv-log">
          {(log.data ?? []).map((x) => (
            <li key={x.id} className={`is-${x.status}`}>
              <span className="adv-cmd-ico" aria-hidden>{ICON[x.action] ?? <ClipboardPlus size={16} />}</span>
              <span className="adv-log-t"><b>{x.summary}</b>
                <small>{when(x.created_at)}{x.asked_by ? ` · ${L("asked by", "طلبه")} ${x.asked_by}` : ""}{x.decided_by ? ` · ${STATUS[x.status]} ${L("by", "بواسطة")} ${x.decided_by}` : ""}{x.result?.error ? ` · ${x.result.error}` : ""}</small></span>
              <span className={`adv-log-s is-${x.status}`}>{STATUS[x.status] ?? x.status}</span>
            </li>
          ))}
          {log.data && log.data.length === 0 && <li className="adv-mem-empty">{L("Nothing yet.", "لا شيء بعد.")}</li>}
        </ul>
      </div>
    </section>
  );
}
