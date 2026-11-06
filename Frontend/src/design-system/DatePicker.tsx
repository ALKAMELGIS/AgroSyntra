import { CalendarDays, ChevronLeft, ChevronRight, Radio, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { currentLang } from "@/lib/i18n";
import "./datepicker.css";

/** Calendar date as "YYYY-MM-DD" in local time (never shifted by the time zone). */
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };
export const todayYmd = () => ymd(new Date());
const locale = () => (currentLang() === "ar" ? "ar" : undefined);
export const fmtDay = (s: string) => parse(s).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
const monthName = (y: number, m: number, style: "long" | "short" = "long") => new Date(y, m, 1).toLocaleDateString(locale(), { month: style });
const weekdays = () => {
  const base = new Date(2024, 0, 7); // a Sunday
  const first = currentLang() === "ar" ? 6 : 1; // Saturday first in Arabic, Monday elsewhere
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(base); d.setDate(base.getDate() + ((first + i) % 7)); return d.toLocaleDateString(locale(), { weekday: "narrow" }); });
};
const firstWeekday = () => (currentLang() === "ar" ? 6 : 1);

type View = "days" | "months" | "years";

/**
 * Calendar grid with day / month / year navigation. `mode="range"` picks a start and an end with two clicks.
 * `marks` are days that have data (a dot under the number). Nothing is restricted unless `min` / `max` are given.
 */
