import { ArrowUp, RotateCcw, Sparkles, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { PageHeader } from "@/design-system/PageHeader";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./assistant.css";

type Msg = { role: "user" | "assistant"; content: string; source?: "ai" | "builtin"; error?: boolean };
type Reply = { answer: string; source: "ai" | "builtin"; suggestions: string[] };

const KEY = "ags.assistant";
const START = {
  en: ["What needs my attention today?", "Which fields need irrigation this week?", "Is the weather good for spraying?", "How is vegetation across my fields?"],
  ar: ["ما الذي يحتاج انتباهي اليوم؟", "أي الحقول تحتاج ري هذا الأسبوع؟", "هل الطقس مناسب للرش؟", "كيف صحة الغطاء النباتي في حقولي؟"],
};

/** **bold**, "- " bullets and line breaks: all the formatting the assistant uses. Text only, never HTML. */
function rich(text: string): ReactNode {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = []; } };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*[-•*]\s+(.*)$/);
    if (m) { list.push(m[1]); continue; }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return blocks;
}

function load(): Msg[] {
  try { return JSON.parse(sessionStorage.getItem(KEY) || "[]").slice(-30); } catch { return []; }
}
let aiCache: boolean | null = null;

/** The conversation itself: used by the small pop-over and by the full Assistant page (they share the conversation). */
function Chat({ variant, onClose, pending, onPendingDone }: { variant: "pop" | "page"; onClose?: () => void; pending?: string; onPendingDone?: () => void }) {
  const lang = currentLang() === "ar" ? "ar" : "en";
  const ar = lang === "ar";
  const loc = useLocation();
  const nav = useNavigate();
  const fieldId = loc.pathname.match(/^\/fields\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [msgs, setMsgs] = useState<Msg[]>(load);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [sugg, setSugg] = useState<string[]>(START[lang]);
  const [ai, setAi] = useState<boolean | null>(aiCache);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* storage blocked */ } }, [msgs]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    if (aiCache === null) api<{ ai: boolean }>("/assistant/status").then((s) => { aiCache = s.ai; setAi(s.ai); }).catch(() => setAi(false));
  }, []);
  useEffect(() => { if (pending) { void ask(pending); onPendingDone?.(); } }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ask(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    const history = msgs.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: message }]);
    setQ("");
    setBusy(true);
    try {
      const r = await api<Reply>("/assistant/chat", { method: "POST", body: { message, history, field_id: fieldId, lang } });
      setMsgs((m) => [...m, { role: "assistant", content: r.answer, source: r.source }]);
      if (r.suggestions?.length) setSugg(r.suggestions);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: errorMessage(e), error: true }]);
    } finally {
      setBusy(false);
    }
  }

  const status = ai ? (ar ? "ذكاء اصطناعي · من بيانات مزرعتك" : "AI · from your farm's data") : (ar ? "المستشار المدمج · من بيانات مزرعتك" : "Built-in advisor · from your farm's data");
  return (
    <div className={`asst asst--${variant}`} role={variant === "pop" ? "dialog" : "region"} aria-label="Farm assistant">
      {variant === "pop" && (
        <header className="asst-head">
          <span className="asst-badge"><Sparkles size={14} aria-hidden /></span>
          <div className="asst-title" data-no-i18n><b>{ar ? "مساعد AgroSyntra" : "AgroSyntra Assistant"}</b><span>{status}</span></div>
          <button type="button" className="asst-icon" onClick={() => { onClose?.(); nav("/assistant"); }} title="Open full page" aria-label="Open full page">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
          </button>
          {msgs.length > 0 && <button type="button" className="asst-icon" onClick={() => { setMsgs([]); setSugg(START[lang]); }} title="New conversation" aria-label="New conversation"><RotateCcw size={15} /></button>}
          <button type="button" className="asst-icon" onClick={onClose} title="Close" aria-label="Close"><X size={17} /></button>
        </header>
      )}
      {variant === "page" && (
        <div className="asst-pagebar" data-no-i18n>
          <span className="asst-status"><i />{status}</span>
          {msgs.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setMsgs([]); setSugg(START[lang]); }}><RotateCcw size={14} aria-hidden /> {ar ? "محادثة جديدة" : "New conversation"}</button>}
        </div>
      )}
      <div className="asst-body" ref={scroller} aria-live="polite">
        {msgs.length === 0 && (
          <div className="asst-hello" data-no-i18n>
            <span className="asst-hello-mark"><Sparkles size={variant === "page" ? 22 : 18} aria-hidden /></span>
            <h3>{ar ? "كيف أساعدك في مزرعتك اليوم؟" : "How can I help on your farm today?"}</h3>
            <p>{ar ? "أجيب من بيانات حقولك: صور الأقمار الصناعية، والموازنة المائية، والطقس، والعمليات المخططة."
              : "I answer from your own fields: satellite images, the water balance, the weather and planned work."}</p>
            {variant === "page" && (
              <div className="asst-starters">
                {START[lang].map((s) => <button key={s} type="button" onClick={() => ask(s)}><Sparkles size={14} aria-hidden />{s}</button>)}
              </div>
            )}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`asst-msg ${m.role}${m.error ? " error" : ""}`} dir="auto" {...(m.role === "user" ? { "data-no-i18n": "" } : {})}>
            {m.role === "assistant" ? rich(m.content) : m.content}
          </div>
        ))}
        {busy && <div className="asst-msg assistant asst-typing" aria-label="Thinking"><i /><i /><i /></div>}
      </div>
      {!busy && (variant === "pop" || msgs.length > 0) && (
        <div className="asst-sugg" data-no-i18n>
          {sugg.map((s) => <button key={s} type="button" onClick={() => ask(s)} dir="auto">{s}</button>)}
        </div>
      )}
      <form className="asst-input" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <textarea ref={input} rows={1} value={q} dir="auto" maxLength={2000}
          placeholder={ar ? "اسأل عن حقولك، الري، الطقس…" : "Ask about your fields, irrigation, weather…"} aria-label="Message"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }} />
        <button type="submit" className="asst-send" disabled={!q.trim() || busy} aria-label="Send"><ArrowUp size={16} /></button>
      </form>
      <p className="asst-note" data-no-i18n>{ar ? "تحقّق في الحقل قبل القرارات الكبيرة، واتبع ملصق أي مبيد." : "Check in the field before big decisions; follow any pesticide's label."}</p>
    </div>
  );
}

