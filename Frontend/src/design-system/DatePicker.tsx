import { CalendarDays, Check, ChevronLeft, ChevronRight, ChevronsUpDown, Radio, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { currentLang } from "@/lib/i18n";
import { Floating } from "./Floating";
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
function Calendar({ mode = "single", value, range, onPick, onRange, marks, min, max, soft, shade }: {
  /** single mode: a period shown shaded under the days (its two ends marked) */
  shade?: [string, string] | null;
  mode?: "single" | "range"; value?: string | null; range?: [string, string] | null; onPick?: (d: string) => void;
  onRange?: (r: [string, string]) => void; marks?: Set<string>; min?: string; max?: string;
  /** days with an acquisition too cloudy to use (a hollow dot; the reason on hover) */
  soft?: Map<string, string>;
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
            const inRange = (mode === "range" && lo && hi && d > lo && d < hi) || (mode === "single" && !!shade && d >= shade[0] && d <= shade[1]);
            const edge = mode === "single" && !!shade && (d === shade[0] || d === shade[1]);
            return (
              <button key={d} type="button" role="gridcell" aria-selected={sel} disabled={off(d)} onClick={() => pick(d)} onMouseEnter={() => setHover(d)}
                className={["cal-day", inMonth ? "" : "out", sel ? "sel" : "", inRange ? "in" : "", edge ? "edge" : "", d === today ? "today" : "", marks?.has(d) ? "mark" : soft?.has(d) ? "mark mark--soft" : ""].filter(Boolean).join(" ")}
                aria-label={fmtDay(d)} title={!marks?.has(d) ? soft?.get(d) : undefined}>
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

/** A trigger with a calendar next to it, drawn above the page so no panel or map cuts or covers it (see Floating);
 *  a bottom sheet on phones. Closes on outside click and Esc. */
function Popover({ trigger, open, setOpen, children, align = "start", className }: {
  trigger: ReactNode; open: boolean; setOpen: (o: boolean) => void; children: ReactNode; align?: "start" | "end"; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className={`dp${className ? ` ${className}` : ""}`} ref={ref}>
      {trigger}
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} align={align} className="dp-pop" role="dialog" label="Choose a date">{children}</Floating>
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

/** A date range: the pill shows it; clicking opens the "Custom period" dialog — start and end each on their own month
 *  (month / year selects + arrows), quick presets, Cancel / Apply. A bottom sheet on phones. */
export function DateRangePicker({ value, onChange, presets = RANGE_PRESETS, className, max }: {
  value: [string, string]; onChange: (r: [string, string], label?: string) => void; presets?: RangePreset[]; align?: "start" | "end"; className?: string;
  /** the latest day that can be picked (today when not given; later for forecasts) */
  max?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = presets.find((p) => { const [a, b] = p.range(); return a === value[0] && b === value[1]; });
  return (
    <div className={`dp${className ? ` ${className}` : ""}`}>
      <button type="button" className="dp-trigger dp-trigger--pill" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <CalendarDays size={15} aria-hidden />
        {active && <b>{active.label}</b>}
        <span className="num" data-no-i18n>{fmtDay(value[0])} – {fmtDay(value[1])}</span>
      </button>
      {open && createPortal(<RangeDialog value={value} presets={presets} max={max} onClose={() => setOpen(false)}
        onApply={(r, label) => { onChange(r, label); setOpen(false); }} />, document.body)}
    </div>
  );
}

const sundayFirst = () => (currentLang() === "ar" ? 6 : 0); // Saturday first in Arabic, Sunday elsewhere

function RangeDialog({ value, presets, max, onClose, onApply }: {
  value: [string, string]; presets: RangePreset[]; max?: string; onClose: () => void; onApply: (r: [string, string], label?: string) => void;
}) {
  const today = max ?? todayYmd();
  const [start, setStart] = useState(value[0]);
  const [end, setEnd] = useState(value[1]);
  const [label, setLabel] = useState<string | undefined>(presets.find((p) => { const [a, b] = p.range(); return a === value[0] && b === value[1]; })?.label);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes only the dialog (not the field page behind it, which also listens for Escape)
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", esc, true);
    box.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", esc, true); document.body.style.overflow = prev; };
  }, [onClose]);
  const pickStart = (d: string) => { setStart(d); if (d > end) setEnd(d); setLabel(undefined); };
  const pickEnd = (d: string) => { setEnd(d); if (d < start) setStart(d); setLabel(undefined); };
  const days = Math.round((parse(end).getTime() - parse(start).getTime()) / 864e5) + 1;
  return (
    <div className="rp-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rp" role="dialog" aria-modal="true" aria-labelledby="rp-title" tabIndex={-1} ref={box}>
        <header className="rp-head">
          <h3 id="rp-title">Custom period</h3>
          <button type="button" className="rp-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </header>
        {presets.length > 0 && (
          <div className="rp-presets" role="group" aria-label="Quick periods">
            {presets.map((p) => (
              <button key={p.label} type="button" aria-pressed={label === p.label}
                onClick={() => { const [a, b] = p.range(); setStart(a); setEnd(b); setLabel(p.label); }}>{p.label}</button>
            ))}
          </div>
        )}
        <div className="rp-panes">
          <RangeMonth title="Start date" anchor={start} start={start} end={end} active="start" max={end < today ? end : today} onPick={pickStart} />
          <RangeMonth title="End date" anchor={end} start={start} end={end} active="end" min={start} max={today} onPick={pickEnd} />
        </div>
        <footer className="rp-foot">
          <span className="rp-sum num" data-no-i18n>{fmtDay(start)} – {fmtDay(end)} · {days} {days === 1 ? "day" : "days"}</span>
          <button type="button" className="rp-btn" onClick={onClose}><X size={14} aria-hidden /> Cancel</button>
          <button type="button" className="rp-btn rp-btn--primary" onClick={() => onApply([start, end], label)}><Check size={14} aria-hidden /> Apply</button>
        </footer>
      </div>
    </div>
  );
}

/** One month of the range dialog: month + year selects, arrows, the days; the chosen range is a soft band with the
 *  start / end as solid circles. Follows its anchor (start or end) when a preset moves it to another month. */
function RangeMonth({ title, anchor, start, end, active, min, max, onPick }: {
  title: string; anchor: string; start: string; end: string; active: "start" | "end"; min?: string; max?: string; onPick: (d: string) => void;
}) {
  const a = parse(anchor);
  const [ym, setYm] = useState<[number, number]>([a.getFullYear(), a.getMonth()]);
  useEffect(() => { const d = parse(anchor); setYm([d.getFullYear(), d.getMonth()]); }, [anchor]);
  const [y, m] = ym;
  const go = (k: number) => { const d = new Date(y, m + k, 1); setYm([d.getFullYear(), d.getMonth()]); };
  const first = sundayFirst();
  const lead = (new Date(y, m, 1).getDay() - first + 7) % 7;
  const n = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => ymd(new Date(y, m, i + 1)))];
  while (cells.length % 7) cells.push(null);
  const wd = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + ((first + i) % 7)).toLocaleDateString(locale(), { weekday: "short" }));
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 12 }, (_, i) => thisYear - 10 + i).filter((v) => v <= thisYear + 1);
  if (!years.includes(y)) years.unshift(y);
  const nextMonth = ymd(new Date(y, m + 1, 1));
  const lastOfPrev = ymd(new Date(y, m, 0));
  return (
    <section className={`rp-pane rp-pane--${active}`} aria-label={title}>
      <h4>{title}</h4>
      <div className="rp-nav">
        <label className="rp-sel"><span className="sr-only">Month</span>
          <select value={m} onChange={(e) => setYm([y, Number(e.target.value)])}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i}>{monthName(y, i)}</option>)}
          </select><ChevronsUpDown size={12} aria-hidden />
        </label>
        <label className="rp-sel"><span className="sr-only">Year</span>
          <select value={y} onChange={(e) => setYm([Number(e.target.value), m])}>
            {years.map((v) => <option key={v} value={v}>{v}</option>)}
          </select><ChevronsUpDown size={12} aria-hidden />
        </label>
        <span className="rp-arrows">
          <button type="button" aria-label="Previous month" disabled={min != null && lastOfPrev < min} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Next month" disabled={max != null && nextMonth > max} onClick={() => go(1)}><ChevronRight size={16} /></button>
        </span>
      </div>
      <div className="rp-grid" role="grid">
        {wd.map((w, i) => <span key={i} className="rp-wd" aria-hidden>{w}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} className="rp-cell is-empty" />;
          const col = i % 7;
          const inRange = d >= start && d <= end;
          const edgeL = inRange && (d === start || col === 0 || d.endsWith("-01"));
          const edgeR = inRange && (d === end || col === 6 || d === ymd(new Date(y, m + 1, 0)));
          const off = (min != null && d < min) || (max != null && d > max);
          const sel = d === start || d === end;
          return (
            <span key={i} className={`rp-cell${inRange ? " in" : ""}${edgeL ? " l" : ""}${edgeR ? " r" : ""}`}>
              <button type="button" className={`rp-day${sel ? " sel" : ""}${d === todayYmd() ? " today" : ""}`} disabled={off}
                aria-pressed={sel} aria-label={fmtDay(d)} onClick={() => onPick(d)}>{parse(d).getDate()}</button>
            </span>
          );
        })}
      </div>
    </section>
  );
}

