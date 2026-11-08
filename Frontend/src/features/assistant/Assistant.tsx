import {
  Camera, CloudSun, Database, FileSpreadsheet, FileText, FileType2, Layers, Leaf, Loader2, Mic, Paperclip, Radio, RotateCcw,
  ScanLine, SendHorizontal, Sparkles, Sprout, Square, TestTubes, Volume2, VolumeX, X,
} from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { PageHeader } from "@/design-system/PageHeader";
import { Button, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./assistant.css";

const PlantCamera = lazy(() => import("./PlantCamera"));

type FileRef = { id: string; name: string; kind: string };
type AFile = FileRef & { summary: string; flags: { label: string; count: number }[]; measures: unknown[]; fields: string[]; size: number };
type Msg = { role: "user" | "assistant"; content: string; source?: "ai" | "builtin"; error?: boolean; files?: FileRef[] };
type Reply = { answer: string; source: "ai" | "builtin"; suggestions: string[] };
type Up = { key: string; name: string; state: "up" | "err"; error?: string };

const KEY = "ags.assistant";
const FKEY = "ags.assistant.files";
const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.docx,.pdf,.txt,.md,.json,image/*";
const START = {
  en: ["What needs my attention today?", "Which fields need irrigation this week?", "Is the weather good for spraying?", "How is vegetation across my fields?"],
  ar: ["ما الذي يحتاج انتباهي اليوم؟", "أي الحقول تحتاج ري هذا الأسبوع؟", "هل الطقس مناسب للرش؟", "كيف صحة الغطاء النباتي في حقولي؟"],
};

/** Direction of a line from its first strong letter: Arabic → rtl, Latin → ltr (each line on its own, so mixed answers read right). */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR = /[A-Za-z\u00C0-\u024F]/;
export function dirOf(s: string, fallback: "rtl" | "ltr" = "ltr"): "rtl" | "ltr" {
  for (const ch of s) { if (RTL.test(ch)) return "rtl"; if (LTR.test(ch)) return "ltr"; }
  return fallback;
}

/** **bold**, "- " bullets and line breaks: all the formatting the assistant uses. Text only, never HTML. */
function rich(text: string, fallback: "rtl" | "ltr"): ReactNode {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    const d = dirOf(list.join(" "), fallback);
    blocks.push(<ul key={blocks.length} dir={d}>{list.map((l, i) => <li key={i} dir={dirOf(l, d)}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*[-•*]\s+(.*)$/);
    if (m) { list.push(m[1]); continue; }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length} dir={dirOf(line, fallback)}>{inline(line)}</p>);
  }
  flush();
  return blocks;
}
const plain = (t: string) => t.replace(/\*\*/g, "").replace(/^\s*[-•*]\s+/gm, "");

function load<T>(k: string, n = 30): T[] {
  try { return JSON.parse(sessionStorage.getItem(k) || "[]").slice(-n); } catch { return []; }
}
let aiCache: boolean | null = null;

export function FileIcon({ kind, size = 15 }: { kind: string; size?: number }) {
  if (kind === "xlsx" || kind === "csv") return <FileSpreadsheet size={size} aria-hidden />;
  if (kind === "pdf") return <FileType2 size={size} aria-hidden />;
  return <FileText size={size} aria-hidden />;
}

