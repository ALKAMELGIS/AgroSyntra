import { ArrowUp, RotateCcw, Sparkles, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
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

/** The farm assistant: a floating button and a side sheet, available on every page of the app. */
export function Assistant() {
  const lang = currentLang() === "ar" ? "ar" : "en";
  const loc = useLocation();
  const fieldId = loc.pathname.match(/^\/fields\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>(load);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [sugg, setSugg] = useState<string[]>(START[lang]);
  const [ai, setAi] = useState<boolean | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* storage blocked */ } }, [msgs]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => input.current?.focus());
    if (ai === null) api<{ ai: boolean }>("/assistant/status").then((s) => setAi(s.ai)).catch(() => setAi(false));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onOpen = (e: Event) => { setOpen(true); const text = (e as CustomEvent<string>).detail; if (text) void ask(text); };
    window.addEventListener("ags:assistant", onOpen);
    return () => window.removeEventListener("ags:assistant", onOpen);
  }); // re-bound each render so `ask` sees the latest messages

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

  const ar = lang === "ar";
  return (
    <>
      {!open && (
        <button type="button" className="asst-fab" onClick={() => setOpen(true)} aria-label="Ask the farm assistant" title="Ask the farm assistant">
          <Sparkles size={20} aria-hidden /><span>Ask AgroSyntra</span>
        </button>
      )}
      {open && (
        <aside className="asst" role="dialog" aria-label="Farm assistant" aria-modal="false">
          <header className="asst-head">
            <span className="asst-badge"><Sparkles size={16} aria-hidden /></span>
            <div className="asst-title">
              <b>AgroSyntra Assistant</b>
              <span>{ai ? "AI · answers from your farm's data" : "Built-in advisor · answers from your farm's data"}</span>
            </div>
            {msgs.length > 0 && <button type="button" className="asst-icon" onClick={() => { setMsgs([]); setSugg(START[lang]); }} title="New conversation" aria-label="New conversation"><RotateCcw size={16} /></button>}
            <button type="button" className="asst-icon" onClick={() => setOpen(false)} title="Close" aria-label="Close"><X size={18} /></button>
          </header>
          <div className="asst-body" ref={scroller} aria-live="polite">
            {msgs.length === 0 && (
              <div className="asst-hello">
                <span className="asst-hello-mark"><Sparkles size={22} aria-hidden /></span>
                <h3>{ar ? "كيف أساعدك في مزرعتك اليوم؟" : "How can I help on your farm today?"}</h3>
                <p>{ar ? "أجيب من بيانات حقولك: صور الأقمار الصناعية، والموازنة المائية، والطقس، والعمليات المخططة."
                  : "I answer from your own fields: satellite images, the water balance, the weather and planned work."}</p>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`asst-msg ${m.role}${m.error ? " error" : ""}`} data-no-i18n dir="auto">
                {m.role === "assistant" ? rich(m.content) : m.content}
              </div>
            ))}
            {busy && <div className="asst-msg assistant asst-typing" aria-label="Thinking"><i /><i /><i /></div>}
          </div>
          {!busy && (
            <div className="asst-sugg" data-no-i18n>
              {sugg.map((s) => <button key={s} type="button" onClick={() => ask(s)} dir="auto">{s}</button>)}
            </div>
          )}
          <form className="asst-input" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <textarea ref={input} rows={1} value={q} dir="auto" maxLength={2000}
              placeholder={ar ? "اسأل عن حقولك، الري، الطقس…" : "Ask about your fields, irrigation, weather…"} aria-label="Message"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }} />
            <button type="submit" className="asst-send" disabled={!q.trim() || busy} aria-label="Send"><ArrowUp size={18} /></button>
          </form>
          <p className="asst-note">{ar ? "تحقّق دائماً في الحقل قبل القرارات الكبيرة، واتبع ملصق أي مبيد." : "Always check in the field before big decisions, and follow any pesticide's label."}</p>
        </aside>
      )}
    </>
  );
}

/** Open the assistant from anywhere (optionally with a question). */
export function openAssistant(question?: string) {
  window.dispatchEvent(new CustomEvent("ags:assistant", { detail: question ?? "" }));
}
