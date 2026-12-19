import { Pause, Play, Repeat, SkipBack, SkipForward, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { currentLang } from "@/lib/i18n";

export type PlayFrame = { date: string; mean: number | null; change: number | null };

const SPEEDS = [0.5, 1, 2] as const;
const STEP_MS = 1100; // one date a little over a second at 1×: long enough to read it, the cross-fade takes 420 ms of it

const dateLong = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { month: "short", day: "numeric", year: "numeric" });
const dateShort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { month: "short", day: "numeric" });

/** Plays the index layer through its dates. Every date is loaded on the map first (the track fills while it loads),
 *  then the dates follow each other as cross-fades, so nothing stutters. Pausing keeps the date on the map. */
export function IndexPlayer({ frames, label, at, setAt, loaded, onClose }: {
  frames: PlayFrame[]; label: string; at: number; setAt: (i: number) => void; loaded: number; onClose: (at: number) => void;
}) {
  const ar = currentLang() === "ar";
  const n = frames.length;
  const ready = loaded >= n;
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [loop, setLoop] = useState(true);
  // starts by itself once every date is in (or after a while with what is in, so a slow tile never holds it forever)
  const [waited, setWaited] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setWaited(true), 15000); return () => window.clearTimeout(t); }, []);
  const go = playing && (ready || waited);
  const atRef = useRef(at);
  atRef.current = at;
  useEffect(() => {
    if (!go || n < 2) return;
    const t = window.setInterval(() => {
      const next = atRef.current + 1;
      if (next < n) setAt(next);
      else if (loop) setAt(0);
      else setPlaying(false);
    }, STEP_MS / speed);
    return () => window.clearInterval(t);
  }, [go, speed, loop, n, setAt]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, [contenteditable]")) return;
      if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "ArrowRight") setAt(Math.min(n - 1, atRef.current + 1));
      else if (e.key === "ArrowLeft") setAt(Math.max(0, atRef.current - 1));
      else if (e.key === "Escape") onClose(atRef.current);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [n, setAt, onClose]);
  const f = frames[at];
  const pct = n > 1 ? (at / (n - 1)) * 100 : 0;
  return (
    <>
      {f && (
        <div className="ipl-now" aria-live="polite" data-no-i18n>
          <b className="num">{dateLong(f.date)}</b><span>·</span><span>{label} <b className="num">{f.mean != null ? f.mean.toFixed(2) : "—"}</b></span>
          {f.change != null && <em className={`num ${f.change < 0 ? "is-down" : "is-up"}`}>{f.change >= 0 ? "+" : "−"}{Math.abs(f.change).toFixed(2)}</em>}
        </div>
      )}
      <div className="ipl" role="group" aria-label={ar ? "تشغيل التواريخ" : "Play the dates"} data-no-i18n>
        <button type="button" className="ipl-play" onClick={() => setPlaying(!playing)} aria-label={playing ? (ar ? "إيقاف مؤقت" : "Pause") : (ar ? "تشغيل" : "Play")}>
          {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </button>
        <button type="button" className="ipl-btn" onClick={() => setAt(Math.max(0, at - 1))} disabled={at <= 0} aria-label={ar ? "السابق" : "Previous date"}><SkipBack size={15} /></button>
        <button type="button" className="ipl-btn" onClick={() => setAt(Math.min(n - 1, at + 1))} disabled={at >= n - 1} aria-label={ar ? "التالي" : "Next date"}><SkipForward size={15} /></button>
        <div className="ipl-track" dir="ltr" style={{ ["--ipl-at" as string]: `${pct}%`, ["--ipl-load" as string]: `${n ? (Math.min(loaded, n) / n) * 100 : 0}%` }}>
          <i className="ipl-load" aria-hidden />
          <i className="ipl-fill" aria-hidden />
          {frames.map((x, i) => <i key={x.date} className={`ipl-tick${i <= at ? " is-past" : ""}`} style={{ left: `${n > 1 ? (i / (n - 1)) * 100 : 0}%` }} aria-hidden />)}
          <input type="range" min={0} max={Math.max(0, n - 1)} step={1} value={at} onChange={(e) => { setPlaying(false); setAt(Number(e.target.value)); }}
            aria-label={ar ? "التاريخ" : "Date"} aria-valuetext={f ? dateLong(f.date) : undefined} />
        </div>
        <span className="ipl-date num">{!ready && !waited ? `${Math.min(loaded, n)}/${n}` : f ? dateShort(f.date) : ""}</span>
        <button type="button" className="ipl-speed num" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} aria-label={ar ? "السرعة" : "Speed"} title={ar ? "السرعة" : "Speed"}>
          {speed === 0.5 ? "½" : speed}×
        </button>
        <button type="button" className={`ipl-btn${loop ? " is-on" : ""}`} onClick={() => setLoop(!loop)} aria-pressed={loop} aria-label={ar ? "تكرار" : "Loop"} title={ar ? "تكرار" : "Loop"}><Repeat size={15} /></button>
        <button type="button" className="ipl-btn" onClick={() => onClose(at)} aria-label={ar ? "إغلاق التشغيل" : "Close the player"} title={ar ? "إغلاق" : "Close"}><X size={15} /></button>
      </div>
    </>
  );
}

/** The ▶ that starts it, at the head of a dates strip. */
export function PlayButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const ar = currentLang() === "ar";
  return (
    <button type="button" className="ipl-start" onClick={onClick} disabled={disabled} aria-label={ar ? "تشغيل التواريخ على الخريطة" : "Play the dates on the map"} title={ar ? "تشغيل التواريخ على الخريطة" : "Play the dates on the map"}>
      <Play size={18} fill="currentColor" />
    </button>
  );
}