/** Browser speech recognition (dictation). Present in Chrome, Edge and Safari; the browser may use its own speech service. */
type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
const SRClass = (globalThis as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
  ?? (globalThis as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;

/** The conversation itself: used by the small pop-over and by the full Assistant page (they share the conversation). */
function Chat({ variant, onClose, pending, onPendingDone, files, setFiles }: {
  variant: "pop" | "page"; onClose?: () => void; pending?: string; onPendingDone?: () => void;
  files?: AFile[]; setFiles?: (f: (x: AFile[]) => AFile[]) => void;
}) {
  const lang = currentLang() === "ar" ? "ar" : "en";
  const ar = lang === "ar";
  const loc = useLocation();
  const nav = useNavigate();
  const toast = useToast();
  const fieldId = loc.pathname.match(/^\/fields\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [msgs, setMsgs] = useState<Msg[]>(() => load<Msg>(KEY));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [sugg, setSugg] = useState<string[]>(START[lang]);
  const [ai, setAi] = useState<boolean | null>(aiCache);
  const [ups, setUps] = useState<Up[]>([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const rec = useRef<SR | null>(null);
  const page = variant === "page";
  const attached = files ?? [];

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-30))); } catch { /* storage blocked */ } }, [msgs]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    if (aiCache === null) api<{ ai: boolean }>("/assistant/status").then((s) => { aiCache = s.ai; setAi(s.ai); }).catch(() => setAi(false));
    return () => { rec.current?.stop(); window.speechSynthesis?.cancel(); };
  }, []);
  useEffect(() => { if (pending) { void ask(pending); onPendingDone?.(); } }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  function speak(text: string, i: number) {
    const s = window.speechSynthesis;
    if (!s) return;
    if (speaking === i) { s.cancel(); setSpeaking(null); return; }
    s.cancel();
    const u = new SpeechSynthesisUtterance(plain(text));
    u.lang = ar ? "ar-AE" : "en-US";
    const v = s.getVoices().find((x) => x.lang.toLowerCase().startsWith(ar ? "ar" : "en"));
    if (v) u.voice = v;
    u.onend = () => setSpeaking(null);
    setSpeaking(i);
    s.speak(u);
  }

  async function ask(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    rec.current?.stop();
    const history = msgs.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    const refs = attached.map(({ id, name, kind }) => ({ id, name, kind }));
    setMsgs((m) => [...m, { role: "user", content: message, files: refs.length ? refs : undefined }]);
    setQ("");
    setBusy(true);
    try {
      const r = await api<Reply>("/assistant/chat", { method: "POST", body: { message, history, field_id: fieldId, lang, files: refs.map((f) => f.id) } });
      setMsgs((m) => {
        const next = [...m, { role: "assistant" as const, content: r.answer, source: r.source }];
        if (autoSpeak) setTimeout(() => speak(r.answer, next.length - 1), 0);
        return next;
      });
      if (r.suggestions?.length) setSugg(r.suggestions);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: errorMessage(e), error: true }]);
    } finally {
      setBusy(false);
    }
  }

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    for (const f of Array.from(list).slice(0, 5)) {
      if (f.type.startsWith("image/")) { // photos of plants go to the plant camera, which diagnoses them on this device
        const url = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f); });
        onClose?.();
        nav("/assistant/camera", { state: { image: url } });
        return;
      }
      if (!setFiles) { nav("/assistant"); toast(ar ? "أرفق الملفات من صفحة المساعد" : "Attach files on the Assistant page"); return; }
      const key = `${f.name}-${Date.now()}`;
      setUps((u) => [...u, { key, name: f.name, state: "up" }]);
      try {
        const form = new FormData();
        form.append("file", f);
        form.append("lang", lang);
        const r = await api<AFile>("/assistant/files", { method: "POST", form });
        setFiles((x) => [...x.filter((y) => y.id !== r.id), r].slice(-5));
        setUps((u) => u.filter((x) => x.key !== key));
      } catch (e) {
        setUps((u) => u.map((x) => (x.key === key ? { ...x, state: "err", error: errorMessage(e) } : x)));
      }
    }
  }

  function dictate() {
    if (!SRClass) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new SRClass();
    r.lang = ar ? "ar-AE" : "en-US";
    r.interimResults = true;
    r.continuous = false;
    const base = q ? `${q.trimEnd()} ` : "";
    r.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      setQ(base + t);
    };
    r.onerror = (e) => { if (e.error === "not-allowed") toast(ar ? "لم يُسمح باستخدام الميكروفون" : "Microphone permission was denied", true); };
    r.onend = () => { setListening(false); rec.current = null; input.current?.focus(); };
    rec.current = r;
    setListening(true);
    r.start();
  }

  const status = ai ? (ar ? "ذكاء اصطناعي · من بيانات مزرعتك" : "AI · from your farm's data") : (ar ? "المستشار المدمج · من بيانات مزرعتك" : "Built-in advisor · from your farm's data");
  const reset = () => { setMsgs([]); setSugg(START[lang]); window.speechSynthesis?.cancel(); };
  return (
    <div className={`asst asst--${variant}`} role={variant === "pop" ? "dialog" : "region"} aria-label="Farm assistant"
      onDragOver={page ? (e) => e.preventDefault() : undefined} onDrop={page ? (e) => { e.preventDefault(); void upload(e.dataTransfer.files); } : undefined}>
      {variant === "pop" && (
        <header className="asst-head">
          <span className="asst-badge"><Sparkles size={14} aria-hidden /></span>
          <div className="asst-title" data-no-i18n><b>{ar ? "مساعد AgroSyntra" : "AgroSyntra Assistant"}</b><span>{status}</span></div>
          <button type="button" className="asst-icon" onClick={() => { onClose?.(); nav("/assistant"); }} title="Open full page" aria-label="Open full page">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
          </button>
          {msgs.length > 0 && <button type="button" className="asst-icon" onClick={reset} title="New conversation" aria-label="New conversation"><RotateCcw size={15} /></button>}
          <button type="button" className="asst-icon" onClick={onClose} title="Close" aria-label="Close"><X size={17} /></button>
        </header>
      )}
      {page && (
        <div className="asst-pagebar" data-no-i18n>
          <span className="asst-status"><i />{status}</span>
          <span className="grow" />
          {"speechSynthesis" in window && (
            <button type="button" className={`btn btn-ghost btn-sm ${autoSpeak ? "is-on" : ""}`} aria-pressed={autoSpeak} onClick={() => { setAutoSpeak((v) => !v); window.speechSynthesis.cancel(); }}
              title={ar ? "قراءة الإجابات بصوت عالٍ" : "Read answers aloud"}>
              {autoSpeak ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />} {ar ? "الرد الصوتي" : "Voice replies"}
            </button>
          )}
          {msgs.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={reset}><RotateCcw size={14} aria-hidden /> {ar ? "محادثة جديدة" : "New conversation"}</button>}
        </div>
      )}
      <div className="asst-body" ref={scroller} aria-live="polite">
        {msgs.length === 0 && (
          <div className="asst-hello" data-no-i18n>
            <span className="asst-hello-mark"><Sparkles size={page ? 22 : 18} aria-hidden /></span>
            <h3>{ar ? "كيف أساعدك في مزرعتك اليوم؟" : "How can I help on your farm today?"}</h3>
            <p>{ar ? "أجيب من بيانات حقولك: صور الأقمار الصناعية، والموازنة المائية، والطقس، والتربة، والحساسات، والعمليات — ومن الملفات التي ترفقها."
              : "I answer from your own fields — satellite images, water balance, weather, soil, sensors and planned work — and from the files you attach."}</p>
            {page && (
              <div className="asst-starters">
                {START[lang].map((s) => <button key={s} type="button" onClick={() => ask(s)}><Sparkles size={14} aria-hidden />{s}</button>)}
                <button type="button" onClick={() => picker.current?.click()}><Paperclip size={14} aria-hidden />{ar ? "حلّل ملفاً (Excel أو Word أو PDF)" : "Analyse a file (Excel, Word, PDF)"}</button>
                <button type="button" onClick={() => nav("/assistant/camera")}><ScanLine size={14} aria-hidden />{ar ? "شخّص ورقة نبات بالكاميرا" : "Diagnose a leaf with the camera"}</button>
              </div>
            )}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`asst-row ${m.role}`}>
            <div className={`asst-msg ${m.role}${m.error ? " error" : ""}`} dir={dirOf(m.content, ar ? "rtl" : "ltr")} {...(m.role === "user" ? { "data-no-i18n": "" } : {})}>
              {m.files && <span className="asst-msg-files" data-no-i18n>{m.files.map((f) => <span key={f.id}><FileIcon kind={f.kind} size={13} />{f.name}</span>)}</span>}
              {m.role === "assistant" ? rich(m.content, ar ? "rtl" : "ltr") : m.content}
            </div>
            {m.role === "assistant" && !m.error && "speechSynthesis" in window && (
              <button type="button" className={`asst-speak ${speaking === i ? "on" : ""}`} onClick={() => speak(m.content, i)} aria-label={speaking === i ? "Stop reading" : "Read aloud"} title={speaking === i ? "Stop reading" : "Read aloud"}>
                {speaking === i ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            )}
          </div>
        ))}
        {busy && <div className="asst-msg assistant asst-typing" aria-label="Thinking"><i /><i /><i /></div>}
      </div>
      {!busy && (variant === "pop" || msgs.length > 0) && (
        <div className="asst-sugg" data-no-i18n>
          {sugg.map((s) => <button key={s} type="button" onClick={() => ask(s)} dir="auto">{s}</button>)}
        </div>
      )}
      {(attached.length > 0 || ups.length > 0) && (
        <div className="asst-chips" data-no-i18n>
          {attached.map((f) => (
            <span key={f.id} className="asst-chip" title={f.name}>
              <FileIcon kind={f.kind} size={14} /><span className="truncate">{f.name}</span>
              {f.flags.length > 0 && <em>{f.flags.length}</em>}
              <button type="button" onClick={() => setFiles?.((x) => x.filter((y) => y.id !== f.id))} aria-label={ar ? "إزالة" : "Remove"}><X size={12} /></button>
            </span>
          ))}
          {ups.map((u) => (
            <span key={u.key} className={`asst-chip ${u.state === "err" ? "is-err" : "is-up"}`} title={u.error}>
              {u.state === "up" ? <Loader2 size={14} className="spin" /> : <X size={14} />}<span className="truncate">{u.state === "err" ? u.error : u.name}</span>
              {u.state === "err" && <button type="button" onClick={() => setUps((x) => x.filter((y) => y.key !== u.key))} aria-label="Dismiss"><X size={12} /></button>}
            </span>
          ))}
        </div>
      )}
      <form className="asst-compose" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <div className={`asst-input ${listening ? "is-listening" : ""}`}>
          <textarea ref={input} rows={1} value={q} dir={q ? dirOf(q, ar ? "rtl" : "ltr") : ar ? "rtl" : "ltr"} maxLength={2000}
            placeholder={listening ? (ar ? "أستمع… تحدّث الآن" : "Listening… speak now") : ar ? "رسالة" : "Message"}
            aria-label="Message" onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }} />
          <button type="button" className="asst-tool" onClick={() => picker.current?.click()} aria-label="Attach a file" title={ar ? "إرفاق ملف: Excel، CSV، Word، PDF، نص أو صورة" : "Attach Excel, CSV, Word, PDF, text or a photo"}><Paperclip size={20} /></button>
          <input ref={picker} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
          <button type="button" className="asst-tool" onClick={() => { onClose?.(); nav("/assistant/camera"); }} aria-label="Plant camera" title={ar ? "كاميرا النبات" : "Plant camera"}><Camera size={20} /></button>
        </div>
        {q.trim() || !SRClass ? (
          <button type="submit" className="asst-send" disabled={!q.trim() || busy} aria-label="Send"><SendHorizontal size={19} /></button>
        ) : (
          <button type="button" className={`asst-send asst-mic ${listening ? "is-rec" : ""}`} onClick={dictate} aria-pressed={listening}
            aria-label={listening ? "Stop dictation" : "Speak your question"} title={listening ? (ar ? "إيقاف" : "Stop") : (ar ? "تحدّث بسؤالك" : "Speak your question")}>
            {listening ? <Square size={16} fill="currentColor" /> : <Mic size={20} />}
          </button>
        )}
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

