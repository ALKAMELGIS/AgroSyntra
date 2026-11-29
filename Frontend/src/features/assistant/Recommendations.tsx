import { Check, Minus, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp, X } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

export type Rec = {
  id: string; field_id: string | null; location_id: string; field: string | null; kind: string; text: string; reason: string; confidence: string;
  status: "proposed" | "accepted" | "rejected"; feedback: string; outcome: "improved" | "no_change" | "worse" | null; outcome_note: string;
  measured: { before?: { date: string; mean: number }; after?: { date: string; mean: number }; change?: number }; created_at: string;
};
type Stats = { total: { given: number; decided: number; outcomes: number }; by_kind: { kind: string; given: number; accepted: number; rejected: number; outcomes: number; improved: number; worse: number; acceptance_rate: number | null; success_rate: number | null }[] };

const KIND: Record<string, [string, string]> = {
  irrigation: ["Irrigation", "الري"], fertilizing: ["Fertilizing", "التسميد"], spraying: ["Spraying", "الرش"], scouting: ["Scouting", "الكشف"],
  harvest: ["Harvest", "الحصاد"], sampling: ["Soil sampling", "عينات التربة"], zones: ["Zones", "المناطق"], inspect: ["Inspect", "معاينة"], other: ["Other", "أخرى"],
};
export const kindLabel = (k: string) => { const x = KIND[k] ?? KIND.other; return L(x[0], x[1]); };
const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/** Accept / reject one recommendation of an answer; a rejection asks for the reason (the agent reads it next time). */
export function RecDecision({ id, onDone }: { id: string; onDone?: (s: "accepted" | "rejected") => void }) {
  const toast = useToast();
  const [state, setState] = useState<"idle" | "why" | "accepted" | "rejected" | "busy">("idle");
  const [why, setWhy] = useState("");
  const send = async (status: "accepted" | "rejected") => {
    setState("busy");
    try {
      await api(`/assistant/recommendations/${id}/decide`, { method: "POST", body: { status, feedback: status === "rejected" ? why.trim() : "" } });
      setState(status); onDone?.(status);
    } catch (e) { toast(errorMessage(e), true); setState("idle"); }
  };
  if (state === "accepted") return <span className="rec-done is-ok"><Check size={13} aria-hidden />{L("Accepted", "مقبولة")}</span>;
  if (state === "rejected") return <span className="rec-done is-no"><X size={13} aria-hidden />{L("Rejected", "مرفوضة")}</span>;
  if (state === "why") return (
    <form className="rec-why" onSubmit={(e) => { e.preventDefault(); void send("rejected"); }}>
      <input className="input" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} placeholder={L("Why not? (optional)", "لماذا؟ (اختياري)")} aria-label={L("Why not?", "لماذا؟")} />
      <button type="submit" className="adv-cmd-ok">{L("Reject", "ارفض")}</button>
      <button type="button" className="adv-cmd-x" onClick={() => setState("idle")} aria-label={L("Cancel", "إلغاء")}><X size={14} /></button>
    </form>
  );
  return (
    <span className="rec-dec" role="group" aria-label={L("Your decision", "قرارك")}>
      <button type="button" className="rec-btn" disabled={state === "busy"} onClick={() => void send("accepted")} title={L("Accept this recommendation", "قبول التوصية")} aria-label={L("Accept", "قبول")}><ThumbsUp size={14} aria-hidden /></button>
      <button type="button" className="rec-btn" disabled={state === "busy"} onClick={() => setState("why")} title={L("Reject, with the reason", "رفض مع ذكر السبب")} aria-label={L("Reject", "رفض")}><ThumbsDown size={14} aria-hidden /></button>
    </span>
  );
}

