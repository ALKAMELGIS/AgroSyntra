import { Check, ChevronDown, ClipboardPlus, Droplets, FlaskConical, LayoutGrid, Map as MapIcon, MessageSquarePlus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";

/** The Advisor's answer as data: a headline, up to 3 facts, up to 3 actions tied to fields, what is missing, sources. */
export type Fact = { label: string; value: string; unit?: string; note?: string; tone?: "good" | "warn" | "bad" | "neutral" };
export type Act = { text: string; kind: "irrigation" | "map" | "zones" | "sampling" | "task" | "field" | "none"; field_id?: string; field?: string; op?: string; date?: string };
export type Card = { headline: string; facts: Fact[]; body?: string; actions: Act[]; missing: string[]; sources: { label: string; date?: string | null; kind: "farm" | "general" }[]; follow_ups?: string[]; checked?: boolean };
export type Used = { tool: string; field: string | null; as_of: string | null; kind: "farm" | "general"; empty: boolean };

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

export function shortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { day: "numeric", month: "short" });
}

const ACT_ICON: Record<string, ReactNode> = {
  irrigation: <Droplets size={14} aria-hidden />, map: <MapIcon size={14} aria-hidden />, field: <MapIcon size={14} aria-hidden />,
  zones: <LayoutGrid size={14} aria-hidden />, sampling: <FlaskConical size={14} aria-hidden />, task: <ClipboardPlus size={14} aria-hidden />,
};
const actLabel = (k: Act["kind"]) => ({
  irrigation: L("Plan irrigation", "خطّط الري"), map: L("Open the field", "افتح الحقل"), field: L("Open the field", "افتح الحقل"),
  zones: L("Open zones", "افتح المناطق"), sampling: L("Plan samples", "خطة عينات"), task: L("Add task", "أضف مهمة"), none: "",
})[k];