type Finding = { id: string; label: string; crop: string; condition: string; confidence: number; field_name: string | null; taken_at: string };

/** Right column on wide screens: the files in this conversation, the plant camera, and what the assistant can use. */
function SidePanel({ files, setFiles }: { files: AFile[]; setFiles: (f: (x: AFile[]) => AFile[]) => void }) {
  const ar = currentLang() === "ar";
  const nav = useNavigate();
  const found = useApi<Finding[]>("/plant/detections?limit=4", []);
  const SOURCES: [ReactNode, string][] = [[<Layers key="f" size={14} />, "Fields and crops"], [<Leaf key="s" size={14} />, "Satellite (NDVI, NDMI)"], [<CloudSun key="w" size={14} />, "Weather and forecast"],
    [<Sprout key="r" size={14} />, "Crop history and yields"], [<TestTubes key="t" size={14} />, "Soil analyses"], [<Radio key="n" size={14} />, "Sensor stations"],
    [<ScanLine key="c" size={14} />, "Plant camera findings"], [<Database key="d" size={14} />, "Alerts and planned work"]];
  return (
    <aside className="asst-side">
      <section className="asst-card asst-cam">
        <span className="asst-cam-ico"><ScanLine size={20} /></span>
        <div><b>Plant camera</b><p>Diagnose a leaf on this device — offline, no cloud AI — and save it to the field.</p></div>
        <Button variant="primary" size="sm" onClick={() => nav("/assistant/camera")}>Open camera</Button>
      </section>
      <section className="asst-card">
        <h4>Files in this conversation</h4>
        {files.length === 0 ? <p className="subtle asst-small">Attach Excel, CSV, Word or PDF — soil lab results, yield sheets, scouting reports. I read them and link them to your fields.</p> : (
          <ul className="asst-files" data-no-i18n>
            {files.map((f) => (
              <li key={f.id}>
                <FileIcon kind={f.kind} size={16} />
                <span className="asst-ftxt"><b className="truncate">{f.name}</b>
                  <small>{f.flags.length ? (ar ? `${f.flags.length} ملاحظات` : `${f.flags.length} finding${f.flags.length > 1 ? "s" : ""}`) : (ar ? "مقروء" : "Read")}{f.fields.length ? ` · ${f.fields.slice(0, 3).join(", ")}` : ""}</small></span>
                <button type="button" onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))} aria-label={ar ? "إزالة" : "Remove"}><X size={13} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {(found.data?.length ?? 0) > 0 && (
        <section className="asst-card">
          <h4>Latest plant findings</h4>
          <ul className="asst-finds" data-no-i18n>
            {found.data!.map((d) => (
              <li key={d.id}><i className={d.condition.toLowerCase() === "healthy" ? "ok" : ""} /><span className="truncate">{d.crop} · {d.condition}</span><small>{d.field_name ?? ""}</small></li>
            ))}
          </ul>
        </section>
      )}
      <section className="asst-card">
        <h4>What I can use</h4>
        <ul className="asst-src">{SOURCES.map(([ic, t]) => <li key={t}>{ic}<span>{t}</span></li>)}</ul>
      </section>
    </aside>
  );
}

/** The Assistant section: the conversation on a full page, with the plant camera at /assistant/camera. */
export function AssistantPage() {
  return (
    <Routes>
      <Route path="camera" element={<Suspense fallback={<div className="shell-wait" aria-busy="true" />}><PlantCamera /></Suspense>} />
      <Route path="*" element={<AssistantHome />} />
    </Routes>
  );
}

function AssistantHome() {
  const nav = useNavigate();
  const [files, setFilesState] = useState<AFile[]>(() => load<AFile>(FKEY, 5));
  const setFiles = (f: (x: AFile[]) => AFile[]) => setFilesState((x) => { const n = f(x); try { sessionStorage.setItem(FKEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  return (
    <div className="page asst-page">
      <PageHeader title="Assistant" icon={<Sparkles size={22} />} sub="Your agricultural AI agent: fields, satellite, weather, soil, sensors, files and the plant camera"
        actions={<Button icon={<ScanLine size={15} />} onClick={() => nav("/assistant/camera")}>Plant camera</Button>} />
      <div className="asst-ws">
        <Chat variant="page" files={files} setFiles={setFiles} />
        <SidePanel files={files} setFiles={setFiles} />
      </div>
    </div>
  );
}

/** Open the assistant from anywhere (optionally with a question). */
export function openAssistant(question?: string) {
  window.dispatchEvent(new CustomEvent("ags:assistant", { detail: question ?? "" }));
}