/** The small launcher and pop-over, on every page except the Assistant page itself. */
export function Assistant() {
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | undefined>();
  const onPage = loc.pathname.startsWith("/assistant");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    const onOpen = (e: Event) => { setOpen(true); const text = (e as CustomEvent<string>).detail; if (text) setPending(text); };
    window.addEventListener("ags:assistant", onOpen);
    return () => window.removeEventListener("ags:assistant", onOpen);
  }, []);
  useEffect(() => { if (onPage) setOpen(false); }, [onPage]);
  if (onPage) return null;
  return (
    <>
      <button type="button" className={`asst-fab${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}
        aria-label="Ask the farm assistant" title="Ask the farm assistant">
        {open ? <X size={18} aria-hidden /> : <Sparkles size={18} aria-hidden />}
      </button>
      {open && <Chat variant="pop" onClose={() => setOpen(false)} pending={pending} onPendingDone={() => setPending(undefined)} />}
    </>
  );
}

/** The Assistant section: the same conversation on a full page. */
export function AssistantPage() {
  return (
    <div className="page asst-page">
      <PageHeader title="Assistant" icon={<Sparkles size={22} />} sub="Answers from your fields, water balance, weather and planned work" />
      <Chat variant="page" />
    </div>
  );
}

/** Open the assistant from anywhere (optionally with a question). */
export function openAssistant(question?: string) {
  window.dispatchEvent(new CustomEvent("ags:assistant", { detail: question ?? "" }));
}
