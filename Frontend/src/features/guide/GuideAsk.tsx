import { ArrowUp, MessagesSquare, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { rich } from "@/features/assistant/Assistant";
import { L } from "./guideData";
import { scrollInside } from "@/lib/scrollInside";

type Reply = { answer: string; source: "ai" | "builtin" };
type Msg = { role: "user" | "assistant"; content: string; source?: Reply["source"] };

/** "Ask about this page": the Advisor answers with the page in mind and the farm's own data (the chosen field, its
 *  images, water and weather), through the server's model (OpenAI, Gemini or Claude) or the built-in advisor. */
export function GuideAsk({ topic, chips, fieldId, onClose }: { topic: string; chips: string[]; fieldId: string | null; onClose: () => void }) {
  const ar = currentLang() === "ar";
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { scrollInside(end.current, { smooth: true }); }, [msgs.length, busy]);
  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const history = msgs.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: "user", content: text }]);
    setQ("");
    setBusy(true);
    try {
      const message = `${L(`(Asked from the field book, page "${topic}". Answer in plain words for a farmer, with this farm's own numbers where they exist.)`, `(سؤال من كتاب الحقل، صفحة «${topic}». أجب بكلمات بسيطة لمزارع، وبأرقام هذه المزرعة حيث وُجدت.)`)} ${text}`;
      const r = await api<Reply>("/assistant/chat", { method: "POST", body: { message, history, field_id: fieldId, lang: ar ? "ar" : "en" } });
      setMsgs((m) => [...m, { role: "assistant", content: r.answer, source: r.source }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: errorMessage(e) }]);
    } finally { setBusy(false); }
  };
  return (
    <aside className="bk-ask" aria-label={L("Ask about this page", "اسأل عن هذه الصفحة")}>
      <header className="bk-ask-head">
        <span className="bk-ask-mark" aria-hidden />
        <span className="bk-ask-title"><b>{L("Ask about this page", "اسأل عن هذه الصفحة")}</b><small>{topic}</small></span>
        <button type="button" className="bk-ask-x" onClick={onClose} aria-label={L("Close", "إغلاق")}><X size={18} /></button>
      </header>
      <div className="bk-ask-body">
        {!msgs.length && <p className="bk-ask-hint">{L("Answers come from your own fields: images, water and weather.", "الإجابات من حقولك أنت: الصور والماء والطقس.")}</p>}
        {!msgs.length && <div className="bk-ask-chips">{chips.map((c) => <button key={c} type="button" onClick={() => ask(c)}>{c}</button>)}</div>}
        {msgs.map((m, i) => (
          <div key={i} className={`bk-ask-msg is-${m.role}`}>{m.role === "assistant" ? rich(m.content, ar ? "rtl" : "ltr") : m.content}
            {m.source === "builtin" && <small className="bk-ask-src">{L("Built-in advisor", "المستشار المدمج")}</small>}</div>
        ))}
        {busy && <div className="bk-ask-msg is-assistant is-busy" aria-live="polite"><span className="spinner" /> {L("Reading your farm…", "يقرأ بيانات مزرعتك…")}</div>}
        <div ref={end} />
      </div>
      <form className="bk-ask-form" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Ask the field book…", "اسأل كتاب الحقل…")} aria-label={L("Your question", "سؤالك")} />
        <button type="submit" disabled={!q.trim() || busy} aria-label={L("Send", "إرسال")}><ArrowUp size={18} /></button>
      </form>
      <Link to="/assistant" className="bk-ask-more"><MessagesSquare size={14} aria-hidden /> {L("Continue in the Advisor", "أكمل في المستشار")}</Link>
    </aside>
  );
}
