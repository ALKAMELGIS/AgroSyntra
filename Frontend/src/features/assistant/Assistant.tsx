import { Camera, ClipboardCheck, CloudSun, Droplets, History, Image as ImageIcon, Database, FileSpreadsheet, FileText, FileType2, Layers, Leaf, Loader2, MessageSquare, Paperclip, Radio, RotateCcw, ScanLine, Sprout, SquarePen, TestTubes, Volume2, VolumeX, X } from "lucide-react";
import { takePendingOpen } from "./events";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Button, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { AnswerCard, ContextPanel, ConvList, LiveProgress, ScopePicker, TraceLine, foldLive, streamChat, type Live, type Trace, currentConv, loadConvs, newId, saveConvs, setCurrentConv, TOOL_TEXT, type Card, type Conv, type Used } from "./AdvisorParts";
import { ActivityPane, TodayBar, TodayCard, type Command } from "./AgentParts";
import { Composer, loadDepth, mentionedField, type Depth, type MentionField } from "./Composer";
import { highlightLocations, showMapLayer } from "./mapLink";
import "./assistant.css";

const PlantCamera = lazy(() => import("./PlantCamera"));

/** The agent's face: the mascot, animated where it invites a question (still when motion is reduced). */
type Mood = "idle" | "thinking" | "listening" | "speaking";
/** The Advisor's mark: a friendly bot head that is also a speech bubble (visor, two eyes, small ears) on the brand
 *  disc. Thinking: the eyes blink; listening: a ring pulses; speaking: the eyes become a voice wave.
 *  Everything stands still with prefers-reduced-motion. */
const HEAD = "M32 8c14 0 24 8 24 20s-10 20-24 20h-8l-10 9 2-11C9 42 8 36 8 28 8 16 18 8 32 8z";
function AgentFace({ mood = "idle" }: { moving?: boolean; mood?: Mood }) {
  return (
    <span className={`agent-face is-${mood}`} aria-hidden>
      <svg viewBox="0 0 60 60">
        <circle className="af-ring" cx="30" cy="30" r="28" />
        <circle className="af-disc" cx="30" cy="30" r="30" />
        <g transform="translate(10.8 11.5) scale(.6)">
          <circle className="af-head" cx="7" cy="28" r="4" />
          <circle className="af-head" cx="57" cy="28" r="4" />
          <path className="af-head" d={HEAD} />
          <rect className="af-visor" x="16" y="18" width="32" height="20" rx="10" />
          {mood === "speaking"
            ? <g className="af-wave">{[0, 1, 2, 3].map((i) => <rect key={i} x={22.5 + i * 5.5} y="22" width="3.4" height="12" rx="1.7" />)}</g>
            : <g className="af-eyes"><circle cx="25" cy="28" r="3.4" /><circle cx="39" cy="28" r="3.4" /></g>}
        </g>
        <circle className="af-dot" cx="50" cy="10" r="5.5" />
      </svg>
    </span>
  );
}

