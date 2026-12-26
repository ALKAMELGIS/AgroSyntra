import { ArrowUp, AtSign, Camera, Check, ChevronDown, Mic, Paperclip, Plus, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/* The Advisor's composer (design B): a box that grows with the text, the attachments as chips inside it, @ to point at a
   field (it becomes the question's scope), how long the Advisor may think, and one button that is the microphone while
   the box is empty, Send with text, and Stop while an answer is being written. Rebuilt from the ChatComposer idea in the
   app's own design system (no Tailwind). */

export type Depth = "quick" | "balanced" | "deep";
export type MentionField = { id: string; name: string; area_ha?: number | null };
const DKEY = "ags.advisor.depth";
export const loadDepth = (): Depth => { try { const d = localStorage.getItem(DKEY); return d === "quick" || d === "deep" ? d : "balanced"; } catch { return "balanced"; } };

const DEPTHS: { id: Depth; level: 1 | 2 | 3; en: [string, string]; ar: [string, string] }[] = [
  { id: "quick", level: 1, en: ["Quick", "A short answer from what is at hand"], ar: ["سريع", "إجابة قصيرة مما هو متاح"] },
  { id: "balanced", level: 2, en: ["Balanced", "Looks up what the question needs"], ar: ["متوازن", "يبحث عمّا يحتاجه السؤال"] },
  { id: "deep", level: 3, en: ["Deep", "Reads more history; compares fields and seasons"], ar: ["عميق", "يقرأ تاريخاً أطول ويقارن الحقول والمواسم"] },
];

function Bars({ level }: { level: 1 | 2 | 3 }) {
  return <span className="acmp-bars" aria-hidden>{[1, 2, 3].map((i) => <i key={i} className={i <= level ? "on" : ""} style={{ height: 4 + i * 3 }} />)}</span>;
}

/** The field named with @ in a message (the last one), for the question's scope. */
export function mentionedField(text: string, fields: MentionField[]): MentionField | null {
  let best: { f: MentionField; at: number } | null = null;
  for (const f of fields) {
    const at = text.lastIndexOf(`@${f.name}`);
    if (at >= 0 && (!best || at > best.at || (at === best.at && f.name.length > best.f.name.length))) best = { f, at };
  }
  return best?.f ?? null;
}

export function Composer({ value, setValue, onSend, busy, canStop, onStop, listening, canMic, onMic, onAttach, onCamera, chips, fields, depth, setDepth,
  ar, dir, inputRef, placeholder, scope }: {
  /** the context of the question (the field in scope), as a chip beside + */
  scope?: ReactNode;
  value: string; setValue: (v: string) => void; onSend: () => void; busy: boolean; canStop: boolean; onStop: () => void;
  listening: boolean; canMic: boolean; onMic: () => void; onAttach: () => void; onCamera: () => void; chips?: ReactNode;
  fields: MentionField[]; depth: Depth; setDepth: (d: Depth) => void; ar: boolean; dir: "rtl" | "ltr";
  inputRef: RefObject<HTMLTextAreaElement | null>; placeholder: string;
}) {
  const [caret, setCaret] = useState(0);
  const [mIdx, setMIdx] = useState(0);
  const [mOff, setMOff] = useState(false);
  const [depthOpen, setDepthOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!plusOpen) return;
    const down = (e: MouseEvent) => { if (!plusRef.current?.contains(e.target as Node)) setPlusOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setPlusOpen(false); } };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [plusOpen]);
  const depthRef = useRef<HTMLDivElement>(null);
  const max = 2000;

  useLayoutEffect(() => { // the box grows with the text, up to six lines
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [value, inputRef]);
  useEffect(() => {
    if (!depthOpen) return;
    const down = (e: MouseEvent) => { if (!depthRef.current?.contains(e.target as Node)) setDepthOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setDepthOpen(false); } }; // Esc closes the menu, not the Advisor
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [depthOpen]);

  // @ typed at a word's start lists the farm's fields
  const before = value.slice(0, caret);
  const m = /(^|\s)@([^@\n]{0,40})$/.exec(before);
  // a finished mention ("@Pivot 1 ", ending in a space) closes the list, so Enter sends
  const query = m && !/\s$/.test(m[2]) ? m[2].toLowerCase() : null;
  const options = query !== null ? fields.filter((f) => f.name.toLowerCase().includes(query.trim())).slice(0, 6) : [];
  const mOpen = query !== null && !mOff && options.length > 0;
  const active = Math.min(mIdx, Math.max(0, options.length - 1));

  const put = (text: string, from: number) => {
    const next = (value.slice(0, from) + text + value.slice(caret)).slice(0, max);
    const pos = Math.min(from + text.length, next.length);
    setValue(next); setCaret(pos);
    requestAnimationFrame(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(pos, pos); } });
  };
  const pick = (f: MentionField) => { put(`@${f.name} `, caret - (m?.[2].length ?? 0) - 1); setMIdx(0); };
  const startMention = () => { const space = caret > 0 && !/\s/.test(value[caret - 1] ?? ""); put(space ? " @" : "@", caret); setMOff(false); };

  const hasText = value.trim().length > 0;
  const mode: "stop" | "send" | "mic" = busy && canStop ? "stop" : hasText || !canMic ? "send" : "mic";
  const cur = DEPTHS.find((d) => d.id === depth)!;
  const L = (d: (typeof DEPTHS)[number]) => (ar ? d.ar : d.en);

  return (
    <form className="acmp" onSubmit={(e) => { e.preventDefault(); onSend(); }} data-no-i18n>
      <div className={`acmp-box${listening ? " is-listening" : ""}`}>
        {mOpen && (
          <ul className="acmp-pop acmp-mentions" role="listbox" aria-label={ar ? "اختر حقلاً" : "Pick a field"}>
            {options.map((f, i) => (
              <li key={f.id} role="option" aria-selected={i === active}>
                <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setMIdx(i)} onClick={() => pick(f)} className={i === active ? "on" : ""}>
                  <i className="acmp-fdot" /><b>{f.name}</b>{f.area_ha != null && <small className="num">{f.area_ha.toFixed(1)} {ar ? "هـ" : "ha"}</small>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {chips}
        <textarea ref={inputRef} rows={1} value={value} dir={dir} maxLength={max} placeholder={placeholder} aria-label={ar ? "الرسالة" : "Message"}
          aria-autocomplete="list" aria-expanded={mOpen}
          onChange={(e) => { setValue(e.target.value); setCaret(e.target.selectionStart); setMOff(false); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (mOpen) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const d = e.key === "ArrowDown" ? 1 : -1; setMIdx((active + d + options.length) % options.length); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(options[active]); return; }
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMOff(true); return; } // the list closes, not the Advisor
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); }
          }} />
        <div className="acmp-bar">
          <div className="acmp-plus" ref={plusRef}>
            <button type="button" className="acmp-t is-plus" aria-haspopup="menu" aria-expanded={plusOpen} onClick={() => setPlusOpen((o) => !o)} aria-label={ar ? "إضافة" : "Add"} title={ar ? "صورة، ملف، حقل" : "Photo, file, field"}><Plus size={18} /></button>
            {plusOpen && (
              <div className="acmp-pop acmp-plus-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setPlusOpen(false); onCamera(); }}><Camera size={16} />{ar ? "كاميرا النبات" : "Plant camera"}</button>
                <button type="button" role="menuitem" onClick={() => { setPlusOpen(false); onAttach(); }}><Paperclip size={16} />{ar ? "صورة أو ملف" : "Photo or file"}</button>
                {fields.length > 0 && <button type="button" role="menuitem" onClick={() => { setPlusOpen(false); startMention(); }}><AtSign size={16} />{ar ? "اذكر حقلاً" : "Mention a field"}</button>}
              </div>
            )}
          </div>
          {scope}
          <div className="acmp-depth" ref={depthRef}>
            <button type="button" aria-haspopup="listbox" aria-expanded={depthOpen} onClick={() => setDepthOpen((o) => !o)} title={L(cur)[1]}
              aria-label={`${ar ? "عمق التفكير" : "Depth"}: ${L(cur)[0]}`}>
              <Bars level={cur.level} />{L(cur)[0]}<ChevronDown size={13} className={depthOpen ? "up" : ""} />
            </button>
            {depthOpen && (
              <div className="acmp-pop acmp-depths" role="listbox" aria-label={ar ? "عمق التفكير" : "How long the Advisor thinks"}>
                {DEPTHS.map((d) => (
                  <button key={d.id} type="button" role="option" aria-selected={d.id === depth} onClick={() => { setDepth(d.id); try { localStorage.setItem(DKEY, d.id); } catch { /* storage blocked */ } setDepthOpen(false); inputRef.current?.focus(); }}>
                    <Bars level={d.level} /><span><b>{L(d)[0]}</b><small>{L(d)[1]}</small></span>{d.id === depth && <Check size={14} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          {value.length > 0 && <span className={`acmp-count num${value.length > max * 0.9 ? " is-near" : ""}`} aria-label={`${value.length} / ${max}`}>{value.length}/{max}</span>}
          {mode === "stop" ? (
            <button type="button" className="acmp-go is-stop" onClick={onStop} aria-label={ar ? "إيقاف" : "Stop"} title={ar ? "إيقاف: يبقى ما كُتب" : "Stop: what is written so far stays"}><Square size={13} fill="currentColor" /></button>
          ) : mode === "send" ? (
            <button type="submit" className="acmp-go" disabled={!hasText || busy} aria-label={ar ? "إرسال" : "Send"}><ArrowUp size={17} strokeWidth={2.4} /></button>
          ) : (
            <button type="button" className={`acmp-go is-mic${listening ? " is-rec" : ""}`} onClick={onMic} aria-pressed={listening}
              aria-label={listening ? (ar ? "إيقاف الاستماع" : "Stop listening") : (ar ? "تحدّث مع المستشار" : "Talk to the advisor")}
              title={listening ? (ar ? "إيقاف الاستماع" : "Stop listening") : (ar ? "تحدّث: يسمعك ويجيبك بالصوت" : "Talk: it listens and answers aloud")}>
              {listening ? <Square size={13} fill="currentColor" /> : <Mic size={17} />}
            </button>
          )}
        </div>
      </div>
      <p className="acmp-hint">{ar ? <>Enter للإرسال · Shift + Enter لسطر جديد · @ لاختيار حقل</> : <>Enter to send · Shift + Enter for a new line · @ for a field</>}</p>
    </form>
  );
}