/** The recommendations log: decisions, outcomes (with NDVI before → after) and the agent's track record per kind. */
export function RecommendationsPane() {
  const toast = useToast();
  const list = useApi<Rec[]>("/assistant/recommendations?limit=60", []);
  const stats = useApi<Stats>("/assistant/recommendations/stats", []);
  const outcome = async (r: Rec, result: "improved" | "no_change" | "worse") => {
    try { await api(`/assistant/recommendations/${r.id}/outcome`, { method: "POST", body: { result } }); list.reload(); stats.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const decide = () => { list.reload(); stats.reload(); };
  const ST: Record<string, string> = { proposed: L("Waiting", "بانتظار قرارك"), accepted: L("Accepted", "مقبولة"), rejected: L("Rejected", "مرفوضة") };
  const OUT: Record<string, string> = { improved: L("Improved", "تحسّن"), no_change: L("No change", "بلا تغيير"), worse: L("Worse", "ساء") };
  return (
    <div className="adv-act-col rec-pane" data-no-i18n>
      <h3><TrendingUp size={16} aria-hidden />{L("Recommendations and outcomes", "التوصيات ونتائجها")}</h3>
      <p className="subtle">{L("What the agent advised for each location, your decision and what happened. It reads this record before it advises again.", "ما أوصى به الوكيل لكل موقع، وقرارك، وما حدث بعده. يقرأ هذا السجل قبل أن يوصي مرة أخرى.")}</p>
      {stats.data && stats.data.by_kind.length > 0 && (
        <table className="rec-stats">
          <thead><tr><th>{L("Advice", "التوصية")}</th><th className="num">{L("Given", "أُعطيت")}</th><th className="num">{L("Accepted", "قُبلت")}</th><th className="num">{L("Worked", "نجحت")}</th></tr></thead>
          <tbody>{stats.data.by_kind.map((s) => (
            <tr key={s.kind}><td>{kindLabel(s.kind)}</td><td className="num">{s.given}</td><td className="num">{pct(s.acceptance_rate)}</td><td className="num" title={L(`${s.outcomes} outcome(s) recorded`, `${s.outcomes} نتيجة مسجّلة`)}>{pct(s.success_rate)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <ul className="rec-list">
        {(list.data ?? []).map((r) => (
          <li key={r.id} className={`is-${r.status}`}>
            <div className="rec-top">
              {r.location_id && <b className="rec-loc" dir="ltr">{r.location_id}</b>}
              <span className="rec-kind">{kindLabel(r.kind)}</span>
              <span className={`rec-st is-${r.status}`}>{r.outcome ? OUT[r.outcome] : ST[r.status]}</span>
            </div>
            <p className="rec-text">{r.text}</p>
            {r.feedback && <p className="rec-fb">“{r.feedback}”</p>}
            {r.measured.change != null && (
              <p className="rec-meas num" dir="ltr">NDVI {r.measured.before!.mean.toFixed(2)} → {r.measured.after!.mean.toFixed(2)} ({r.measured.change >= 0 ? "+" : ""}{r.measured.change.toFixed(2)})</p>
            )}
            {r.status === "proposed" && <RecDecision id={r.id} onDone={decide} />}
            {r.status === "accepted" && !r.outcome && (
              <span className="rec-dec" role="group" aria-label={L("What happened?", "ماذا حدث؟")}>
                <span className="subtle">{L("What happened?", "ماذا حدث؟")}</span>
                <button type="button" className="rec-btn" onClick={() => void outcome(r, "improved")} aria-label={OUT.improved} title={OUT.improved}><TrendingUp size={14} aria-hidden /></button>
                <button type="button" className="rec-btn" onClick={() => void outcome(r, "no_change")} aria-label={OUT.no_change} title={OUT.no_change}><Minus size={14} aria-hidden /></button>
                <button type="button" className="rec-btn" onClick={() => void outcome(r, "worse")} aria-label={OUT.worse} title={OUT.worse}><TrendingDown size={14} aria-hidden /></button>
              </span>
            )}
          </li>
        ))}
        {list.data && list.data.length === 0 && <li className="adv-mem-empty">{L("No recommendations yet. Ask about a field.", "لا توجد توصيات بعد. اسأل عن حقل.")}</li>}
      </ul>
    </div>
  );
}