/** Sentinel-2 revisits a place about every 5 days (two satellites): the next expected pass after the newest image. */
function nextPass(latest: string | null): string | null {
  if (!latest) return null;
  const today = todayYmd();
  let d = parse(latest);
  while (ymd(d) <= today) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 5);
  return ymd(d);
}

/**
 * The date of satellite data on screen. "Latest" follows the newest acquisition by itself (and moves on when a new one
 * arrives); any other day of the calendar is historical: the nearest acquisition on or before it is shown, and a
 * button brings the newest back. Days with a clear acquisition carry a dot, cloudy ones a hollow dot; the footer says
 * today, the newest image and when the next pass is expected.
 */
export type DataPeriod = { value: [string, string]; presets: RangePreset[]; onChange: (r: [string, string], label?: string) => void };

export function DataDatePicker({ dates, cloudy, value, latest, live, onPick, onLatest, onPrev, onNext, canPrev, canNext, period, trigger, align = "end" }: {
  dates: string[]; cloudy?: { date: string; clear: number }[]; value: string | null; latest: string | null; live: boolean; onPick: (d: string) => void; onLatest: () => void;
  onPrev?: () => void; onNext?: () => void; canPrev?: boolean; canNext?: boolean;
  /** Start / End of the period the charts cover, above the month (shaded on it) */
  period?: DataPeriod;
  /** a button of its own instead of the date pill (gets open / toggle) */
  trigger?: (open: boolean, toggle: () => void) => ReactNode;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  // while Start or End is chosen, a day on the calendar sets it; otherwise a day puts its image on the map
  const [edge, setEdge] = useState<"start" | "end" | null>(null);
  useEffect(() => { if (!open) setEdge(null); }, [open]);
  const pickEdge = (d: string) => {
    if (!period) return;
    const [a, b] = period.value;
    if (edge === "start") { period.onChange(d > b ? [d, d] : [d, b]); setEdge("end"); }
    else { period.onChange(d < a ? [d, d] : [a, d]); setEdge(null); }
  };
  const marks = useMemo(() => new Set(dates), [dates]);
  const ar = currentLang() === "ar";
  const soft = useMemo(() => new Map((cloudy ?? []).map((c) => [c.date, ar ? `غائمة · ${Math.round(c.clear * 100)}% من الحقل صافٍ` : `Cloudy · ${Math.round(c.clear * 100)}% of the field clear`])), [cloudy, ar]);
  // the next pass counts from the newest pass of any kind, a cloudy one too
  const lastPass = [latest, ...(cloudy ?? []).map((c) => c.date)].filter(Boolean).sort().pop() ?? null;
  const next = nextPass(lastPass);
  // always the date of the image on the map: "latest" is said by the live dot and a small word, never by showing today
  const shown = value ?? (live ? latest : null);
  return (
    <div className="ddp">
      <Popover open={open} setOpen={setOpen} align={align}
        trigger={trigger ? trigger(open, () => setOpen(!open)) :
          <div className="dd-pill">
            <button type="button" aria-label="Previous date" disabled={!canPrev} onClick={onPrev}><ChevronLeft size={16} /></button>
            <button type="button" className="dd-date" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
              title={live && shown ? `${ar ? "آخر صورة صافية" : "Latest clear image"}: ${fmtDay(shown)}` : undefined}>
              {live && <i className="dd-live" aria-hidden />}{live && <small className="dd-tag">{ar ? "آخر صورة" : "Latest image"}</small>}<span className="num" data-no-i18n>{shown ? fmtDay(shown) : "—"}</span>
            </button>
            <button type="button" aria-label="Next date" disabled={!canNext} onClick={onNext}><ChevronRight size={16} /></button>
          </div>
        }>
        <div className="dd-modes" role="radiogroup" aria-label="Data">
          <button type="button" role="radio" aria-checked={live} onClick={() => { onLatest(); setOpen(false); }}><Radio size={13} aria-hidden /> Latest</button>
          <button type="button" role="radio" aria-checked={!live} onClick={() => undefined}>Historical</button>
        </div>
        {period && (
          <div className="dd-period">
            <div className="dd-se" data-no-i18n>
              <button type="button" className={edge === "start" ? "is-on" : undefined} aria-pressed={edge === "start"} onClick={() => setEdge(edge === "start" ? null : "start")}>
                <small>{ar ? "تاريخ البداية" : "Start date"}</small><b className="num">{fmtDay(period.value[0])}</b>
              </button>
              <span aria-hidden>{ar ? "←" : "→"}</span>
              <button type="button" className={edge === "end" ? "is-on" : undefined} aria-pressed={edge === "end"} onClick={() => setEdge(edge === "end" ? null : "end")}>
                <small>{ar ? "تاريخ النهاية" : "End date"}</small><b className="num">{fmtDay(period.value[1])}</b>
              </button>
            </div>
            <div className="dd-presets">
              {period.presets.map((p) => {
                const [a, b] = p.range();
                const on = a === period.value[0] && b === period.value[1];
                return <button key={p.label} type="button" aria-pressed={on} className={on ? "is-on" : undefined} onClick={() => { period.onChange([a, b], p.label); setEdge(null); }}>{p.label}</button>;
              })}
            </div>
          </div>
        )}
        <Calendar key={edge ?? "img"} value={edge ? period?.value[edge === "start" ? 0 : 1] : value} marks={marks} soft={soft} shade={period?.value}
          onPick={(d) => { if (edge) { pickEdge(d); return; } onPick(d); setOpen(false); }} />
        <div className="dp-foot dd-foot">
          <span className="dp-legend"><i aria-hidden /> Clear image <i className="dp-legend-soft" aria-hidden /> Cloudy</span>
          {period && <span className="dd-hint">{edge ? (ar ? `اختر ${edge === "start" ? "تاريخ البداية" : "تاريخ النهاية"} على التقويم` : `Pick the ${edge} date on the calendar`) : (ar ? "يوم عليه نقطة = صورته على الخريطة · البداية والنهاية = فترة الرسوم" : "A dotted day puts its image on the map · Start / End = the charts' period")}</span>}
          <span className="dd-facts" data-no-i18n>
            <span>{ar ? "اليوم" : "Today"} <b className="num">{fmtDay(todayYmd())}</b></span>
            {latest && <span>{ar ? "آخر صورة" : "Latest image"} <b className="num">{fmtDay(latest)}</b></span>}
            {next && <span>{ar ? "المرور القادم المتوقع" : "Next pass expected"} <b className="num">~{fmtDay(next)}</b></span>}
          </span>
        </div>
      </Popover>
      {!live && latest && (
        <button type="button" className="dd-back" onClick={onLatest} title={fmtDay(latest)}><Radio size={13} aria-hidden /> Back to latest</button>
      )}
    </div>
  );
}