/** One answer: the line that answers, the numbers, what to do (each a button that does it), what is missing, sources. */
export function AnswerCard({ card, dir, onNavigate }: { card: Card; dir: "rtl" | "ltr"; onNavigate?: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [done, setDone] = useState<Record<number, boolean>>({});
  async function run(a: Act, i: number) {
    if (!a.field_id) return;
    if (a.kind === "task") {
      try {
        await api("/operations", { method: "POST", body: { field_id: a.field_id, kind: a.op || "other", status: "planned", planned_date: a.date, notes: a.text } });
        setDone((d) => ({ ...d, [i]: true }));
        toast(L(`Task added to ${a.field}`, `أُضيفت المهمة إلى ${a.field}`));
      } catch (e) { toast(errorMessage(e), true); }
      return;
    }
    const tab = a.kind === "irrigation" ? "?tab=irrigation" : a.kind === "zones" ? "?tab=zones" : a.kind === "sampling" ? "?tab=sampling" : "";
    onNavigate?.();
    nav(`/fields/${a.field_id}${tab}`);
  }
  const farm = card.sources.filter((s) => s.kind === "farm");
  const general = card.sources.filter((s) => s.kind === "general");
  return (
    <article className="adv-card" dir={dir} data-no-i18n>
      <h4 className="adv-head">{card.headline}</h4>
      {card.facts.length > 0 && (
        <div className="adv-facts">
          {card.facts.map((f, i) => (
            <span key={i} className="adv-fact">
              <span className="adv-fact-l">{f.label}</span>
              <b dir="ltr">{f.value}{f.unit && <small> {f.unit}</small>}</b>
              {f.note && <span className={`adv-fact-n is-${f.tone || "neutral"}`}>{f.note}</span>}
            </span>
          ))}
        </div>
      )}
      {card.body && <p className="adv-body">{card.body}</p>}
      {card.actions.length > 0 && (
        <ol className="adv-acts">
          {card.actions.map((a, i) => (
            <li key={i}>
              <span className="adv-n">{i + 1}</span>
              <span className="adv-act-t">{a.text}</span>
              {a.kind !== "none" && a.field_id && (
                <button type="button" className={`adv-act-b${done[i] ? " is-done" : ""}`} disabled={done[i]} onClick={() => void run(a, i)}>
                  {done[i] ? <Check size={14} aria-hidden /> : ACT_ICON[a.kind]}{done[i] ? L("Added", "أُضيفت") : actLabel(a.kind)}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {card.missing.length > 0 && (
        <p className="adv-miss"><i aria-hidden /><span><b>{L("Missing: ", "ينقص: ")}</b>{card.missing.join(L("; ", "؛ "))}</span></p>
      )}
      {card.checked === false && <p className="adv-warn">{L("A number in the first line could not be matched to your data: check it before acting.", "رقم في السطر الأول لم يُطابَق مع بياناتك: تحقّق منه قبل التنفيذ.")}</p>}
      {(farm.length > 0 || general.length > 0) && (
        <div className="adv-src">
          {farm.length > 0 && <span className="adv-src-k">{L("Your data:", "من بياناتك:")}</span>}
          {farm.map((s, i) => <span key={`f${i}`} className="adv-chip">{s.label}{s.date ? ` · ${shortDate(s.date)}` : ""}</span>)}
          {general.length > 0 && <span className="adv-src-k">{L("General:", "معرفة عامة:")}</span>}
          {general.map((s, i) => <span key={`g${i}`} className="adv-chip is-general">{s.label}</span>)}
        </div>
      )}
    </article>
  );
}

/* ---------- conversations, kept on this device */
export type Conv<M> = { id: string; title: string; at: number; msgs: M[] };
const CKEY = "ags.advisor.convs";
const CUR = "ags.advisor.current";
export function loadConvs<M>(): Conv<M>[] {
  try { return JSON.parse(localStorage.getItem(CKEY) || "[]"); } catch { return []; }
}
export function saveConvs<M>(c: Conv<M>[]) {
  try { localStorage.setItem(CKEY, JSON.stringify(c.slice(0, 20))); } catch { /* storage blocked or full */ }
}
export function currentConv(): string | null { try { return localStorage.getItem(CUR); } catch { return null; } }
export function setCurrentConv(id: string) { try { localStorage.setItem(CUR, id); } catch { /* storage blocked */ } }
export const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function ConvList<M>({ convs, current, onPick, onNew, onDelete }: {
  convs: Conv<M>[]; current: string; onPick: (id: string) => void; onNew: () => void; onDelete: (id: string) => void;
}) {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const list = convs.filter((c) => c.msgs.length > 0);
  const today = list.filter((c) => c.at >= day.getTime());
  const older = list.filter((c) => c.at < day.getTime());
  const row = (c: Conv<M>) => (
    <li key={c.id} className={c.id === current ? "on" : ""}>
      <button type="button" className="adv-conv" onClick={() => onPick(c.id)} aria-current={c.id === current} dir="auto">{c.title}</button>
      <button type="button" className="adv-conv-x" onClick={() => onDelete(c.id)} aria-label={L("Delete conversation", "احذف المحادثة")} title={L("Delete", "احذف")}><Trash2 size={14} /></button>
    </li>
  );
  return (
    <nav className="adv-convs" aria-label={L("Conversations", "المحادثات")} data-no-i18n>
      <button type="button" className="adv-new" onClick={onNew}><MessageSquarePlus size={16} aria-hidden />{L("New conversation", "محادثة جديدة")}</button>
      {today.length > 0 && <><span className="adv-convs-h">{L("Today", "اليوم")}</span><ul>{today.map(row)}</ul></>}
      {older.length > 0 && <><span className="adv-convs-h">{L("Earlier", "سابقاً")}</span><ul>{older.map(row)}</ul></>}
      {list.length === 0 && <p className="adv-convs-empty">{L("Your conversations appear here.", "تظهر محادثاتك هنا.")}</p>}
      <p className="adv-convs-note">{L("Saved on this device", "محفوظة على هذا الجهاز")}</p>
    </nav>
  );
}

/* ---------- what the answer is built on */
const COVER: Record<string, [string, string]> = {
  images: ["Satellite images", "صور الأقمار"], soil_lab: ["Soil analyses", "تحاليل التربة"], zones: ["Management zones", "مناطق الإدارة"],
  yield: ["Yield maps", "خرائط الإنتاج"], layers: ["Measured layers", "الطبقات المقاسة"], sensors: ["Sensor stations", "الحساسات"],
  operations: ["Operations", "العمليات"], notes: ["Scouting notes", "ملاحظات الكشف"],
};
export const TOOL_TEXT: Record<string, [string, string]> = {
  farm_overview: ["Farm overview", "نظرة على المزرعة"], field_details: ["Field details", "بيانات الحقل"], index_history: ["Satellite history", "سجل الأقمار"],
  weather: ["Weather", "الطقس"], climate_normals: ["Climate", "المناخ"], soil: ["Soil", "التربة"], water_balance: ["Water balance", "ميزان المياه"],
  field_records: ["Field records", "سجلات الحقل"], knowledge_search: ["Agronomy library", "المكتبة الزراعية"], crop_facts: ["Crop table", "جدول المحاصيل"],
  compare_fields: ["Field comparison", "مقارنة الحقول"], zones: ["Zones and VRA", "المناطق ووصفات VRA"], yield_classes: ["Yield classes", "فئات الإنتاج"],
  layers: ["Layers", "الطبقات"], sensors: ["Sensors", "الحساسات"], machinery: ["Machinery", "المعدات"], trials: ["Trials", "التجارب"],
};
type Cov = { key: string; have: boolean; date: string | null };

export function ContextPanel({ fieldId, fieldName, used }: { fieldId: string | null; fieldName: string | null; used: Used[] | undefined }) {
  const cov = useApi<Cov[]>(`/assistant/coverage${fieldId ? `?field_id=${fieldId}` : ""}`, [fieldId]);
  const seen = [...new Map((used ?? []).map((u) => [u.tool + (u.field ?? ""), u])).values()];
  return (
    <aside className="adv-ctx" aria-label={L("What the answer is built on", "على ماذا بُنيت الإجابة")} data-no-i18n>
      {seen.length > 0 && (
        <section>
          <h4>{L("This answer used", "استُخدم في هذه الإجابة")}</h4>
          <ul className="adv-ctx-list">
            {seen.map((u, i) => (
              <li key={i} className={u.empty ? "is-empty" : ""}>
                <span><i className={u.kind === "general" ? "is-general" : ""} />{TOOL_TEXT[u.tool]?.[currentLang() === "ar" ? 1 : 0] ?? u.tool}{u.field ? ` · ${u.field}` : ""}</span>
                <small>{u.empty ? L("no data", "لا بيانات") : u.as_of ? shortDate(u.as_of) : u.kind === "general" ? L("general", "عام") : ""}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h4>{fieldName ? L(`Data for ${fieldName}`, `بيانات ${fieldName}`) : L("Data on the farm", "بيانات المزرعة")}</h4>
        <ul className="adv-ctx-list">
          {(cov.data ?? []).map((c) => (
            <li key={c.key} className={c.have ? "" : "is-missing"}>
              <span>{COVER[c.key]?.[currentLang() === "ar" ? 1 : 0] ?? c.key}</span>
              <small>{c.have ? shortDate(c.date) : L("none", "غير موجود")}</small>
            </li>
          ))}
        </ul>
      </section>
      <p className="adv-ctx-note">{L("Every number in an answer comes from a source above. What is not there is listed under Missing.", "كل رقم في الإجابة مأخوذ من مصدر في هذه القائمة. ما ليس فيها يُذكر تحت «ينقص».")}</p>
    </aside>
  );
}

/** The scope of the questions on the Advisor page: the whole farm, or one field. */
export function ScopePicker({ value, onChange }: { value: string | null; onChange: (id: string | null, name: string | null) => void }) {
  const fields = useApi<{ id: string; name: string }[]>("/fields", []);
  return (
    <label className="adv-scope" data-no-i18n>
      <span>{L("Scope", "النطاق")}</span>
      <select value={value ?? ""} onChange={(e) => { const id = e.target.value || null; onChange(id, fields.data?.find((f) => f.id === id)?.name ?? null); }}
        aria-label={L("Question scope", "نطاق السؤال")}>
        <option value="">{L("All fields", "كل الحقول")}</option>
        {(fields.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden />
    </label>
  );
}