const greeting = (ar: boolean) => {
  const h = new Date().getHours();
  return ar ? (h < 12 ? "صباح الخير" : "مساء الخير") : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

type FileRef = { id: string; name: string; kind: string };
type AFile = FileRef & { summary: string; flags: { label: string; count: number }[]; measures: unknown[]; fields: string[]; size: number };
type Msg = { role: "user" | "assistant"; content: string; source?: "ai" | "builtin"; error?: boolean; files?: FileRef[]; tools?: string[]; card?: Card; used?: Used[]; trace?: Trace; fresh?: boolean };
type Reply = { answer: string; source: "ai" | "builtin"; provider?: "anthropic" | "gemini" | "openai"; suggestions: string[]; tools?: string[]; card?: Card; used?: Used[] };
type Tab = "chat" | "files" | "plants" | "data" | "activity";
type Up = { key: string; name: string; state: "up" | "err"; error?: string };

const KEY = "ags.assistant";
const FKEY = "ags.assistant.files";
const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.docx,.pdf,.txt,.md,.json,image/*";
const START = {
  en: ["What needs my attention today?", "Which fields need irrigation this week?", "This month's farm report", "Is the weather good for spraying?"],
  ar: ["ما الذي يحتاج انتباهي اليوم؟", "أي الحقول تحتاج ري هذا الأسبوع؟", "تقرير المزرعة لهذا الشهر", "هل الطقس مناسب للرش؟"],
};

/** What the Advisor looked at to answer (the tools it called), in plain words. */
const TOOL_LABEL = TOOL_TEXT;
const VOICE_LANGS: [string, string][] = [["ar", "العربية"], ["en-US", "English"], ["fr-FR", "Français"]];
const VKEY = "ags.advisor.voice";
type Native = { listen?: (lang: string) => void };
const native = (): Native | undefined => (window as unknown as { AgsNative?: Native }).AgsNative;

/** Direction of a line from its first strong letter: Arabic → rtl, Latin → ltr (each line on its own, so mixed answers read right). */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR = /[A-Za-z\u00C0-\u024F]/;
function dirOf(s: string, fallback: "rtl" | "ltr" = "ltr"): "rtl" | "ltr" {
  for (const ch of s) { if (RTL.test(ch)) return "rtl"; if (LTR.test(ch)) return "ltr"; }
  return fallback;
}

/** **bold**, "- " bullets and line breaks: all the formatting the assistant uses. Text only, never HTML. */
export function rich(text: string, fallback: "rtl" | "ltr"): ReactNode {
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

function FileIcon({ kind, size = 15 }: { kind: string; size?: number }) {
  if (kind === "xlsx" || kind === "csv") return <FileSpreadsheet size={size} aria-hidden />;
  if (kind === "pdf") return <FileType2 size={size} aria-hidden />;
  if (kind === "image") return <ImageIcon size={size} aria-hidden />;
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
  const routeField = loc.pathname.match(/^\/fields\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [convs, setConvs] = useState<Conv<Msg>[]>(() => {
    const c = loadConvs<Msg>();
    const old = load<Msg>(KEY); // the single conversation kept before conversations were saved
    if (!c.length && old.length) return [{ id: newId(), title: old.find((m) => m.role === "user")?.content.slice(0, 60) ?? "", at: Date.now(), msgs: old }];
    return c;
  });
  const [convId, setConvId] = useState<string>(() => { const cur = currentConv(); return cur && loadConvs<Msg>().some((c) => c.id === cur) ? cur : (loadConvs<Msg>()[0]?.id ?? newId()); });
  const [msgs, setMsgs] = useState<Msg[]>(() => convs.find((c) => c.id === convId)?.msgs ?? []);
  // the map highlights the places of the latest answer (by Location ID) while the conversation is open
  const lastLocs = [...msgs].reverse().find((m) => m.role === "assistant")?.card?.locations;
  const locKey = (lastLocs ?? []).map((l) => l.location_id).join(",");
  useEffect(() => { highlightLocations(lastLocs ?? []); }, [locKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => highlightLocations([]), []);
  // a fresh answer about an index puts that index's live layer on the map right away (only fresh ones, not on reopening)
  const lastMsg = msgs[msgs.length - 1];
  const freshLayer = lastMsg?.role === "assistant" && lastMsg.fresh ? lastMsg.card?.map_layer : undefined;
  useEffect(() => { if (freshLayer) showMapLayer(freshLayer); }, [freshLayer]);
  const [scope, setScope] = useState<{ id: string | null; name: string | null }>(() => { try { return JSON.parse(localStorage.getItem("ags.advisor.scope") || "null") ?? { id: null, name: null }; } catch { return { id: null, name: null }; } });
  const [histOpen, setHistOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const [sugg, setSugg] = useState<string[]>(START[lang]);
  const [ai, setAi] = useState<boolean | null>(aiCache);
  const [ups, setUps] = useState<Up[]>([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [talking, setTalking] = useState(false); // a fresh answer is arriving on screen
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [tab, setTab] = useState<Tab>("chat");
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null); // a picked photo waiting for the user's choice
  const [sendPhotos, setSendPhotos] = useState(false); // the user agreed to send the attached photos to the AI service
  const [depth, setDepth] = useState<Depth>(loadDepth);
  const farmFields = useApi<MentionField[]>("/fields", []);
  const [, setTick] = useState(0); // re-draws the header's "Thinking · 6 s" every second
  useEffect(() => { if (!busy) return; const t = window.setInterval(() => setTick((x) => x + 1), 1000); return () => window.clearInterval(t); }, [busy]);
  const [voice, setVoice] = useState<string>(() => { try { return localStorage.getItem(VKEY) || (ar ? "ar" : "en-US"); } catch { return ar ? "ar" : "en-US"; } });
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const rec = useRef<SR | null>(null);
  const handsFree = useRef(false); // a voice conversation: question by voice → answer aloud → listen again, until stopped
  const page = variant === "page";
  const attached = files ?? [];
  const fieldId = page ? scope.id : routeField;
  const routeFieldInfo = useApi<{ id: string; name: string; area_ha: number }>(!page && routeField ? `/fields/${routeField}` : null, [routeField, page]);
  const fieldName = page ? scope.name : routeFieldInfo.data?.name ?? null;
  const lastUsed = [...msgs].reverse().find((m) => m.role === "assistant" && m.used?.length)?.used;
  const starters = fieldName ? (ar ? [`كيف حال ${fieldName}؟`, `متى الري القادم لـ ${fieldName} وكم؟`, `تقرير الموجز الأسبوعي لـ ${fieldName}`, `سجّل ري اليوم لـ ${fieldName}`]
    : [`How is ${fieldName} doing?`, `When and how much to irrigate ${fieldName}?`, `Weekly brief report for ${fieldName}`, `Record today's irrigation on ${fieldName}`]) : START[lang];

  useEffect(() => {
    setCurrentConv(convId);
    setConvs((cs) => {
      const rest = cs.filter((c) => c.id !== convId);
      const next = msgs.length ? [{ id: convId, title: msgs.find((m) => m.role === "user")?.content.slice(0, 60) ?? "", at: Date.now(), msgs: msgs.slice(-30).map(({ fresh: _f, ...x }) => x) }, ...rest] : rest;
      saveConvs(next);
      return next;
    });
  }, [msgs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem("ags.advisor.scope", JSON.stringify(scope)); } catch { /* storage blocked */ } }, [scope]);
  useEffect(() => { if (!msgs.length) setSugg(starters); }, [fieldName]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    if (aiCache === null) api<{ ai: boolean }>("/assistant/status").then((s) => { aiCache = s.ai; setAi(s.ai); }).catch(() => setAi(false));
    return () => { rec.current?.stop(); window.speechSynthesis?.cancel(); };
  }, []);
  useEffect(() => { if (pending) { void ask(pending); onPendingDone?.(); } }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Reads an answer aloud in the most natural voice the device has (neural / online voices first). */
  function speak(text: string, i: number, then?: () => void) {
    const s = window.speechSynthesis;
    if (!s) return;
    if (speaking === i) { s.cancel(); setSpeaking(null); handsFree.current = false; return; }
    s.cancel();
    const u = new SpeechSynthesisUtterance(plain(text));
    const want = ar || /[\u0600-\u06FF]/.test(text) ? "ar" : "en";
    u.lang = want === "ar" ? "ar-AE" : "en-US";
    const voices = s.getVoices().filter((x) => x.lang.toLowerCase().startsWith(want));
    const v = voices.find((x) => /natural|neural|online|premium|enhanced/i.test(x.name)) ?? voices.find((x) => /google/i.test(x.name)) ?? voices[0];
    if (v) u.voice = v;
    u.rate = 1; u.pitch = 1;
    u.onend = () => { setSpeaking(null); then?.(); };
    u.onerror = () => setSpeaking(null);
    setSpeaking(i);
    s.speak(u);
  }

  async function ask(text: string, viaVoice = false) {
    const message = text.trim();
    if (!message || busy) return;
    rec.current?.stop();
    const history = msgs.filter((m) => !m.error).slice(-20).map(({ role, content }) => ({ role, content: content.slice(0, 6000) })); // the advisor reads the latest 20 turns
    const refs = attached.map(({ id, name, kind }) => ({ id, name, kind }));
    setMsgs((m) => [...m, { role: "user", content: message, files: refs.length ? refs : undefined }]);
    setQ("");
    setBusy(true);
    try {
      const named = mentionedField(message, farmFields.data ?? []); // "@Pivot 2" makes the question about that field
      const body = { message, history, field_id: named?.id ?? fieldId, lang, files: refs.map((f) => f.id), send_photos: sendPhotos, depth };
      const t0 = Date.now();
      let state: Live = { phase: "think", turn: 0, steps: [], t0 };
      let checked: boolean | undefined;
      setLive(state);
      stopper.current = new AbortController();
      const streamed = await streamChat<Reply>(body, (e) => {
        if (e.type === "checked") checked = e.ok;
        state = foldLive(state, e);
        setLive(state);
      }, stopper.current.signal);
      const r = streamed ?? await api<Reply>("/assistant/chat", { method: "POST", body });
      const steps = state.steps.filter((x) => x.state === "done");
      const trace: Trace | undefined = steps.length ? { secs: Math.max(1, Math.round((Date.now() - t0) / 1000)), steps, checked: r.card ? (checked ?? r.card.checked) : undefined } : undefined;
      setMsgs((m) => {
        const next = [...m, { role: "assistant" as const, content: r.answer, source: r.source, tools: r.tools?.length ? [...new Set(r.tools)] : undefined, card: r.card, used: r.used, trace, fresh: true }];
        // a spoken question gets a spoken answer (as a person would reply), then the mic listens again for the next one
        const say = r.card?.spoken || r.card?.headline || r.answer;
        if (viaVoice || autoSpeak) setTimeout(() => speak(say, next.length - 1, () => { if (viaVoice && handsFree.current) dictate(true); }), 0);
        return next;
      });
      if (r.suggestions?.length) setSugg(r.suggestions);
      setSendPhotos(false);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsgs((m) => [...m, { role: "assistant", content: errorMessage(e), error: true }]);
    } finally {
      setBusy(false);
      setLive(null);
      stopper.current = null;
    }
  }

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    for (const f of Array.from(list).slice(0, 5)) {
      if (f.type.startsWith("image/")) {
        const url = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f); });
        if (ai && setFiles) { setPhoto({ file: f, url }); return; } // the user chooses: this phone's model, or the Advisor (AI)
        onClose?.();
        nav("/assistant/camera", { state: { image: url } }); // diagnosed on this device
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

  function photoOnDevice() {
    if (!photo) return;
    const url = photo.url;
    setPhoto(null);
    onClose?.();
    nav("/assistant/camera", { state: { image: url } });
  }

  async function photoToAdvisor() {
    if (!photo || !setFiles) return;
    const f = photo.file;
    setPhoto(null);
    setSendPhotos(true);
    const key = `${f.name}-${Date.now()}`;
    setUps((u) => [...u, { key, name: f.name, state: "up" }]);
    try {
      const form = new FormData();
      form.append("file", f, f.name || "photo.jpg");
      form.append("lang", lang);
      const r = await api<AFile>("/assistant/files", { method: "POST", form });
      setFiles((x) => [...x.filter((y) => y.id !== r.id), r].slice(-5));
      setUps((u) => u.filter((x) => x.key !== key));
      if (!q.trim()) setQ(ar ? "ما هذا؟ وما الذي أفعله؟" : "What is this, and what should I do?");
      input.current?.focus();
    } catch (e) {
      setUps((u) => u.map((x) => (x.key === key ? { ...x, state: "err", error: errorMessage(e) } : x)));
    }
  }

  function pickVoice(v: string) {
    setVoice(v);
    try { localStorage.setItem(VKEY, v); } catch { /* storage blocked */ }
  }

  /** Voice: the question is heard, sent as soon as the speaker stops, and answered aloud; then it listens again
   *  (hands-free) until the mic is tapped or nothing is said. `again` = called after an answer was read. */
  function dictate(again = false) {
    if (listening) { handsFree.current = false; rec.current?.stop(); return; }
    if (!again) { window.speechSynthesis?.cancel(); setSpeaking(null); }
    handsFree.current = true;
    const base = !again && q ? `${q.trimEnd()} ` : "";
    const done = (t: string) => {
      const text = (base + t).trim();
      if (text) { setQ(""); void ask(text, true); } else { handsFree.current = false; input.current?.focus(); }
    };
    // the Android app: the phone's own speech recognizer (dialects included); the page gets the text back
    const nat = native();
    if (nat?.listen) {
      (window as unknown as { __agsSpeech?: (t: string | null) => void }).__agsSpeech = (t) => { setListening(false); done(t ?? ""); };
      setListening(true);
      nat.listen(voice);
      return;
    }
    if (!SRClass) return;
    const r = new SRClass();
    r.lang = voice === "ar" ? "ar-AE" : voice;
    r.interimResults = true;
    r.continuous = false;
    let heard = "";
    r.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      heard = t;
      setQ(base + t);
    };
    r.onerror = (e) => { handsFree.current = false; if (e.error === "not-allowed") toast(ar ? "لم يُسمح باستخدام الميكروفون" : "Microphone permission was denied", true); };
    r.onend = () => { setListening(false); rec.current = null; done(heard); };
    rec.current = r;
    setListening(true);
    r.start();
  }

  const status = ai ? (ar ? "من بيانات مزرعتك والمكتبة الزراعية" : "From your farm's data and the agronomy library") : (ar ? "المستشار المدمج · من بيانات مزرعتك" : "Built-in advisor · from your farm's data");
  const [planning, setPlanning] = useState(false);
  const lastRole = msgs[msgs.length - 1]?.role;
  useEffect(() => { // the mark "speaks" for a moment when an answer lands
    if (lastRole !== "assistant") return;
    setTalking(true);
    const t = window.setTimeout(() => setTalking(false), 2400);
    return () => window.clearTimeout(t);
  }, [msgs.length, lastRole]);
  const mood: Mood = listening ? "listening" : busy || planning ? "thinking" : speaking !== null || talking ? "speaking" : "idle";
  // "Irrigation" on the start screen: this week's irrigation by the water balance, as jobs to confirm
  const planWeek = async () => {
    setPlanning(true);
    try {
      const items = (await api<{ items: Command[] }>(`/assistant/irrigation-week?lang=${ar ? "ar" : "en"}`, { method: "POST" })).items;
      const head = items.length ? (ar ? `خطة ري الأسبوع جاهزة لـ ${items.length} حقول: أكّدها لتُضاف إلى العمليات.` : `This week's irrigation is ready for ${items.length} field(s): confirm to add it to Operations.`)
        : (ar ? "لا يحتاج أي حقل مروي إلى ماء هذا الأسبوع حسب ميزان المياه." : "No irrigated field needs water this week by the water balance.");
      setMsgs((m) => [...m, { role: "assistant", content: head, source: "builtin", card: { headline: head, facts: [], actions: [], missing: [], sources: [], commands: items }, fresh: true }]);
    } catch (e) { toast(errorMessage(e), true); } finally { setPlanning(false); }
  };
  const showPlan = (items: Command[]) => {
    const head = items.length ? (ar ? `خطة ري الأسبوع جاهزة لـ ${items.length} حقول: أكّدها لتُضاف إلى العمليات.` : `This week's irrigation is ready for ${items.length} field(s): confirm to add it to Operations.`)
      : (ar ? "لا يحتاج أي حقل مروي إلى ماء هذا الأسبوع حسب ميزان المياه." : "No irrigated field needs water this week by the water balance.");
    setMsgs((m) => [...m, { role: "assistant", content: head, source: "builtin", card: { headline: head, facts: [], actions: [], missing: [], sources: [], commands: items }, fresh: true }]);
  };
  const reset = () => { handsFree.current = false; setConvId(newId()); setMsgs([]); setSugg(starters); setHistOpen(false); window.speechSynthesis?.cancel(); };
  const pick = (id: string) => { const c = convs.find((x) => x.id === id); if (!c) return; setConvId(id); setMsgs(c.msgs); setSugg(starters); setHistOpen(false); setTab("chat"); };
  const drop = (id: string) => { setConvs((cs) => { const n = cs.filter((c) => c.id !== id); saveConvs(n); return n; }); if (id === convId) { setConvId(newId()); setMsgs([]); } };
  const convList = <ConvList convs={convs} current={convId} onPick={pick} onNew={() => { reset(); setTab("chat"); }} onDelete={drop} />;
  const chat = (
    <div className={`asst asst--${variant}`} role={variant === "pop" ? "dialog" : "region"} aria-label="Advisor"
      onDragOver={page ? (e) => e.preventDefault() : undefined} onDrop={page ? (e) => { e.preventDefault(); void upload(e.dataTransfer.files); } : undefined}>
      {variant === "pop" && (
        <header className="asst-head">
          <span className="asst-badge is-agent"><AgentFace mood={mood} /></span>
          <div className="asst-title" data-no-i18n><b>{ar ? "المستشار" : "Advisor"}</b>
            <span className={`asst-live${busy ? " is-busy" : ""}`}><i />{busy ? `${ar ? "يفكّر" : "Thinking"} · ${Math.max(1, Math.round((Date.now() - (live?.t0 ?? Date.now())) / 1000))} ${ar ? "ث" : "s"}`
              : fieldName ? `${fieldName}${routeFieldInfo.data ? ` · ${routeFieldInfo.data.area_ha.toFixed(1)} ${ar ? "هـ" : "ha"}` : ""}` : status}</span></div>
          <button type="button" className="asst-icon" onClick={() => { onClose?.(); nav("/assistant"); }} title="Open full page" aria-label="Open full page">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
          </button>
          {msgs.length > 0 && <button type="button" className="asst-icon" onClick={reset} title="New conversation" aria-label="New conversation"><RotateCcw size={15} /></button>}
          <button type="button" className="asst-icon" onClick={onClose} title="Close" aria-label="Close"><X size={17} /></button>
        </header>
      )}
      {page && (
        <header className="asst-top">
          <div className="asst-top-row" data-no-i18n>
            <span className="asst-badge is-agent"><AgentFace mood={mood} /></span>
            <span className="asst-top-title"><b>{ar ? "المستشار" : "Advisor"}</b><small className={busy ? "is-busy" : ""}><i />{busy ? `${ar ? "يفكّر" : "Thinking"} · ${Math.max(1, Math.round((Date.now() - (live?.t0 ?? Date.now())) / 1000))} ${ar ? "ث" : "s"}` : status}</small></span>
            <span className="grow" />
            <ScopePicker value={scope.id} onChange={(id, name) => setScope({ id, name })} />
            <button type="button" className={`asst-icon adv-hist-btn${histOpen ? " is-on" : ""}`} aria-expanded={histOpen} onClick={() => setHistOpen((v) => !v)}
              title={ar ? "المحادثات" : "Conversations"} aria-label={ar ? "المحادثات" : "Conversations"}><History size={18} aria-hidden /></button>
            {(SRClass || native()?.listen) && (
              <select className="asst-voice" value={voice} onChange={(e) => pickVoice(e.target.value)} aria-label={ar ? "لغة الصوت" : "Voice language"} title={ar ? "لغة الإملاء الصوتي" : "Dictation language"}>
                {VOICE_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            )}
            {"speechSynthesis" in window && (
              <button type="button" className={`asst-icon ${autoSpeak ? "is-on" : ""}`} aria-pressed={autoSpeak} onClick={() => { setAutoSpeak((v) => !v); window.speechSynthesis.cancel(); }}
                title={ar ? "قراءة الإجابات بصوت عالٍ" : "Read answers aloud"} aria-label={ar ? "الرد الصوتي" : "Voice replies"}>
                {autoSpeak ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}
              </button>
            )}
            {msgs.length > 0 && <button type="button" className="asst-icon" onClick={() => { reset(); setTab("chat"); }} title={ar ? "محادثة جديدة" : "New conversation"} aria-label={ar ? "محادثة جديدة" : "New conversation"}><SquarePen size={18} aria-hidden /></button>}
          </div>
          {histOpen && <div className="adv-hist-pop">{convList}</div>}
          <div className="asst-tabs" role="tablist" aria-label={ar ? "أقسام المساعد" : "Assistant sections"}>
            {([["chat", <MessageSquare key="c" size={16} />, ar ? "المحادثة" : "Chat", 0],
              ["files", <Paperclip key="f" size={16} />, ar ? "الملفات" : "Files", attached.length],
              ["plants", <Leaf key="p" size={16} />, ar ? "صحة النبات" : "Plant health", 0],
              ["data", <Database key="d" size={16} />, ar ? "مصادر البيانات" : "Data sources", 0],
              ["activity", <ClipboardCheck key="a" size={16} />, ar ? "السجل" : "Log", 0]] as [Tab, ReactNode, string, number][]).map(([k, ic, label, n]) => (
              <button key={k} type="button" role="tab" aria-label={label} title={label} aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)} data-no-i18n>
                {ic}<span>{label}</span>{n > 0 && <em>{n}</em>}
              </button>
            ))}
            <button type="button" className="asst-tab-cam" onClick={() => nav("/assistant/camera")} aria-label={ar ? "كاميرا النبات" : "Plant camera"} data-no-i18n><ScanLine size={16} /><span>{ar ? "كاميرا النبات" : "Plant camera"}</span></button>
          </div>
        </header>
      )}
      {page && tab !== "chat" ? (
        <div className="asst-panel" role="tabpanel">
          <Panel tab={tab} files={attached} setFiles={setFiles} onAttach={() => picker.current?.click()} onAsk={(t) => { setTab("chat"); void ask(t); }}
            context={<ContextPanel fieldId={fieldId} fieldName={fieldName} used={lastUsed} />} />
        </div>
      ) : <>
      <div className="asst-body" ref={scroller} aria-live="polite">
        {msgs.length === 0 && (
          <div className="asst-home" data-no-i18n>
            {page ? <TodayCard onPlan={showPlan} /> : <>
              {/* the compact card: a greeting, and what waits today folded into one line that opens the list */}
              <div className="asst-hello is-compact">
                <span className="asst-hello-mark is-agent"><AgentFace mood={mood} /></span>
                <h3>{greeting(ar)}</h3>
                <p>{ar ? "اسأل عن حقل، أو ماء هذا الأسبوع، أو ما يجب رشّه." : "Ask about a field, the water this week or what to spray."}</p>
              </div>
              <TodayBar />
            </>}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`asst-row ${m.role}`}>
            {m.card ? <div className={`adv-answer${m.fresh ? " is-fresh" : ""}`}>{m.trace && <TraceLine trace={m.trace} />}<AnswerCard card={m.card} dir={dirOf(m.card.headline, ar ? "rtl" : "ltr")} onNavigate={onClose} /></div> :
            <div className={`asst-msg ${m.role}${m.error ? " error" : ""}`} dir={dirOf(m.content, ar ? "rtl" : "ltr")} {...(m.role === "user" ? { "data-no-i18n": "" } : {})}>
              {m.files && <span className="asst-msg-files" data-no-i18n>{m.files.map((f) => <span key={f.id}><FileIcon kind={f.kind} size={13} />{f.name}</span>)}</span>}
              {m.role === "assistant" ? rich(m.content, ar ? "rtl" : "ltr") : m.content}
              {m.tools && <p className="asst-tools" data-no-i18n>{ar ? "اطّلع على: " : "Looked at: "}{m.tools.map((t) => TOOL_LABEL[t]?.[ar ? 1 : 0] ?? t).join(" · ")}</p>}
            </div>}
            {m.role === "assistant" && !m.error && "speechSynthesis" in window && (
              <button type="button" className={`asst-speak ${speaking === i ? "on" : ""}`} onClick={() => speak(m.content, i)} aria-label={speaking === i ? "Stop reading" : "Read aloud"} title={speaking === i ? "Stop reading" : "Read aloud"}>
                {speaking === i ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            )}
          </div>
        ))}
        {busy && (live ? <LiveProgress live={live} /> : <div className="asst-msg assistant asst-typing" aria-label="Thinking"><i /><i /><i /></div>)}
      </div>
      {msgs.length === 0 && !busy && (
        <div className="asst-start" data-no-i18n>
          <div className="asst-quick">
            <button type="button" onClick={() => ask(starters[0])}><ClipboardCheck size={16} aria-hidden />{ar ? "اليوم" : "Today"}</button>
            <button type="button" onClick={() => void planWeek()} disabled={planning}>{planning ? <Loader2 size={16} className="spin" aria-hidden /> : <Droplets size={16} aria-hidden />}{ar ? "الري" : "Irrigation"}</button>
            <button type="button" onClick={() => ask(START[ar ? "ar" : "en"][3])}><CloudSun size={16} aria-hidden />{ar ? "الرش" : "Spraying"}</button>
            <button type="button" onClick={() => ask(starters[2])}><FileText size={16} aria-hidden />{ar ? "تقرير" : "Report"}</button>
          </div>
        </div>
      )}
      {!busy && msgs.length > 0 && (
        <div className="asst-sugg" data-no-i18n>
          {sugg.map((s) => <button key={s} type="button" onClick={() => ask(s)} dir="auto">{s}</button>)}
        </div>
      )}
      {photo && (
        <div className="asst-photo" role="group" aria-label={ar ? "صورة مختارة" : "Picked photo"} data-no-i18n>
          <img src={photo.url} alt="" />
          <div className="asst-photo-body">
            <b>{ar ? "كيف أحلّل هذه الصورة؟" : "How should this photo be analysed?"}</b>
            <span>{ar ? "على الهاتف: سريع ولا تخرج الصورة من جهازك (14 محصولاً). المستشار: يرسل الصورة إلى خدمة الذكاء الاصطناعي ليتعرّف على أي نبات أو شجرة أو آفة."
              : "On this phone: fast, the photo stays on your device (14 crops). Advisor: sends the photo to the AI service to identify any plant, tree or pest."}</span>
            <div className="asst-photo-actions">
              <button type="button" className="asst-photo-btn" onClick={photoOnDevice}>{ar ? "على الهاتف" : "On this phone"}</button>
              <button type="button" className="asst-photo-btn is-primary" onClick={() => void photoToAdvisor()}>{ar ? "أرسلها للمستشار" : "Send to the Advisor"}</button>
            </div>
          </div>
          <button type="button" className="asst-icon" onClick={() => setPhoto(null)} aria-label={ar ? "إلغاء" : "Cancel"}><X size={16} /></button>
        </div>
      )}
      <Composer value={q} setValue={setQ} onSend={() => void ask(q)} busy={busy} canStop={!!live} onStop={() => stopper.current?.abort()}
        listening={listening} canMic={!!(SRClass || native()?.listen)} onMic={() => dictate()} onAttach={() => picker.current?.click()}
        onCamera={() => { onClose?.(); nav("/assistant/camera"); }} fields={farmFields.data ?? []} depth={depth} setDepth={setDepth} ar={ar}
        dir={q ? dirOf(q, ar ? "rtl" : "ltr") : ar ? "rtl" : "ltr"} inputRef={input}
        placeholder={listening ? (ar ? "أستمع… تحدّث الآن" : "Listening… speak now") : ar ? "اسأل عن مزرعتك، أو @ حقلاً" : "Ask about your farm, @ a field"}
        chips={(attached.length > 0 || ups.length > 0) && (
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
      )} />
      </>}
      <input ref={picker} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
      {(!page || tab === "chat") && msgs.length > 0 && <p className="asst-note" data-no-i18n>{ar ? "تحقّق في الحقل قبل القرارات الكبيرة، واتبع ملصق أي مبيد." : "Check in the field before big decisions; follow any pesticide's label."}</p>}
    </div>
  );
  if (!page) return chat;
  // the whole page is the conversation: past conversations open from the clock, sources are a tab
  return <div className="adv-shell">{chat}</div>;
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
    const early = takePendingOpen(); // opened before this code had loaded
    if (early !== null) { setOpen(true); if (early) setPending(early); }
    return () => window.removeEventListener("ags:assistant", onOpen);
  }, []);
  useEffect(() => { if (onPage) setOpen(false); }, [onPage]);
  // phone: the round button steps out of the way while the page scrolls and while a form field is being typed in,
  // so it never sits over what the user is reading or filling in
  const [away, setAway] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    let t = 0; let typing = false;
    const onScroll = () => { if (!mq.matches) return; setAway(true); window.clearTimeout(t); t = window.setTimeout(() => { if (!typing) setAway(false); }, 1100); };
    const isField = (e: Event) => e.target instanceof HTMLElement && e.target.matches("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]") && !e.target.closest(".asst");
    const onIn = (e: Event) => { if (mq.matches && isField(e)) { typing = true; setAway(true); } };
    const onOut = (e: Event) => { if (isField(e)) { typing = false; window.clearTimeout(t); t = window.setTimeout(() => setAway(false), 300); } };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => { document.removeEventListener("scroll", onScroll, { capture: true }); document.removeEventListener("focusin", onIn); document.removeEventListener("focusout", onOut); window.clearTimeout(t); };
  }, []);
  if (onPage) return null;
  return (
    <>
      <button type="button" className={`asst-fab${open ? " on" : ""}${away && !open ? " away" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}
        aria-label="Ask the farm assistant" title="Ask the farm assistant">
        {open ? <X size={18} aria-hidden /> : <AgentFace moving mood="idle" />}
      </button>
      {open && <Chat variant="pop" onClose={() => setOpen(false)} pending={pending} onPendingDone={() => setPending(undefined)} />}
    </>
  );
}

type Finding = { id: string; label: string; crop: string; condition: string; confidence: number; field_name: string | null; taken_at: string };

/** The tabs next to the conversation: files of this conversation, plant health from the camera, and the data used. */
function Panel({ tab, files, setFiles, onAttach, onAsk, context }: {
  tab: Tab; files: AFile[]; setFiles?: (f: (x: AFile[]) => AFile[]) => void; onAttach: () => void; onAsk: (q: string) => void; context?: ReactNode;
}) {
  const ar = currentLang() === "ar";
  const nav = useNavigate();
  const found = useApi<Finding[]>(tab === "plants" ? "/plant/detections?limit=20" : null, [tab]);
  if (tab === "activity") return <ActivityPane />;
  if (tab === "files") return (
    <section className="asst-pane">
      <div className="asst-pane-h">
        <div><h3>Files in this conversation</h3><p className="subtle">Attach Excel, CSV, Word or PDF — soil lab results, yield sheets, scouting reports. I read them and link them to your fields.</p></div>
        <Button variant="primary" icon={<Paperclip size={15} />} onClick={onAttach}>Attach a file</Button>
      </div>
      {files.length === 0 ? <div className="asst-empty"><FileText size={28} /><b>No files yet</b></div> : (
        <div className="asst-fgrid" data-no-i18n>
          {files.map((f) => (
            <article key={f.id} className="asst-fcard">
              <span className="asst-fcard-ico"><FileIcon kind={f.kind} size={20} /></span>
              <span className="asst-ftxt"><b className="truncate">{f.name}</b>
                <small>{f.flags.length ? (ar ? `${f.flags.length} ملاحظات تحتاج انتباهاً` : `${f.flags.length} finding${f.flags.length > 1 ? "s" : ""} to check`) : (ar ? "لا توجد ملاحظات" : "Nothing out of range")}{f.fields.length ? ` · ${f.fields.slice(0, 3).join(", ")}` : ""}</small></span>
              <div className="asst-fcard-act">
                <Button size="sm" onClick={() => onAsk(ar ? `لخّص ${f.name}` : `Summarise ${f.name}`)}>{ar ? "لخّص" : "Summarise"}</Button>
                <button type="button" className="asst-icon" onClick={() => setFiles?.((x) => x.filter((y) => y.id !== f.id))} aria-label={ar ? "إزالة" : "Remove"} title={ar ? "إزالة" : "Remove"}><X size={16} /></button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
  if (tab === "plants") return (
    <section className="asst-pane">
      <div className="asst-cam">
        <span className="asst-cam-ico"><ScanLine size={22} /></span>
        <div><b>Plant camera</b><p>Diagnose a leaf on this device — offline, no cloud AI — and save it to the field.</p></div>
        <Button variant="primary" icon={<Camera size={15} />} onClick={() => nav("/assistant/camera")}>Open camera</Button>
      </div>
      <h4 className="asst-pane-sub">Latest plant findings</h4>
      {!found.data ? <div className="cr-loading" style={{ minHeight: 120, margin: 0 }} /> : !found.data.length ? <div className="asst-empty"><Leaf size={28} /><b>No diagnoses yet</b></div> : (
        <ul className="asst-finds" data-no-i18n>
          {found.data.map((d) => (
            <li key={d.id}><i className={d.condition.toLowerCase() === "healthy" ? "ok" : ""} />
              <span className="asst-ftxt"><b className="truncate">{d.crop} · {d.condition}</b><small>{d.field_name ?? (ar ? "بدون حقل" : "No field")} · {new Date(d.taken_at).toLocaleDateString(ar ? "ar" : undefined)} · {Math.round(d.confidence * 100)}%</small></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  const SOURCES: [ReactNode, string, string][] = [[<Layers key="f" size={18} />, "Fields and crops", "How are my fields?"], [<Leaf key="s" size={18} />, "Satellite (NDVI, NDMI)", "How is vegetation across my fields?"],
    [<CloudSun key="w" size={18} />, "Weather and forecast", "Is the weather good for spraying?"], [<Sprout key="r" size={18} />, "Crop history and yields", "What did each field grow before?"],
    [<TestTubes key="t" size={18} />, "Soil analyses", "What do my soil analyses say?"], [<Radio key="n" size={18} />, "Sensor stations", "What do my sensor stations read?"],
    [<ScanLine key="c" size={18} />, "Plant camera findings", "Any diseases found by the camera?"], [<Database key="d" size={18} />, "Alerts and planned work", "What needs my attention today?"],
    [<Layers key="o" size={18} />, "OpenLandMap (soil, land cover, terrain)", "What is my soil like?"]];
  return (
    <section className="asst-pane">
      {context && <div className="adv-ctx-pane">{context}</div>}
      <div className="asst-pane-h"><div><h3>What I can use</h3><p className="subtle">Every answer comes from your organization's data. Tap a source to ask about it.</p></div></div>
      <div className="asst-src">
        {SOURCES.map(([ic, t, q]) => <button key={t} type="button" onClick={() => onAsk(q)}>{ic}<span>{t}</span></button>)}
      </div>
    </section>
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
  const [files, setFilesState] = useState<AFile[]>(() => load<AFile>(FKEY, 5));
  const setFiles = (f: (x: AFile[]) => AFile[]) => setFilesState((x) => { const n = f(x); try { sessionStorage.setItem(FKEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  return (
    <div className="asst-page asst-page--full">
      <Chat variant="page" files={files} setFiles={setFiles} />
    </div>
  );
}

/** Open the assistant from anywhere (optionally with a question). */
export { openAssistant } from "./events";
