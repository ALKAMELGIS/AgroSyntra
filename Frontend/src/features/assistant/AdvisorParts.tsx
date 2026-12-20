import { Check, ChevronDown, ClipboardPlus, Download, Droplets, FileText, FlaskConical, Layers, LayoutGrid, Sprout, Loader2, Map as MapIcon, MessageSquarePlus, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/design-system/components";
import { API_BASE, api, authHeaders, download } from "@/lib/api";
import { rich } from "./rich";
import { indexClasses, type FieldIndex } from "@/features/fields/indices";
import { focusLocation, showMapLayer, type AgentLayer, type AgentLocation } from "./mapLink";
import { RecDecision } from "./Recommendations";
import { Commands, FarmTableView, MemoryNote, type Command, type FarmTable } from "./AgentParts";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";

/** The Advisor's answer as data: a headline, up to 3 facts, up to 3 actions tied to fields, what is missing, sources. */
export type Fact = { label: string; value: string; unit?: string; note?: string; tone?: "good" | "warn" | "bad" | "neutral" };
export type Act = { text: string; kind: "irrigation" | "map" | "zones" | "sampling" | "task" | "field" | "layer" | "none"; field_id?: string; field?: string; op?: string; date?: string; rec_id?: string; location_id?: string;
  /** kind "layer": the index to show on the map, its classes to keep, the field's box */
  index?: string; classes?: string[]; bbox?: [number, number, number, number] };
export type ReportFile = { format: "pdf" | "xlsx" | "docx"; label: string; url: string; name: string };
export type Report = { report: string; title: string; field: string | null; field_id: string | null; files: ReportFile[] };
export type Card = {
  headline: string; facts: Fact[]; body?: string; /** what a voice reply says (headline + body) */ spoken?: string; actions: Act[]; missing: string[]; sources: { label: string; date?: string | null; kind: "farm" | "general" }[];
  follow_ups?: string[];
  /** "Which field?": the answers to tap, each asking the question again for it */
  choices?: { label: string; ask: string }[]; checked?: boolean; files?: Report[]; commands?: Command[]; tables?: FarmTable[]; memory?: string[];
  /** an answer about an index: its live layer goes on the map as the answer arrives */
  map_layer?: AgentLayer;
  /** the places the answer is about, by Location ID (the map highlights them) */
  locations?: AgentLocation[];
  confidence?: { level: "high" | "medium" | "low"; reason?: string };
};
export type Used = { tool: string; field: string | null; as_of: string | null; kind: "farm" | "general"; empty: boolean };

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

function shortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { day: "numeric", month: "short" });
}

const ACT_ICON: Record<string, ReactNode> = {
  irrigation: <Droplets size={14} aria-hidden />, map: <MapIcon size={14} aria-hidden />, field: <MapIcon size={14} aria-hidden />,
  zones: <LayoutGrid size={14} aria-hidden />, layer: <Layers size={14} aria-hidden />, sampling: <FlaskConical size={14} aria-hidden />, task: <ClipboardPlus size={14} aria-hidden />,
};
const actLabel = (k: Act["kind"]) => ({
  irrigation: L("Plan irrigation", "خطّط الري"), map: L("Open the field", "افتح الحقل"), field: L("Open the field", "افتح الحقل"),
  zones: L("Open zones", "افتح المناطق"), layer: L("Show on map", "اعرض على الخريطة"), sampling: L("Plan samples", "خطة عينات"), task: L("Add task", "أضف مهمة"), none: "",
})[k];

/** The colours a layer choice will paint: the index's classes, the ones not kept left clear. */
function layerRamp(ix: string, keep?: string[]): string {
  const cl = indexClasses(ix as FieldIndex) ?? [];
  if (!cl.length) return "var(--text-3)";
  const n = cl.length;
  return `linear-gradient(90deg, ${cl.map((c, i) => { const col = !keep?.length || keep.includes(c.en) ? c.color : "transparent"; return `${col} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`; }).join(", ")})`;
}