export function Calendar({ mode = "single", value, range, onPick, onRange, marks, min, max }: {
  mode?: "single" | "range"; value?: string | null; range?: [string, string] | null; onPick?: (d: string) => void;
  onRange?: (r: [string, string]) => void; marks?: Set<string>; min?: string; max?: string;
}) {
  const anchor = value || range?.[1] || todayYmd();
  const [cursor, setCursor] = useState(() => { const d = parse(anchor); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [view, setView] = useState<View>("days");
  const [pending, setPending] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const today = todayYmd();

  const cells = useMemo(() => {
    const first = new Date(cursor.y, cursor.m, 1);
    const lead = (first.getDay() - firstWeekday() + 7) % 7;
    const out: { d: string; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const dt = new Date(cursor.y, cursor.m, 1 - lead + i);
      out.push({ d: ymd(dt), inMonth: dt.getMonth() === cursor.m });
    }
    return out;
  }, [cursor]);

  const shift = (n: number) => setCursor((c) => {
    if (view === "years") return { ...c, y: c.y + n * 12 };
    if (view === "months") return { ...c, y: c.y + n };
    const d = new Date(c.y, c.m + n, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const off = (d: string) => (min != null && d < min) || (max != null && d > max);
  const lo = pending ?? range?.[0] ?? null;
  const hi = pending ? (hover && hover >= pending ? hover : null) : range?.[1] ?? null;
  const pick = (d: string) => {
    if (off(d)) return;
    if (mode === "single") { onPick?.(d); return; }
    if (!pending) { setPending(d); return; }
    const [a, b] = d < pending ? [d, pending] : [pending, d];
    setPending(null);
    onRange?.([a, b]);
  };
  const yearStart = cursor.y - (cursor.y % 12);

  return (
    <div className="cal" onKeyDown={(e) => { if (e.key === "PageUp") { e.preventDefault(); shift(-1); } if (e.key === "PageDown") { e.preventDefault(); shift(1); } }}>
      <div className="cal-head">
        <button type="button" className="cal-nav" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft size={16} /></button>
        <div className="cal-title" data-no-i18n>
          {view === "days" && <button type="button" onClick={() => setView("months")}>{monthName(cursor.y, cursor.m)}</button>}
          {view !== "years" && <button type="button" onClick={() => setView("years")}>{cursor.y}</button>}
          {view === "years" && <span>{yearStart} – {yearStart + 11}</span>}
        </div>
        <button type="button" className="cal-nav" onClick={() => shift(1)} aria-label="Next"><ChevronRight size={16} /></button>
      </div>
      {view === "days" && (
        <div className="cal-grid" role="grid" data-no-i18n onMouseLeave={() => setHover(null)}>
          {weekdays().map((w, i) => <span key={i} className="cal-wd" aria-hidden>{w}</span>)}
          {cells.map(({ d, inMonth }) => {
            const sel = mode === "single" ? d === value : d === lo || d === hi;
            const inRange = mode === "range" && lo && hi && d > lo && d < hi;
            return (
              <button key={d} type="button" role="gridcell" aria-selected={sel} disabled={off(d)} onClick={() => pick(d)} onMouseEnter={() => setHover(d)}
                className={["cal-day", inMonth ? "" : "out", sel ? "sel" : "", inRange ? "in" : "", d === today ? "today" : "", marks?.has(d) ? "mark" : ""].filter(Boolean).join(" ")}
                aria-label={fmtDay(d)}>
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
      )}
      {view === "months" && (
        <div className="cal-grid cal-grid--12" data-no-i18n>
          {Array.from({ length: 12 }, (_, m) => (
            <button key={m} type="button" className={`cal-cell${m === cursor.m ? " sel" : ""}`} onClick={() => { setCursor({ y: cursor.y, m }); setView("days"); }}>{monthName(cursor.y, m, "short")}</button>
          ))}
        </div>
      )}
      {view === "years" && (
        <div className="cal-grid cal-grid--12" data-no-i18n>
          {Array.from({ length: 12 }, (_, i) => yearStart + i).map((y) => (
            <button key={y} type="button" className={`cal-cell${y === cursor.y ? " sel" : ""}`} onClick={() => { setCursor({ y, m: cursor.m }); setView("months"); }}>{y}</button>
          ))}
        </div>
      )}
      {mode === "range" && pending && <p className="cal-hint">Pick the end date</p>}
    </div>
  );
}

/** A trigger with a calendar under it (a bottom sheet on phones). Closes on outside click and Esc. */
function Popover({ trigger, open, setOpen, children, align = "start", className }: {
  trigger: ReactNode; open: boolean; setOpen: (o: boolean) => void; children: ReactNode; align?: "start" | "end"; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open, setOpen]);
  useLayoutEffect(() => { // open upwards when there is no room below
    if (!open || !ref.current || !pop.current) return;
    const r = ref.current.getBoundingClientRect();
    setUp(r.bottom + pop.current.offsetHeight + 12 > window.innerHeight && r.top > pop.current.offsetHeight + 12);
  }, [open]);
  return (
    <div className={`dp${className ? ` ${className}` : ""}`} ref={ref}>
      {trigger}
      {open && <div ref={pop} className={`dp-pop dp-pop--${align}${up ? " dp-pop--up" : ""}`} role="dialog" aria-label="Choose a date">{children}</div>}
    </div>
  );
}

/** Drop-in for `<input type="date">`: same "YYYY-MM-DD" value, any date allowed unless min / max say otherwise. */
export function DateInput({ value, onChange, min, max, placeholder = "Pick a date", clearable = true, className, "aria-label": ariaLabel, id }: {
  value: string | null | undefined; onChange: (v: string) => void; min?: string; max?: string; placeholder?: string; clearable?: boolean;
  className?: string; "aria-label"?: string; id?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} setOpen={setOpen} className={className}
      trigger={
        <button type="button" id={id} className="input dp-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen(!open)}>
          <CalendarDays size={15} aria-hidden />
          <span className={value ? "num" : "dp-placeholder"} data-no-i18n={value ? "" : undefined}>{value ? fmtDay(value) : placeholder}</span>
        </button>
      }>
      <Calendar value={value || null} min={min} max={max} onPick={(d) => { onChange(d); setOpen(false); }} />
      <div className="dp-foot">
        <button type="button" onClick={() => { onChange(todayYmd()); setOpen(false); }} disabled={(max != null && todayYmd() > max) || (min != null && todayYmd() < min)}>Today</button>
        {clearable && value && <button type="button" onClick={() => { onChange(""); setOpen(false); }}><X size={13} aria-hidden /> Clear</button>}
      </div>
    </Popover>
  );
}

export type RangePreset = { label: string; range: () => [string, string] };
export const RANGE_PRESETS: RangePreset[] = [
  { label: "Last 30 days", range: () => [ymd(new Date(Date.now() - 29 * 864e5)), todayYmd()] },
  { label: "Last 90 days", range: () => [ymd(new Date(Date.now() - 89 * 864e5)), todayYmd()] },
  { label: "This year", range: () => [`${new Date().getFullYear()}-01-01`, todayYmd()] },
  { label: "Last 12 months", range: () => [ymd(new Date(Date.now() - 364 * 864e5)), todayYmd()] },
  { label: "Last year", range: () => { const y = new Date().getFullYear() - 1; return [`${y}-01-01`, `${y}-12-31`]; } },
];

/** A date range: quick presets on the side, any custom range on the calendar. */
export function DateRangePicker({ value, onChange, presets = RANGE_PRESETS, align = "end", className }: {
  value: [string, string]; onChange: (r: [string, string], label?: string) => void; presets?: RangePreset[]; align?: "start" | "end"; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = presets.find((p) => { const [a, b] = p.range(); return a === value[0] && b === value[1]; });
  return (
    <Popover open={open} setOpen={setOpen} align={align} className={className}
      trigger={
        <button type="button" className="dp-trigger dp-trigger--pill" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <CalendarDays size={15} aria-hidden />
          {active && <b>{active.label}</b>}
          <span className="num" data-no-i18n>{fmtDay(value[0])} – {fmtDay(value[1])}</span>
        </button>
      }>
      <div className="dp-range">
        {presets.length > 0 && <ul className="dp-presets">
          {presets.map((p) => (
            <li key={p.label}><button type="button" aria-pressed={active?.label === p.label} onClick={() => { onChange(p.range(), p.label); setOpen(false); }}>{p.label}</button></li>
          ))}
        </ul>}
        <Calendar mode="range" range={value} onRange={(r) => { onChange(r); setOpen(false); }} />
      </div>
    </Popover>
  );
}

/**
 * The date of satellite data on screen. "Latest" follows the newest acquisition by itself (and moves on when a new one
 * arrives); any other day of the calendar is historical: the nearest acquisition on or before it is shown.
 * Days with an acquisition carry a dot.
 */
export function DataDatePicker({ dates, value, latest, live, onPick, onLatest, onPrev, onNext, canPrev, canNext }: {
  dates: string[]; value: string | null; latest: string | null; live: boolean; onPick: (d: string) => void; onLatest: () => void;
  onPrev?: () => void; onNext?: () => void; canPrev?: boolean; canNext?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const marks = useMemo(() => new Set(dates), [dates]);
  return (
    <Popover open={open} setOpen={setOpen} align="end"
      trigger={
        <div className="dd-pill">
          <button type="button" aria-label="Previous date" disabled={!canPrev} onClick={onPrev}><ChevronLeft size={16} /></button>
          <button type="button" className="dd-date" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
            {live && <i className="dd-live" aria-hidden />}<span className="num" data-no-i18n>{value ? fmtDay(value) : "—"}</span>
          </button>
          <button type="button" aria-label="Next date" disabled={!canNext} onClick={onNext}><ChevronRight size={16} /></button>
        </div>
      }>
      <div className="dd-modes" role="radiogroup" aria-label="Data">
        <button type="button" role="radio" aria-checked={live} onClick={() => { onLatest(); setOpen(false); }}><Radio size={13} aria-hidden /> Latest</button>
        <button type="button" role="radio" aria-checked={!live} onClick={() => undefined}>Historical</button>
      </div>
      <Calendar value={value} marks={marks} onPick={(d) => { onPick(d); setOpen(false); }} />
      <div className="dp-foot">
        <span className="dp-legend"><i aria-hidden /> Satellite data</span>
        {latest && <button type="button" onClick={() => { onLatest(); setOpen(false); }}><span>Latest</span> · <span className="num" data-no-i18n>{fmtDay(latest)}</span></button>}
      </div>
    </Popover>
  );
}