/** One answer: the line that answers, the numbers, what to do (each a button that does it), what is missing, sources. */
export function AnswerCard({ card, dir, onNavigate, onAsk }: { card: Card; dir: "rtl" | "ltr"; onNavigate?: () => void; onAsk?: (q: string) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [done, setDone] = useState<Record<number, boolean>>({});
  // the map layers of the answer are toggles: the one on the map is lit (the answer's own layer at first)
  const layers = card.actions.map((a, i) => ({ a, i })).filter(({ a }) => a.kind === "layer" && a.index);
  const [shown, setShown] = useState<number | null>(() => {
    const ml = card.map_layer;
    return layers.find(({ a }) => ml && a.index === ml.index && !a.classes?.length)?.i ?? null;
  });
  async function run(a: Act, i: number) {
    if (!a.field_id) return;
    if (a.kind === "layer" && a.index) {
      const l = { index: a.index, field_id: a.field_id, bbox: a.bbox ?? null, classes: a.classes ?? null };
      setShown(i);
      if (!showMapLayer(l)) { onNavigate?.(); nav("/fields"); window.setTimeout(() => showMapLayer(l), 900); }
      return;
    }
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
      <h4 className="adv-head"><Sprout size={17} className="adv-head-ic" aria-hidden /><span>{card.headline}</span></h4>
      {card.locations && card.locations.length > 0 && (
        <div className="adv-locs" aria-label={L("Locations", "المواقع")}>
          {card.locations.map((l) => (
            <button key={l.location_id} type="button" className="adv-loc" title={L("Show on the map", "إظهار على الخريطة")}
              onClick={() => { if (!focusLocation(l)) { onNavigate?.(); nav(`/fields/${l.field_id}`); } }}>
              <MapIcon size={13} aria-hidden /><b dir="ltr">{l.location_id}</b><span>{l.name}</span>
            </button>
          ))}
        </div>
      )}
      {/* written like a person answers: a paragraph, small headings, bullets with the numbers in bold */}
      {card.body && <div className="adv-body">{rich(card.body, dir)}</div>}
      {card.facts.length > 0 && (
        <ul className="adv-factlist">
          {card.facts.map((f, i) => (
            <li key={i} className={`is-${f.tone || "neutral"}`}>
              <b>{f.label}:</b> <span dir="ltr" className="num">{f.value}{f.unit ? ` ${f.unit}` : ""}</span>{f.note && <span className="adv-fact-n"> — {f.note}</span>}
            </li>
          ))}
        </ul>
      )}
      {card.files && card.files.length > 0 && <ReportFiles reports={card.files} />}
      {card.tables?.map((tb) => <FarmTableView key={tb.kind} table={tb} />)}
      {card.commands && card.commands.length > 0 && <Commands items={card.commands} />}
      {card.memory && card.memory.length > 0 && <MemoryNote facts={card.memory} />}
      {card.choices && card.choices.length > 0 && (
        <div className="adv-choices">
          {card.choices.map((c) => <button key={c.label} type="button" className="adv-choice" onClick={() => onAsk?.(c.ask)} disabled={!onAsk}>{c.label}</button>)}
        </div>
      )}
      {layers.length > 0 && (
        <div className="adv-layers" role="radiogroup" aria-label={L("On the map", "على الخريطة")}>
          <Layers size={14} aria-hidden />
          {layers.map(({ a, i }) => (
            <button key={i} type="button" role="radio" aria-checked={shown === i} className={`adv-layer${shown === i ? " is-on" : ""}`} onClick={() => void run(a, i)}>
              <i className="adv-layer-ramp" style={{ background: layerRamp(a.index!, a.classes) }} aria-hidden />{a.text}
            </button>
          ))}
        </div>
      )}
      {card.actions.some((a) => a.kind !== "layer") && (
        <ol className="adv-acts">
          {card.actions.map((a, i) => a.kind === "layer" ? null : (
            <li key={i}>
              <span className="adv-n">{i + 1}</span>
              <span className="adv-act-t">{a.text}</span>
              {a.kind !== "none" && a.field_id && (
                <button type="button" className={`adv-act-b${done[i] ? " is-done" : ""}`} disabled={done[i]} onClick={() => void run(a, i)}>
                  {done[i] ? <Check size={14} aria-hidden /> : ACT_ICON[a.kind]}{done[i] ? L("Added", "أُضيفت") : actLabel(a.kind)}
                </button>
              )}
              {a.rec_id && <RecDecision id={a.rec_id} />}
            </li>
          ))}
        </ol>
      )}
      {card.missing.length > 0 && (
        <p className="adv-miss"><b>{L("Missing: ", "ينقص: ")}</b>{card.missing.join(L("; ", "؛ "))}</p>
      )}
      {card.checked === false && <p className="adv-warn">{L("A number in the first line could not be matched to your data: check it before acting.", "رقم في السطر الأول لم يُطابَق مع بياناتك: تحقّق منه قبل التنفيذ.")}</p>}
      {card.confidence && (
        <p className={`adv-conf is-${card.confidence.level}`}>
          <i aria-hidden /><b>{card.confidence.level === "high" ? L("High confidence", "ثقة عالية") : card.confidence.level === "medium" ? L("Medium confidence", "ثقة متوسطة") : L("Low confidence", "ثقة منخفضة")}</b>
          {card.confidence.reason && <span> · {card.confidence.reason}</span>}
        </p>
      )}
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

/** Reports the Advisor made for this answer: one row each, a button per file format. */
function ReportFiles({ reports }: { reports: Report[] }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const get = async (f: ReportFile) => {
    setBusy(f.url);
    try { await download(f.url.replace(/^\/api\/v1/, ""), f.name); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  return (
    <ul className="adv-files">
      {reports.map((r) => (
        <li key={r.report + (r.field_id ?? "")}>
          <span className="adv-file-ico" aria-hidden><FileText size={18} /></span>
          <span className="adv-file-t"><b>{r.title}</b>{r.field && <small>{r.field}</small>}</span>
          <span className="adv-file-b">
            {r.files.map((f) => (
              <button key={f.format} type="button" className="adv-act-b" onClick={() => void get(f)} disabled={busy === f.url} aria-label={`${r.title} ${f.label}`}>
                {busy === f.url ? <Loader2 size={14} className="spin" aria-hidden /> : <Download size={14} aria-hidden />}{f.label}
              </button>
            ))}
          </span>
        </li>
      ))}
    </ul>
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

/* ---------- live progress while the Advisor works (style 2: one live line, sources lighting up, a thin bar) */
export type LiveStep = { id: string; tool: string; field?: string | null; state: "run" | "done"; finding?: string; as_of?: string | null; empty?: boolean };
export type Live = { phase: "think" | "read" | "check" | "fix"; turn: number; steps: LiveStep[]; t0: number; draft?: string };
export type Trace = { secs: number; steps: LiveStep[]; checked?: boolean };
export type StreamEvent =
  | { type: "think"; turn: number } | ({ type: "step" } & LiveStep) | { type: "check" } | { type: "checked"; ok: boolean; retry: boolean }
  | { type: "fallback" } | { type: "error" } | { type: "end" } | { type: "draft"; answer: string } | ({ type: "answer" } & Record<string, unknown>);

const toolName = (t: string) => TOOL_TEXT[t]?.[currentLang() === "ar" ? 1 : 0] ?? t;

/** Folds one streamed event into the live state. */
export function foldLive(l: Live, e: StreamEvent): Live {
  if (e.type === "think") return { ...l, phase: l.phase === "fix" ? "fix" : "think", turn: e.turn };
  if (e.type === "step") {
    const i = l.steps.findIndex((s) => s.id === e.id);
    const s: LiveStep = { ...(i >= 0 ? l.steps[i] : {}), ...e };
    const steps = i >= 0 ? l.steps.map((x, j) => (j === i ? s : x)) : [...l.steps, s];
    return { ...l, phase: "read", steps };
  }
  if (e.type === "check") return { ...l, phase: "check" };
  if (e.type === "draft") return { ...l, draft: e.answer };
  if (e.type === "checked" && e.retry) return { ...l, phase: "fix" };
  return l;
}

/** Streams /assistant/chat/stream; resolves with the answer body, or null when streaming is not available here. */
export async function streamChat<R>(body: unknown, onEvent: (e: StreamEvent) => void, signal?: AbortSignal): Promise<R | null> {
  let r: Response;
  try {
    r = await fetch(`${API_BASE}/api/v1/assistant/chat/stream`, {
      method: "POST", signal, body: JSON.stringify(body),
      headers: { ...authHeaders(), "Content-Type": "application/json", Accept: "text/event-stream" },
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return null;
  }
  if (!r.ok || !r.body) return null; // an expired session or an old server: the plain request refreshes and answers
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let answer: R | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const line = chunk.split("\n").find((x) => x.startsWith("data: "));
      if (!line) continue;
      const e = JSON.parse(line.slice(6)) as StreamEvent;
      if (e.type === "answer") answer = e as unknown as R;
      else if (e.type === "error") throw new Error(currentLang() === "ar" ? "تعذّر الحصول على إجابة. حاول مرة أخرى." : "The Advisor could not answer. Try again.");
      else onEvent(e);
    }
  }
  return answer;
}

function useSeconds(t0: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(id); }, []);
  return Math.max(0, Math.floor((now - t0) / 1000));
}

export function LiveProgress({ live }: { live: Live }) {
  const secs = useSeconds(live.t0);
  const run = [...live.steps].reverse().find((s) => s.state === "run");
  const lastDone = [...live.steps].reverse().find((s) => s.state === "done" && s.finding);
  const line = live.phase === "check" ? L("Checking every number against your data…", "يتحقق من كل رقم مقابل بياناتك…")
    : live.phase === "fix" ? L("Fixing a number it could not find in your data…", "يصحّح رقماً لم يجده في بياناتك…")
    : run ? L(`Reading ${toolName(run.tool)}${run.field ? ` · ${run.field}` : ""}…`, `يقرأ ${toolName(run.tool)}${run.field ? ` · ${run.field}` : ""}…`)
    : live.steps.length === 0 ? L("Understanding the question…", "يفهم السؤال…")
    : L("Putting the findings together…", "يربط النتائج…");
  const uniq = [...new Map(live.steps.map((s) => [s.tool + (s.field ?? ""), s])).values()];
  return (
    <div className="adv-live" role="status" aria-live="polite" data-no-i18n>
      {/* where the answer will appear: three dots and the step in words, a soft light running across it */}
      <span className="adv-live-line">
        <span className="adv-dots" aria-hidden><i /><i /><i /></span>
        <span className="adv-live-t" key={line}>{line}</span>
      </span>
      <small className="adv-live-secs num">{secs} {L("s", "ث")}</small>
      {lastDone && live.phase === "read" && <span className="adv-live-found" dir="auto">{toolName(lastDone.tool)}: {lastDone.finding}</span>}
      {uniq.length > 0 && (
        <span className="adv-live-chips">
          {uniq.map((s) => (
            <span key={s.id} className={`adv-lchip ${s.state === "run" ? "is-now" : s.empty ? "is-empty" : "is-done"}`}>
              {s.state === "done" && !s.empty && <Check size={12} aria-hidden />}{toolName(s.tool)}
            </span>
          ))}
          <span className={`adv-lchip ${live.phase === "check" || live.phase === "fix" ? "is-now" : "is-off"}`}>{L("Number check", "التحقق من الأرقام")}</span>
        </span>
      )}
      {live.draft && (
        <div className="adv-draft">
          <small>{L("Quick answer from your data · the AI is still checking", "إجابة سريعة من بياناتك · الذكاء الاصطناعي ما زال يتحقق")}</small>
          <p dir="auto">{live.draft}</p>
        </div>
      )}
    </div>
  );
}

/** After the answer: one line that says how it was reached; opens to the steps and what each found. */
export function TraceLine({ trace }: { trace: Trace }) {
  const [open, setOpen] = useState(false);
  const n = new Set(trace.steps.map((s) => s.tool + (s.field ?? ""))).size;
  return (
    <div className="adv-trace" data-no-i18n>
      <button type="button" className="adv-trace-b" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Check size={14} aria-hidden />
        {L(`Thought ${trace.secs} s · ${n} sources`, `فكّر ${trace.secs} ث · ${n} مصادر`)}
        {trace.checked && <span>{L(" · numbers matched", " · الأرقام مطابقة")}</span>}
        <ChevronDown size={14} aria-hidden className={open ? "is-open" : ""} />
      </button>
      {open && (
        <ol className="adv-trace-list">
          {trace.steps.map((s) => (
            <li key={s.id} className={s.empty ? "is-empty" : ""}>
              <span>{toolName(s.tool)}{s.field ? ` · ${s.field}` : ""}{s.finding ? <small dir="auto">{s.finding}</small> : s.empty ? <small>{L("no data", "لا بيانات")}</small> : null}</span>
              {s.as_of && <small>{shortDate(s.as_of)}</small>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
