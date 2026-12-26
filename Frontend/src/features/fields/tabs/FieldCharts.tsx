import type React from "react";
import { Box, ChartLine, Columns3, CloudRain, Disc3, Grid2x2, Thermometer } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceArea } from "recharts";
import { axisFixed, cursorLine, useChartReveal } from "@/design-system/charts";
import { date, num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import type { Observation } from "@/lib/api";
import { classColors, classOf, INDEX_INFO, indexClasses, indexColor, indexPosition, indexRampCss, indexStops, type FieldIndex } from "../indices";
import { useWorkspace } from "../workspace";
import { compareColor, IndexChartOptions, PeriodStrip, useIxOpts } from "./IndexChartOptions";
import type { CropStages } from "../cropStages";
import { cssRamp, DayHeatmap, DaySkyline, dayStart, IndexHeatmap, IndexSkyline, iso, rampCss, rampOf, trimLead, type IxDay } from "./IndexViews";

/* Field analytics cards (Status tab): one card per subject — a header with the title and a one-line explanation, a
   row of headline figures, the chart, and a centred legend. One y axis per chart, quiet grid, text in text colours. */

const DAY = 864e5;

/** Time axis ticks readable at any period: half-months for short periods, months, then every 2–3 months. */
function timeTicks(start: string, end: string): { ticks: number[]; fmt: (t: number) => string } {
  const days = (Date.parse(end) - Date.parse(start)) / DAY;
  if (days <= 120) {
    const out: number[] = [];
    const d = new Date(`${start}T00:00:00`);
    d.setDate(d.getDate() <= 1 ? 1 : d.getDate() <= 15 ? 15 : 32);
    if (d.getDate() !== 1 && d.getDate() !== 15) d.setDate(1);
    while (d.getTime() <= Date.parse(`${end}T00:00:00`)) {
      out.push(d.getTime());
      if (d.getDate() === 1) d.setDate(15); else { d.setMonth(d.getMonth() + 1); d.setDate(1); }
    }
    return { ticks: out, fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }) };
  }
  const months: number[] = [];
  const d = new Date(`${start}T00:00:00`);
  d.setDate(1);
  if (d.getTime() < Date.parse(`${start}T00:00:00`)) d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= Date.parse(`${end}T00:00:00`)) { months.push(d.getTime()); d.setMonth(d.getMonth() + 1); }
  // ticks are shown as given (nothing measured): fewer on a phone so the labels never touch
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)").matches;
  const every = (days > 600 ? 3 : days > 300 ? 2 : 1) * (narrow && days > 120 ? 2 : 1);
  return { ticks: months.filter((_, i) => i % every === 0), fmt: (t) => {
    const x = new Date(t);
    return x.getMonth() === 0 || t === months[0] ? x.toLocaleDateString(undefined, { month: "short", year: "numeric" }) : x.toLocaleDateString(undefined, { month: "short" });
  } };
}

/** Round axis bounds with evenly spaced ticks (0.1 / 0.2 / 0.25 / 0.5 … steps). */
function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((x) => x >= raw) ?? 10 * mag;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/* ------------------------------------------------------------------ shared pieces */

function ChartCard({ icon, title, subtitle, about, actions, kpis, children, legend, reveal }: {
  icon: ReactNode; title: string; subtitle: ReactNode; about?: string; actions?: ReactNode; kpis?: Kpi[]; children: ReactNode; legend?: ReactNode;
  /** a new value draws the chart in again (period, view) */
  reveal?: string;
}) {
  const body = useChartReveal<HTMLDivElement>(reveal);
  return (
    <section className="fc-card">
      <header className="fc-head">
        <span className="fc-ico" aria-hidden>{icon}</span>
        <div className="fc-titles"><h4>{title}</h4><p title={about}>{subtitle}</p></div>
        {actions && <div className="fc-actions">{actions}</div>}
      </header>
      {kpis && kpis.length > 0 && (
        <dl className="fc-kpis">
          {kpis.map((k) => (
            <div key={k.label} className="fc-kpi">
              <dt>{k.label}</dt>
              <dd><span className="num">{k.value}</span>{k.unit && <small>{k.unit}</small>}{k.delta}</dd>
              {k.hint && <span className="fc-kpi-hint">{k.hint}</span>}
            </div>
          ))}
        </dl>
      )}
      <div className="fc-body" ref={body}>{children}</div>
      {legend && <div className="fc-legend">{legend}</div>}
    </section>
  );
}

export type Kpi = { label: string; value: ReactNode; unit?: string; hint?: ReactNode; delta?: ReactNode; word?: string; /** the number itself: its class colour and place on the scale */ v?: number | null };

function Key({ color, label, kind = "ring" }: { color: string; label: string; kind?: "ring" | "band" | "dash" | "bar" }) {
  return <span className="fc-key"><i className={`fc-key-${kind}`} style={{ color, background: kind === "band" || kind === "bar" ? color : undefined }} />{label}</span>;
}

function Tip({ title, rows, hint }: { title: ReactNode; rows: { color: string; label: string; value: ReactNode }[]; hint?: string }) {
  return (
    <div className="viz-tip">
      <div className="viz-tip-title">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="viz-tip-row"><i style={{ background: r.color }} /><span className="viz-tip-name">{r.label}</span><b className="num">{r.value}</b></div>
      ))}
      {hint && <div className="viz-tip-hint">{hint}</div>}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className="fc-empty">{children}</div>;
const MARGIN = { left: 0, right: 10, top: 8, bottom: 0 };
const Y_W = 40;

/* ------------------------------------------------------------------ vegetation index over time */

export type IxView = "table" | "line" | "heat" | "sky" | "ring";
const IX_VIEWS: { key: IxView; label: string; icon: ReactNode }[] = [
  { key: "line", label: "Line", icon: <ChartLine size={15} /> },
  { key: "heat", label: "Heatmap", icon: <Grid2x2 size={15} /> },
  { key: "sky", label: "3D skyline", icon: <Box size={15} /> },
  { key: "ring", label: "3D pivot circle", icon: <Disc3 size={15} /> },
];

export type IxRow = { t: number; date: string; mean: number | null; band: [number, number]; o: Observation };

/** The chosen view of a card, remembered per card in this browser. */
export function useCardView(key: string, def: IxView): [IxView, (v: IxView) => void] {
  const [v, setV] = useState<IxView>(() => { try { return (localStorage.getItem(`ags.view.${key}`) as IxView) || def; } catch { return def; } });
  return [v, (x) => { setV(x); try { localStorage.setItem(`ags.view.${key}`, x); } catch { /* private mode */ } }];
}
/** The day-columns table, offered first by cards whose numbers are the point (water balance). */
export const TABLE_VIEW = { key: "table" as IxView, label: "Day columns", icon: <Columns3 size={15} /> };
export function ViewSwitch({ view, onChange, withTable = false, only }: { view: IxView; onChange: (v: IxView) => void; withTable?: boolean; only?: IxView[] }) {
  const all = withTable ? [TABLE_VIEW, ...IX_VIEWS] : IX_VIEWS;
  return (
    <div className="ixv-switch" role="tablist" aria-label="Chart view">
      {(only ? all.filter((v) => only.includes(v.key)) : all).map((v) => (
        <button key={v.key} type="button" role="tab" aria-selected={view === v.key} aria-label={v.label} title={v.label} onClick={() => onChange(v.key)}>{v.icon}</button>
      ))}
    </div>
  );
}
/** A daily weather series as calendar days (weather has no gaps to estimate). */
function wxDays(rows: { date: string; v: number | null }[]): IxDay[] {
  return trimLead(rows.map((r) => { const t = dayStart(Date.parse(`${r.date}T00:00:00`)); return { t, iso: iso(t), v: r.v, est: false, row: null }; }));
}

export type WxNormals = { years: number[]; days: { date: string; rain_mean: number; rain_lo: number; rain_hi: number; gdd_mean: number; gdd_lo: number; gdd_hi: number }[] };

/** Per day ↔ season total, shown in the line view of a weather card when normals exist. */
function TotalSwitch({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <div className="ixc-range" role="group" aria-label="Amounts">
      <button type="button" aria-pressed={!on} onClick={() => set(false)}>Per period</button>
      <button type="button" aria-pressed={on} onClick={() => set(true)}>Season total</button>
    </div>
  );
}

/** This season accumulated, against the average of the same days in earlier years and their range (lowest–highest year). */
/** Where the crop is: each stage of its published table, reached on a date or still some degree-days away. */
function CropStageList({ stages, cur, fromSowing }: { stages: CropStages; cur: { date: string; v: number }[]; fromSowing: boolean }) {
  const ar = currentLang() === "ar";
  if (!fromSowing) return <p className="ixc-note ixc-stage-note" data-no-i18n>{ar ? "اختر الفترة «هذا الموسم» (من تاريخ الزراعة) لرؤية مراحل المحصول" : "Choose This season (from sowing) to see the crop's stages"}</p>;
  const now = cur[cur.length - 1]?.v ?? 0;
  return (
    <div className="ixc-stages" data-no-i18n>
      <ol>
        {stages.stages.map((s) => {
          const hit = cur.find((c) => c.v >= s.gdd);
          return (
            <li key={s.key} className={hit ? "is-done" : ""}>
              <i aria-hidden />
              <b>{ar ? s.ar : s.en}</b>
              <span className="num">{num(s.gdd, 0)} °C·d</span>
              <span>{hit ? (ar ? `تحقق ${date(hit.date)}` : `reached ${date(hit.date)}`) : (ar ? `باقي ${num(s.gdd - now, 0)} °C·d` : `${num(s.gdd - now, 0)} °C·d to go`)}</span>
            </li>
          );
        })}
      </ol>
      <p className="ixc-note">{ar ? `القاعدة ${num(stages.base, stages.base % 1 ? 1 : 0)} °C · من تاريخ الزراعة · متوسط لصنف نموذجي، يتغير بالصنف والإجهاد · المصدر: ` : `Base ${num(stages.base, stages.base % 1 ? 1 : 0)} °C · from sowing · a typical variety; shifts with variety and stress · Source: `}
        <a href={stages.source.url} target="_blank" rel="noopener noreferrer">{stages.source.label}</a></p>
    </div>
  );
}

function CumulativeVsNormal({ cur, norm, years, unit, color, label, digits = 0, marks }: {
  cur: { date: string; v: number }[]; norm: { date: string; mean: number; lo: number; hi: number }[]; years: number[];
  unit: string; color: string; label: string; digits?: number; marks?: { y: number; label: string }[];
}) {
  const data = useMemo(() => {
    const m = new Map<string, Record<string, unknown>>();
    for (const n of norm) m.set(n.date, { date: n.date, t: Date.parse(`${n.date}T00:00:00`), mean: n.mean, range: [n.lo, n.hi] });
    for (const c of cur) { const e = m.get(c.date) ?? { date: c.date, t: Date.parse(`${c.date}T00:00:00`) }; e.cur = c.v; m.set(c.date, e); }
    return [...m.values()].sort((a, b) => (a.t as number) - (b.t as number));
  }, [cur, norm]);
  const last = cur[cur.length - 1], n = norm.find((x) => x.date === last?.date) ?? norm[norm.length - 1];
  const diff = last && n ? last.v - n.mean : null, pct = diff != null && n && n.mean > 0 ? (diff / n.mean) * 100 : null;
  const yr = years.length ? `${years[0]}–${years[years.length - 1]}` : "";
  const t = useMemo(() => (data.length ? timeTicks(data[0].date as string, data[data.length - 1].date as string) : { ticks: [], fmt: (x: number) => String(x) }), [data]);
  return (
    <>
      {last && n && diff != null && (() => {
        const ar = currentLang() === "ar", close = Math.abs(pct ?? 0) < 10, N = years.length;
        const amount = <b className="num">{num(last.v, digits)} {unit}</b>;
        const gap = <span className={`num ${close ? "" : diff > 0 ? "is-up" : "is-down"}`}>{num(Math.abs(diff), digits)} {unit}</span>;
        const avg = <span className="num">{num(n.mean, digits)}</span>, range = <span className="num">{num(n.lo, digits)}–{num(n.hi, digits)}</span>;
        return (
          <p className="ixc-verdict" data-no-i18n>{ar
            ? <>{amount} {label === "rain" ? "مطر حتى الآن" : "درجات نمو حتى الآن"} · {close ? <>قريب من متوسط {N} سنوات</> : <>{gap} {diff > 0 ? "فوق" : "تحت"} متوسط {N} سنوات</>} ({avg}؛ أدنى–أعلى سنة {range})</>
            : <>{amount} {label === "rain" ? "of rain so far" : "of warmth so far"} · {close ? <>close to the {N}-year average</> : <>{gap} {diff > 0 ? "above" : "below"} the {N}-year average</>} ({avg}; lowest–highest year {range})</>}</p>
        );
      })()}
      <div className="fc-plot">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={MARGIN}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} ticks={t.ticks} tickFormatter={t.fmt} {...axisFixed} tickMargin={10} />
            <YAxis {...axisFixed} width={Y_W} domain={[0, "auto"]} />
            <Tooltip cursor={cursorLine} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as { date: string; cur?: number; mean?: number; range?: [number, number] } | undefined;
              if (!active || !r) return null;
              return <Tip title={date(r.date)} rows={[
                ...(r.cur != null ? [{ color, label: "This season", value: `${num(r.cur, digits)} ${unit}` }] : []),
                ...(r.mean != null ? [{ color: "var(--text-2)", label: `Average ${yr}`, value: `${num(r.mean, digits)} ${unit}` }] : []),
                ...(r.range ? [{ color: "color-mix(in srgb, var(--text-3) 35%, transparent)", label: "Lowest–highest year", value: `${num(r.range[0], digits)}–${num(r.range[1], digits)}` }] : []),
              ]} />;
            }} />
            <Area type="monotone" dataKey="range" stroke="none" fill="var(--text-3)" fillOpacity={0.12} isAnimationActive={false} activeDot={false} />
            {/* stage thresholds: faint lines only — their names and dates are in the list under the chart */}
            {marks?.map((m) => <ReferenceLine key={m.label} y={m.y} stroke="var(--text-3)" strokeOpacity={0.5} strokeDasharray="2 4" ifOverflow="extendDomain" />)}
            <Line type="monotone" dataKey="mean" stroke="var(--text-2)" strokeWidth={1.6} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="cur" stroke={color} strokeWidth={2.4} dot={false} connectNulls isAnimationActive={false} activeDot={{ r: 4.5, stroke: "var(--surface)", strokeWidth: 2 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

/** The shape of the chart while its first data loads: quiet, no message that the data is missing. */
function ChartSkeleton() {
  return (
    <div className="ixc-skel" aria-busy="true" aria-label="Loading">
      <div className="ixc-skel-kpis">{[0, 1, 2, 3].map((i) => <span key={i}><i /><b /></span>)}</div>
      <svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden><path d="M0 110 C80 100 120 60 180 64 S300 120 360 112 S480 50 600 58" /></svg>
    </div>
  );
}

const QUICK = [3, 6, 12, 24] as const;
/** Earlier seasons: neutral greys, newest darkest, dashed, so this season stays the line you read. */
const PAST_COLORS = ["#6B7570", "#9AA19D", "#C2C7C4"];
/** Coefficient of variation in words: under 10 % even, 10–20 % moderate, over 20 % uneven (common reading in precision agriculture). */
const cvWord = (cv: number) => (cv < 10 ? "even" : cv <= 20 ? "moderate" : "uneven");
const quickLabel = (m: number) => (m < 12 ? `${m}M` : `${m / 12}Y`);

type LinePoint = { t: number; date: string; mean?: number | null; band?: [number, number]; o?: Observation } & Record<string, unknown>;

export function IndexTrendCard({ ix, rows, cur, period, onPick, actions, empty, onRange, seriesOf, seasons, areaHa, loading = false, filling = null, onFill }: {
  ix: FieldIndex; rows: IxRow[]; cur: Observation | null; period: { start: string; end: string }; onPick: (o: Observation) => void;
  actions?: ReactNode; empty: ReactNode; onRange?: (months: number) => void; seriesOf?: (k: FieldIndex) => IxRow[];
  seasons?: { year: number; rows: { t: number; date: string; mean: number }[] }[]; areaHa?: number | null; loading?: boolean;
  /** older images being read for this period (a line), or a stretch still without images (with a button to read it) */
  filling?: string | { label: string; run: () => void } | null;
  /** compared indices missing dates the main index has: read them from the same images, so every line covers the
   *  same dates */
  onFill?: (ks: FieldIndex[]) => void;
}) {
  const info = INDEX_INFO[ix];
  const [lo, hi] = [Number(info.range[0]), Number(info.range[1])];
  const t0 = Date.parse(`${period.start}T00:00:00`), t1 = Date.parse(`${period.end}T00:00:00`);
  const [opts, setOpts] = useIxOpts();
  const [win, setWin] = useState<[number, number]>([0, 1]);
  useEffect(() => setWin([0, 1]), [period.start, period.end]);
  const [view, setView] = useState<IxView>(() => { try { return (localStorage.getItem("ags.ixView") as IxView) || "line"; } catch { return "line"; } });
  const plotRef = useChartReveal<HTMLDivElement>(`${ix}|${period.start}|${period.end}|${view}|${rows.length > 0}`);
  const choose = (v: IxView) => { setView(v); try { localStorage.setItem("ags.ixView", v); } catch { /* private mode */ } };
  // compared indices: picked in the ⋯ menu, drawn only in the line view and only when they have dates in the period
  const others = useMemo(() => (opts.compare && view === "line" && seriesOf ? opts.with.filter((k) => k !== ix).map((k) => ({ k, rows: seriesOf(k) })).filter((x) => x.rows.length >= 2) : []),
    [opts.compare, opts.with, view, seriesOf, ix]);
  // every image read for the main index is read for the compared ones too: the same dates on every line
  const missing = useMemo(() => {
    if (!opts.compare || view !== "line" || !seriesOf || !rows.length) return [] as FieldIndex[];
    const want = new Set(rows.map((r) => r.date));
    return opts.with.filter((k) => k !== ix && seriesOf(k).filter((r) => want.has(r.date)).length < want.size * 0.9);
  }, [opts.compare, opts.with, view, seriesOf, rows, ix]);
  // again after each run while dates are still missing (a run reads at most 80 images)
  useEffect(() => { if (missing.length) onFill?.(missing); }, [missing.join(","), rows.length, seriesOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const colorOfCmp = (k: FieldIndex) => compareColor(Math.max(0, opts.with.filter((x) => x !== ix).indexOf(k)));
  const past = opts.seasons && view === "line" ? (seasons ?? []) : [];
  const lineData = useMemo<LinePoint[]>(() => {
    if (!others.length && !past.length) return rows as LinePoint[];
    const m = new Map<number, LinePoint>(rows.map((r) => [r.t, { ...r } as LinePoint]));
    for (const p of past) for (const r of p.rows) {
      const e: LinePoint = m.get(r.t) ?? { t: r.t, date: r.date };
      e[`y_${p.year}`] = r.mean; e[`yd_${p.year}`] = r.date;
      m.set(r.t, e);
    }
    for (const { k, rows: rr } of others) for (const r of rr) {
      const e = m.get(r.t) ?? { t: r.t, date: r.date };
      e[`c_${k}`] = r.mean;
      m.set(r.t, e);
    }
    return [...m.values()].sort((a, b) => a.t - b.t);
  }, [rows, others, past]);
  // field uniformity: coefficient of variation (std ÷ mean) of each clear date, in %
  const cvRows = useMemo(() => rows.filter((r) => r.o.std != null && r.mean != null && Math.abs(r.mean) > 0.05)
    .map((r) => ({ t: r.t, date: r.date, cv: (Math.abs(r.o.std as number) / Math.abs(r.mean as number)) * 100 })), [rows]);
  // share of the field in each legend class, counted from the pixels when each image was analysed
  const classes = indexClasses(ix);
  const shareRows = useMemo(() => (classes ? rows.filter((r) => Array.isArray(r.o.class_shares) && r.o.class_shares.length === classes.length)
    .map((r) => ({ t: r.t, date: r.date, ...Object.fromEntries((r.o.class_shares as number[]).map((v, i) => [`s${i}`, v * 100])) })) : []), [rows, classes]);
  const cvTop = Math.max(30, Math.ceil(Math.max(0, ...cvRows.map((r) => r.cv)) / 10) * 10);
  // the period strip's window: the line chart shows that part of the period
  const zoomed = opts.strip && view === "line";
  const [zt0, zt1] = zoomed ? [t0 + win[0] * (t1 - t0), t0 + win[1] * (t1 - t0)] : [t0, t1];
  const { ticks, fmt } = useMemo(() => timeTicks(isoDay(zt0), isoDay(zt1)), [zt0, zt1]);
  const yTicks = useMemo(() => {
    const v = [...rows.flatMap((r) => [...(opts.band ? r.band : []), r.mean]), ...others.flatMap((x) => x.rows.map((r) => r.mean)), ...past.flatMap((p) => p.rows.map((r) => r.mean))]
      .filter((x): x is number => x != null && Number.isFinite(x));
    if (!v.length) return niceTicks(lo, hi);
    const a = Math.min(...v), b = Math.max(...v), pad = Math.max((b - a) * 0.08, 0.02);
    return niceTicks(a - pad, b + pad, 5);
  }, [rows, lo, hi, others, opts.band, past]);
  const yDomain: [number, number] = [yTicks[0], yTicks[yTicks.length - 1]];
  const digits = yTicks.length > 1 && Math.abs(yTicks[1] - yTicks[0]) < 0.1 ? 2 : 1;
  const curRow = cur ? rows.find((r) => r.o.scene_id === cur.scene_id || r.date === cur.date) ?? null : null;
  const prev = curRow ? [...rows].reverse().find((r) => r.t < curRow.t && r.mean != null) ?? null : null;
  const change = curRow?.mean != null && prev?.mean != null ? curRow.mean - prev.mean : null;
  const withMean = rows.filter((r) => r.mean != null);
  const peak = withMean.reduce<IxRow | null>((a, r) => (!a || (r.mean ?? -9) > (a.mean ?? -9) ? r : a), null);
  const avg = withMean.length ? withMean.reduce((s, r) => s + (r.mean ?? 0), 0) / withMean.length : null;
  const gid = `fc-ix-${ix}`;
  const low = withMean.reduce<IxRow | null>((a, r) => (!a || (r.mean ?? 9) < (a.mean ?? 9) ? r : a), null);
  const [cLo, cHi] = [low?.mean ?? lo, peak?.mean ?? hi];
  // the views take the map's colours: Classes (5 · 10 · 15 of the index's own scale), or the period's contrast ramp
  const { contrast, detail } = useWorkspace();
  const classCols = useMemo(() => classColors(ix, detail), [ix, detail]);
  const classColor = useMemo(() => (contrast ? undefined : (v: number) => classCols[Math.min(classCols.length - 1, Math.floor(indexPosition(ix, v) * classCols.length))]), [contrast, classCols, ix]);
  const viewProps = { ix, rows, t0, t1, lo: cLo, hi: cHi, cur: curRow, onPick: (o: Observation) => onPick(o), est: opts.est, color: classColor };
  // the line takes the colour standard's class colours at each height (the same as the map and its legend)
  const stops = indexStops(ix, lo, hi, false).map(([v, col]) => ({ col, off: Math.max(0, Math.min(1, (v - yDomain[0]) / (yDomain[1] - yDomain[0]))) }));

  const tone = indexColor(ix, lo + (hi - lo) * 0.85); // the index's own colour, as on its legend swatch
  const today = isoDay(Date.now());
  const spanDays = (t1 - t0) / DAY;
  const quick = period.end >= today ? QUICK.find((m) => Math.abs(spanDays - m * 30.44) <= 4) : undefined;
  const latestLabel = curRow && curRow !== withMean[withMean.length - 1] ? `On ${shortDate(curRow.date)}` : "Latest";
  // one plain word under each figure: the class of that value, as named on the map legend ("Good", "Sparse"…)
  const word = (v: number | null | undefined) => { const c = classOf(ix, v); return c ? (currentLang() === "ar" ? c.ar : c.en).split(" · ")[0] : undefined; };
  const kpis: Kpi[] = [
    { label: "Period average", value: avg != null ? num(avg) : "—", word: word(avg), v: avg, hint: `${rows.length} clear dates` },
    { label: "Peak", value: peak?.mean != null ? num(peak.mean) : "—", word: word(peak?.mean), v: peak?.mean, hint: peak ? shortDate(peak.date) : undefined },
    { label: "Lowest", value: low?.mean != null ? num(low.mean) : "—", word: word(low?.mean), v: low?.mean, hint: low ? shortDate(low.date) : undefined },
    { label: latestLabel, value: cur?.mean != null ? num(cur.mean) : "—", word: word(cur?.mean), v: cur?.mean,
      hint: curRow ? <>{shortDate(curRow.date)}{change != null && <> · <span className={`num ${Math.abs(change) < 0.005 ? "" : change < 0 ? "is-down" : "is-up"}`}>{Math.abs(change) < 0.005 ? "±" : change > 0 ? "+" : "−"}{num(Math.abs(change))}</span></>}</> : undefined },
  ];
  // each figure in a card edged in its class colour, with a small scale showing where it sits (design B)
  const ramp = indexRampCss(ix, false);
  const Fig = ({ k }: { k: Kpi }) => {
    const c = k.v != null ? classOf(ix, k.v)?.color : undefined;
    return (
      <div className="ixc-kpi ixc-kpi--card" style={c ? ({ "--c": c } as React.CSSProperties) : undefined}><dt>{k.label}</dt><dd className="num">{k.value}</dd>
        {k.v != null && <span className="ixc-scale" style={{ background: ramp }} aria-hidden><i style={{ left: `${indexPosition(ix, k.v) * 100}%` }} /></span>}
        <span className="ixc-kpi-foot">{k.word && <em className="ixc-word" data-no-i18n>{k.word}</em>}{k.word && k.hint ? " · " : ""}{k.hint}</span></div>
    );
  };
  const is3d = view === "sky" || view === "ring";
  const has = rows.length >= 2;

  return (
    <section className={`fc-card ixc is-${view}`}>
      <header className="ixc-bar">
        <span className="ixc-name" title={`Average of the field on each clear Sentinel-2 date · ${info.desc}`}>
          <i style={{ background: tone }} /><b>{info.label}</b>{!(loading && !has) && <span className="num">{rows.length} clear dates</span>}
        </span>
        <span className="ixc-sp" />
        {has && (
          <div className="ixv-switch" role="tablist" aria-label="Chart view">
            {IX_VIEWS.map((v) => (
              <button key={v.key} type="button" role="tab" aria-selected={view === v.key} aria-label={v.label} title={v.label} onClick={() => choose(v.key)}>{v.icon}</button>
            ))}
          </div>
        )}
        {onRange && (
          <div className="ixc-range" role="group" aria-label="Period">
            {QUICK.map((m) => <button key={m} type="button" aria-pressed={quick === m} onClick={() => onRange(m)}>{quickLabel(m)}</button>)}
          </div>
        )}
        {has && <IndexChartOptions ix={ix} opts={opts} set={setOpts} view={view} has={() => true} />}
        <div className="ixc-actions">{actions}</div>
      </header>
      {filling && has && (typeof filling === "string"
        ? <p className="ixc-fill" role="status"><span className="ixc-fill-dot" aria-hidden />{filling}</p>
        : <p className="ixc-fill">{filling.label}<button type="button" className="ixc-fill-btn" onClick={filling.run}>Read them</button></p>)}
      {/* the figures lead: read first, then the chart that explains them (3D keeps them in the scene's corners) */}
      {has && !is3d && <dl className="ixc-kpis">{kpis.map((k) => <Fig key={k.label} k={k} />)}</dl>}
      {has && (
        <div className="ixc-legend">{view !== "line" ? <>
          <span className="fc-key ixv-contrast"><i className="ixc-dash" style={{ background: tone }} /><b>{info.label}</b>{contrast
            ? <><span>contrast</span><b className="num">{num(cLo)}</b><i style={{ background: rampCss }} /><b className="num">{num(cHi)}</b></>
            : <><b className="num">{info.range[0]}</b><i style={{ background: detail === 5 ? indexRampCss(ix) : `linear-gradient(90deg, ${classCols.map((c, k) => `${c} ${(k / classCols.length) * 100}% ${((k + 1) / classCols.length) * 100}%`).join(", ")})` }} /><b className="num">{info.range[1]}</b></>}</span>
          {opts.est && <span className="fc-key"><i className="ixv-key-est" />Estimated</span>}
          <span className="fc-key"><i className="ixv-key-cur" />Date on the map</span>
        </> : <>
          <Key color={indexColor(ix, (lo + hi) * 0.62)} label={others.length ? info.label : "Field average"} />
          {others.map(({ k }) => <span key={k} className="fc-key"><i className="ixc-dash" style={{ background: colorOfCmp(k) }} />{INDEX_INFO[k].label}</span>)}
          {past.map((p, i) => <span key={p.year} className="fc-key" data-no-i18n><i className="ixc-dash is-past" style={{ borderColor: PAST_COLORS[i] }} /><span className="num">{p.year}</span></span>)}
          {opts.seasons && !past.length && <span className="fc-key ixc-note">No earlier season with 4+ clear dates in these weeks</span>}
          {opts.band && <Key color="color-mix(in srgb, var(--text-3) 22%, transparent)" label="Most of the field (10–90 %)" kind="band" />}
          <Key color="var(--text-2)" label="Selected date" kind="dash" />
        </>}</div>
      )}
      {/* the date on the map, read as area per class (the same classes and hectares as the map's legend) */}
      {has && !contrast && cur?.index === ix && cur.class_shares && areaHa && (indexClasses(ix)?.length ?? 0) === cur.class_shares.length && (
        <div className="ixc-areas" data-no-i18n>
          {(indexClasses(ix) ?? []).map((c, i) => ({ c, ha: cur.class_shares![i] * areaHa })).filter((x) => x.ha >= 0.05).reverse().map(({ c, ha }) => (
            <span key={c.color} className="ixc-area"><i style={{ background: c.color }} />{currentLang() === "ar" ? c.ar : c.en} <b className="num">{ha < 10 ? ha.toFixed(1) : Math.round(ha)} {currentLang() === "ar" ? "هـ" : "ha"}</b></span>
          ))}
        </div>
      )}
      <div className="ixc-body">
      {rows.length >= 2 && view === "heat" ? <IndexHeatmap {...viewProps} />
      : rows.length >= 2 && view === "sky" ? <IndexSkyline {...viewProps} />
      : rows.length >= 2 && view === "ring" ? <IndexSkyline key="ring" {...viewProps} ring />
      : rows.length >= 2 ? (
        <div className="fc-plot fc-plot--lg" ref={plotRef}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={lineData} margin={MARGIN} style={{ cursor: "pointer" }}
              onClick={(e) => { const o = (e?.activePayload?.[0]?.payload as LinePoint | undefined)?.o; if (o) onPick(o); }}>
              <defs>
                <linearGradient id={gid} x1="0" y1="1" x2="0" y2="0">{stops.map((s, k) => <stop key={k} offset={`${s.off * 100}%`} stopColor={s.col} />)}</linearGradient>
                <linearGradient id={`${gid}-fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={indexColor(ix, (lo + hi) * 0.62)} stopOpacity={0.16} />
                  <stop offset="100%" stopColor={indexColor(ix, (lo + hi) * 0.62)} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={[zt0, zt1]} allowDataOverflow ticks={ticks} tickFormatter={fmt} {...axisFixed} tickMargin={10} />
              <YAxis domain={yDomain} ticks={yTicks} {...axisFixed} width={Y_W} tickFormatter={(v: number) => v.toFixed(digits)} />
              <Tooltip cursor={cursorLine} content={({ active, payload }) => {
                const r = payload?.[0]?.payload as LinePoint | undefined;
                if (!active || !r) return null;
                const cmp = [
                  ...others.filter(({ k }) => r[`c_${k}`] != null).map(({ k }) => ({ color: colorOfCmp(k), label: INDEX_INFO[k].label, value: num(r[`c_${k}`] as number) })),
                  ...past.filter((p) => r[`y_${p.year}`] != null).map((p, i) => ({ color: PAST_COLORS[i], label: date(r[`yd_${p.year}`] as string), value: num(r[`y_${p.year}`] as number) })),
                ];
                if (r.mean == null && !cmp.length) return null;
                return <Tip title={date(r.date)} hint={r.o ? "Click to show this date on the map" : undefined} rows={[
                  ...(r.mean != null ? [{ color: indexColor(ix, r.mean), label: others.length ? info.label : "Field average", value: num(r.mean) }] : []),
                  ...(r.mean != null && classOf(ix, r.mean) ? [{ color: "transparent", label: "Class", value: classOf(ix, r.mean)!.en }] : []),
                  ...(opts.band && r.band ? [{ color: "color-mix(in srgb, var(--text-3) 35%, transparent)", label: "Most of the field", value: `${num(r.band[0])} – ${num(r.band[1])}` }] : []),
                  ...cmp,
                  ...(r.o ? [{ color: "transparent", label: "Cloud-free", value: `${Math.round(r.o.valid_fraction * 100)} %` }] : []),
                ]} />;
              }} />
              {opts.band && <Area type="monotone" dataKey="band" stroke="none" fill="var(--text-3)" fillOpacity={0.09} isAnimationActive={false} activeDot={false} connectNulls />}
              {past.map((p, i) => (
                <Line key={p.year} type="monotone" dataKey={`y_${p.year}`} name={String(p.year)} stroke={PAST_COLORS[i]} strokeWidth={1.6} strokeDasharray="5 4" connectNulls isAnimationActive={false}
                  dot={false} activeDot={{ r: 3.5, fill: PAST_COLORS[i], stroke: "var(--surface)", strokeWidth: 1.5 }} />
              ))}
              {others.map(({ k }) => (
                <Line key={k} type="monotone" dataKey={`c_${k}`} name={INDEX_INFO[k].label} stroke={colorOfCmp(k)} strokeWidth={1.8} connectNulls isAnimationActive={false}
                  dot={{ r: 2, fill: "var(--surface)", stroke: colorOfCmp(k), strokeWidth: 1.4 }} activeDot={{ r: 4.5, stroke: "var(--surface)", strokeWidth: 2 }} />
              ))}
              {!others.length && <Area type="monotone" dataKey="mean" stroke="none" fill={`url(#${gid}-fill)`} isAnimationActive={false} activeDot={false} baseValue={yDomain[0]} connectNulls />}
              {curRow && <ReferenceLine x={curRow.t} stroke="var(--text-2)" strokeDasharray="3 4" strokeOpacity={0.55} />}
              <Line type="monotone" dataKey="mean" stroke={`url(#${gid})`} strokeWidth={2.5} strokeLinecap="round" connectNulls isAnimationActive={false}
                dot={(d: { cx?: number; cy?: number; payload?: LinePoint; index?: number }) => d.cx == null || d.cy == null || d.payload?.mean == null ? <g key={d.index} />
                  : <circle key={d.index} cx={d.cx} cy={d.cy} r={rows.length > 60 ? 1.8 : 2.8} fill="var(--surface)" stroke={indexColor(ix, d.payload.mean)} strokeWidth={1.6} />}
                activeDot={{ r: 5.5, stroke: "var(--surface)", strokeWidth: 2.5 }} />
              {curRow?.mean != null && <ReferenceDot x={curRow.t} y={curRow.mean} r={6} fill={indexColor(ix, curRow.mean)} stroke="var(--surface)" strokeWidth={2.5} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : loading ? <ChartSkeleton /> : <Empty>{empty}</Empty>}
        {has && view === "line" && opts.shares && (
          <div className="ixc-cv">
            <div className="ixc-cv-hd"><b>Field by class</b><span>Share of the field in each legend class on every clear date</span></div>
            {!classes ? <p className="ixc-note">This index has no named classes</p>
            : shareRows.length < 2 ? <p className="ixc-note">Counted from the next image analysis on — refresh the series to fill it</p> : (
            <div className="ixc-cv-plot ixc-share-plot">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={shareRows} margin={{ ...MARGIN, top: 4 }}>
                  <XAxis dataKey="t" type="number" scale="time" domain={[zt0, zt1]} allowDataOverflow ticks={ticks} tickFormatter={fmt} {...axisFixed} tickMargin={8} />
                  <YAxis {...axisFixed} width={Y_W} domain={[0, 100]} ticks={[0, 50, 100]} tickFormatter={(v: number) => `${v}%`} />
                  <Tooltip cursor={cursorLine} content={({ active, payload }) => {
                    const r = payload?.[0]?.payload as Record<string, number | string> | undefined;
                    if (!active || !r) return null;
                    const ar = currentLang() === "ar";
                    return <Tip title={date(r.date as string)} rows={classes!.map((c, i) => ({ c, v: r[`s${i}`] as number })).filter((x) => x.v >= 0.5).reverse().map(({ c, v }) => ({
                      color: c.color, label: ar ? c.ar : c.en, value: `${num(v, 0)} %${areaHa ? ` · ${num((v / 100) * areaHa, 1)} ha` : ""}` }))} />;
                  }} />
                  {classes.map((c, i) => (
                    <Area key={i} type="linear" dataKey={`s${i}`} stackId="cls" stroke="none" fill={c.color} fillOpacity={0.92} isAnimationActive={false} activeDot={false} />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            </div>)}
            {classes && shareRows.length >= 2 && (
              <div className="ixc-cv-key" data-no-i18n>
                {classes.map((c, i) => ({ c, i })).filter(({ i }) => shareRows.some((r) => Number((r as unknown as Record<string, unknown>)[`s${i}`] ?? 0) >= 0.5)).reverse()
                  .map(({ c, i }) => <span key={i}><i style={{ background: c.color }} />{currentLang() === "ar" ? c.ar : c.en}</span>)}
              </div>
            )}
          </div>
        )}
        {has && view === "line" && opts.cv && (
          <div className="ixc-cv">
            <div className="ixc-cv-hd"><b>Field uniformity</b><span>How much the field differs inside · CV = spread ÷ average</span></div>
            {cvRows.length < 2 ? <p className="ixc-note">No spread recorded for these dates</p> : (
            <div className="ixc-cv-plot">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={cvRows} margin={{ ...MARGIN, top: 4 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
                  <ReferenceArea y1={0} y2={10} fill="#3E9A5C" fillOpacity={0.06} stroke="none" />
                  <ReferenceArea y1={20} y2={cvTop} fill="#B42318" fillOpacity={0.05} stroke="none" />
                  <XAxis dataKey="t" type="number" scale="time" domain={[zt0, zt1]} allowDataOverflow ticks={ticks} tickFormatter={fmt} {...axisFixed} tickMargin={8} />
                  <YAxis {...axisFixed} width={Y_W} domain={[0, cvTop]} ticks={Array.from({ length: cvTop / 10 + 1 }, (_, i) => i * 10)} tickFormatter={(v: number) => `${v}%`} />
                  <Tooltip cursor={cursorLine} content={({ active, payload }) => {
                    const r = payload?.[0]?.payload as (typeof cvRows)[number] | undefined;
                    if (!active || !r) return null;
                    return <Tip title={date(r.date)} rows={[{ color: "var(--text-2)", label: "Uniformity (CV)", value: `${num(r.cv, 0)} % · ${cvWord(r.cv)}` }]} />;
                  }} />
                  <Line type="monotone" dataKey="cv" stroke="var(--text-2)" strokeWidth={1.8} isAnimationActive={false} dot={{ r: 2, fill: "var(--surface)", stroke: "var(--text-2)", strokeWidth: 1.4 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>)}
            <div className="ixc-cv-key"><span><i style={{ background: "rgba(62,154,92,.25)" }} />Even, under 10 %</span><span><i style={{ background: "rgba(180,35,24,.2)" }} />Uneven, over 20 %</span></div>
          </div>
        )}
        {has && zoomed && (
          <PeriodStrip win={win} onChange={setWin} color={tone}
            points={rows.filter((r) => r.mean != null).map((r) => ({ f: (r.t - t0) / Math.max(1, t1 - t0), v: r.mean as number }))} />
        )}
        {has && is3d && <>
          <dl className="ixc-corner is-tr"><Fig k={kpis[0]} /><Fig k={kpis[1]} /></dl>
          <dl className="ixc-corner is-bl"><Fig k={kpis[2]} /><Fig k={kpis[3]} /></dl>
        </>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ rain per day */

export type WxDay = { date: string; tmax: number | null; tmin: number | null; precipitation: number | null; gdd_cum: number | null };

export function RainCard({ days, period, loading, error, normals }: { days: WxDay[]; period: { start: string; end: string }; loading: boolean; error?: string | null; normals?: WxNormals | null }) {
  const [amt, setAmt] = useCardView("rain-total", "line"); // "line" = per period, "table" = season total (reuses the stored-view helper)
  const cum = amt === "table" && !!normals?.days.length;
  const { ticks, fmt } = useMemo(() => timeTicks(period.start, period.end), [period]);
  const rows = useMemo(() => days.map((d) => ({ t: Date.parse(`${d.date}T00:00:00`), date: d.date, mm: d.precipitation != null && Number.isFinite(d.precipitation) ? d.precipitation : null })), [days]);
  // long periods: one bar per week (daily bars would be hair-thin), short ones: per day
  // bars stay readable on any screen: per day (≤ 70 days), per week (≤ 200), per month beyond
  const bucket: "day" | "week" | "month" = rows.length > 200 ? "month" : rows.length > 45 ? "week" : "day";
  const weekly = bucket !== "day";
  const bars = useMemo(() => {
    if (bucket === "day") return rows.map((r) => ({ ...r, end: r.date, n: 1 }));
    const out: { t: number; date: string; end: string; mm: number | null; n: number }[] = [];
    for (const r of rows) {
      const d = new Date(r.t);
      const monday = bucket === "month" ? `${r.date.slice(0, 8)}01` : isoDay(r.t - ((d.getDay() + 6) % 7) * DAY);
      const last = out[out.length - 1];
      if (last && last.date === monday) { last.end = r.date; last.n++; if (r.mm != null) last.mm = (last.mm ?? 0) + r.mm; }
      else out.push({ t: Date.parse(`${monday}T00:00:00`), date: monday, end: r.date, mm: r.mm, n: 1 });
    }
    return out;
  }, [rows, bucket]);
  const dayTicks = useMemo(() => {
    const keys = bars.map((b) => b.date);
    if (bucket === "month") return keys.length <= 7 ? keys : keys.filter((_, i) => (keys.length - 1 - i) % 2 === 0);
    return ticks.map((t) => keys.reduce((best, k) => (Math.abs(Date.parse(k) - t) < Math.abs(Date.parse(best) - t) ? k : best), keys[0])).filter((k, i, a) => k && a.indexOf(k) === i);
  }, [bars, ticks]);
  const known = rows.filter((r) => r.mm != null);
  const total = known.reduce((s, r) => s + (r.mm ?? 0), 0);
  const rainy = known.filter((r) => (r.mm ?? 0) >= 1);
  const wettest = known.reduce<(typeof rows)[number] | null>((a, r) => (!a || (r.mm ?? 0) > (a.mm ?? 0) ? r : a), null);
  const last = [...known].reverse().find((r) => (r.mm ?? 0) >= 0.5) ?? null;
  const dry = last ? Math.max(0, Math.round((Date.parse(`${period.end}T00:00:00`) - last.t) / DAY)) : null;
  const yTicks = niceTicks(0, Math.max(5, ...bars.map((b) => b.mm ?? 0)), 4);
  const [view, setView] = useCardView("rain", "line");
  const calDays = useMemo(() => wxDays(rows.map((r) => ({ date: r.date, v: r.mm }))), [rows]);
  const rHi = Math.max(5, ...known.map((r) => r.mm ?? 0));
  const rainColor = useMemo(() => { const f = rampOf(RAIN); return (v: number) => (v < 0.1 ? "var(--fc-dry)" : f(Math.sqrt(v), 0, Math.sqrt(rHi))); }, [rHi]);
  const rainDay = (d: IxDay) => <><b>{date(d.iso)}</b><span>{d.v == null ? "No data" : d.v < 0.1 ? "No rain" : <>Rain <b className="num">{num(d.v, 1)}</b> mm</>}</span></>;
  const calProps = { days: calDays, lo: 0, hi: rHi, colorOf: rainColor, describe: rainDay, label: "Rain per day" };
  return (
    <ChartCard reveal={`${days[0]?.date}|${days.length}|${view}|${amt}`} icon={<CloudRain size={17} />} title="Rainfall" subtitle="ERA5 history · forecast for today" about="Precipitation over the field from weather models (ERA5 history, forecast for today)"
      actions={known.length > 1 ? <>{view === "line" && normals?.days.length ? <TotalSwitch on={amt === "table"} set={(v) => setAmt(v ? "table" : "line")} /> : null}<ViewSwitch view={view} onChange={setView} /></> : undefined}
      kpis={known.length > 1 ? [
        { label: "Total", value: num(total, 0), unit: "mm", hint: `${days.length} days` },
        { label: "Rainy days", value: String(rainy.length), hint: "≥ 1 mm" },
        { label: "Wettest day", value: wettest?.mm ? num(wettest.mm, 1) : "—", unit: wettest?.mm ? "mm" : undefined, hint: wettest?.mm ? shortDate(wettest.date) : undefined },
        { label: "Last rain", value: last ? shortDate(last.date) : "—", hint: dry != null ? (dry === 0 ? "today" : `${dry} dry ${dry === 1 ? "day" : "days"} since`) : undefined },
      ] : undefined}
      legend={known.length > 1 ? view === "line" ? cum ? <>
        <Key color="var(--fc-rain)" label="This season" />
        <span className="fc-key"><i className="ixc-dash is-past" style={{ borderColor: "var(--text-2)" }} />{`Average ${normals!.years[0]}–${normals!.years[normals!.years.length - 1]}`}</span>
        <Key color="color-mix(in srgb, var(--text-3) 22%, transparent)" label="Lowest–highest year" kind="band" />
      </> : <Key color="var(--fc-rain)" label={`Rain per ${bucket}, mm`} /> : <>
        <span className="fc-key ixv-contrast"><span>Rain per day, mm</span><b className="num">0</b><i style={{ background: cssRamp(RAIN) }} /><b className="num">{num(rHi, 0)}</b></span>
        <span className="fc-key"><i className="ixv-key-dry" />No rain</span>
      </> : undefined}>
      {known.length > 1 && view === "heat" ? <DayHeatmap {...calProps} />
      : known.length > 1 && view === "sky" ? <DaySkyline {...calProps} />
      : known.length > 1 && view === "ring" ? <DaySkyline key="ring" {...calProps} ring />
      : known.length > 1 && cum ? <CumulativeVsNormal cur={(() => { let a = 0; return rows.filter((r) => r.mm != null).map((r) => ({ date: r.date, v: (a += r.mm as number) })); })()}
          norm={normals!.days.map((n) => ({ date: n.date, mean: n.rain_mean, lo: n.rain_lo, hi: n.rain_hi }))} years={normals!.years} unit="mm" color="var(--fc-rain)" label="rain" />
      : known.length > 1 ? (
        <div className="fc-plot">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={bars} margin={MARGIN}>
              <defs>
                <linearGradient id="fc-rain-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--fc-rain)" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="var(--fc-rain)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
              <XAxis dataKey="date" type="category" padding={{ left: 6, right: 6 }} ticks={dayTicks} tickFormatter={(d: string) => bucket === "month" ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short" }) : fmt(Date.parse(`${d}T00:00:00`))} {...axisFixed} tickMargin={10} />
              <YAxis {...axisFixed} width={Y_W} domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} />
              <Tooltip cursor={cursorLine} content={({ active, payload }) => {
                const r = payload?.[0]?.payload as (typeof bars)[number] | undefined;
                if (!active || !r) return null;
                return <Tip title={bucket === "month" ? new Date(`${r.date}T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : weekly ? `${shortDate(r.date)} – ${shortDate(r.end)}` : date(r.date)}
                  rows={[{ color: "var(--fc-rain)", label: bucket === "month" ? "Rain that month" : weekly ? "Rain that week" : "Rain", value: r.mm == null ? "no data" : `${num(r.mm, 1)} mm` }]} />;
              }} />
              <Area type="monotone" dataKey="mm" stroke="var(--fc-rain)" strokeWidth={2.5} strokeLinecap="round" fill="url(#fc-rain-fill)" connectNulls
                isAnimationActive={false} baseValue={0}
                dot={bars.length <= 16 ? { r: 3, fill: "var(--surface)", stroke: "var(--fc-rain)", strokeWidth: 1.8 } : false}
                activeDot={{ r: 5.5, fill: "var(--fc-rain)", stroke: "var(--surface)", strokeWidth: 2.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : <Empty>{loading ? <span className="spinner" /> : error ? `Weather history unavailable · ${error}` : "No rainfall history for this field yet"}</Empty>}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ heat: calendar of daily degree-days */

const HEAT = ["#FEF0D9", "#FDD49E", "#FDBB84", "#FC8D59", "#E34A33", "#B30000"];
const RAIN = ["#D6E9F7", "#9CCBEA", "#5AAFE0", "#2E7FC0", "#1B4F8A"];

export function HeatCard({ days, baseTemp, loading, normals, stages, fromSowing = false }: {
  days: WxDay[]; baseTemp: number; loading: boolean; normals?: WxNormals | null; stages?: CropStages | null; fromSowing?: boolean;
}) {
  const [amt, setAmt] = useCardView("heat-total", "line");
  const cum = amt === "table" && !!normals?.days.length;
  const heatTicks = useMemo(() => (days.length ? timeTicks(days[0].date, days[days.length - 1].date) : { ticks: [], fmt: (t: number) => String(t) }), [days]);
  const cells = useMemo(() => {
    let prev: number | null = null;
    return days.map((d) => {
      const g = d.gdd_cum != null && Number.isFinite(d.gdd_cum) ? d.gdd_cum : null;
      const daily = g != null && prev != null ? Math.max(0, g - prev) : g != null && prev == null ? null : null;
      if (g != null) prev = g;
      const tmean = d.tmax != null && d.tmin != null ? (d.tmax + d.tmin) / 2 : null;
      return { date: d.date, gdd: daily ?? (tmean != null ? Math.max(0, tmean - baseTemp) : null), tmax: d.tmax, tmin: d.tmin, tmean };
    });
  }, [days, baseTemp]);
  const known = cells.filter((c) => c.gdd != null);
  const total = known.reduce((s, c) => s + (c.gdd ?? 0), 0);
  const last7 = known.slice(-7).reduce((s, c) => s + (c.gdd ?? 0), 0);
  const hottest = cells.reduce<(typeof cells)[number] | null>((a, c) => (c.tmax != null && (!a || (c.tmax ?? -99) > (a.tmax ?? -99)) ? c : a), null);
  // colours spread over this period's own range (a hot season would otherwise be one colour)
  const vals = known.map((c) => c.gdd ?? 0);
  const mn = vals.length ? Math.min(...vals) : 0, mx = Math.max(...vals, mn + 1);
  const step = (v: number | null) => (v == null ? -1 : Math.min(HEAT.length - 1, Math.floor(((v - mn) / Math.max(mx - mn, 1e-6)) * HEAT.length)));

  // weeks as columns (Monday first), weekdays as rows — like a contribution calendar
  const grid = useMemo(() => {
    if (!cells.length) return { cols: [] as ((typeof cells)[number] | null)[][], months: [] as { col: number; label: string }[] };
    const first = new Date(`${cells[0].date}T00:00:00`);
    const lead = (first.getDay() + 6) % 7;
    const flat: ((typeof cells)[number] | null)[] = [...Array(lead).fill(null), ...cells];
    const cols: ((typeof cells)[number] | null)[][] = [];
    for (let i = 0; i < flat.length; i += 7) cols.push(flat.slice(i, i + 7));
    const months: { col: number; label: string }[] = [];
    let lastM = -1;
    cols.forEach((col, ci) => {
      const c = col.find((x) => x);
      if (!c) return;
      const m = new Date(`${c.date}T00:00:00`).getMonth();
      if (m !== lastM) {
        const prevM = months[months.length - 1];
        if (prevM && ci - prevM.col < 3) months.pop(); // a month cut to one or two weeks at the start: its label would collide
        months.push({ col: ci, label: new Date(`${c.date}T00:00:00`).toLocaleDateString(undefined, { month: "short" }) });
        lastM = m;
      }
    });
    return { cols, months };
  }, [cells]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth; }, [grid.cols.length]);
  const [hover, setHover] = useState<{ c: (typeof cells)[number]; x: number; y: number } | null>(null);
  const [view, setView] = useCardView("heatunits", "line");
  const calDays = useMemo(() => wxDays(cells.map((c) => ({ date: c.date, v: c.gdd }))), [cells]);
  const byIso = useMemo(() => new Map(cells.map((c) => [c.date, c])), [cells]);
  const heatColor = useMemo(() => { const f = rampOf(HEAT); return (v: number) => f(v, mn, mx); }, [mn, mx]);
  const heatDay = (d: IxDay) => { const c = byIso.get(d.iso); return <><b>{date(d.iso)}</b>{d.v == null ? <span>No data</span> : <>
    <span>Degree-days <b className="num">+{num(d.v, 1)}</b></span>
    {c?.tmin != null && c?.tmax != null && <span>Min / max <b className="num">{num(c.tmin, 0)}° / {num(c.tmax, 0)}°</b></span>}</>}</>; };
  const calProps = { days: calDays, lo: mn, hi: mx, colorOf: heatColor, describe: heatDay, label: "Degree-days per day" };
  const lineRows = useMemo(() => cells.map((c) => ({ t: Date.parse(`${c.date}T00:00:00`), date: c.date, gdd: c.gdd, tmin: c.tmin, tmax: c.tmax })), [cells]);

  return (
    <ChartCard reveal={`${days[0]?.date}|${days.length}|${view}|${amt}`} icon={<Thermometer size={17} />} title="Heat units"
      subtitle={`Degree-days above ${baseTemp} °C`} about={`Growing degree-days: how much the daily mean temperature was above ${baseTemp} °C each day — the warmth that drives crop growth`}
      actions={known.length > 1 ? <>{view === "line" && normals?.days.length ? <TotalSwitch on={amt === "table"} set={(v) => setAmt(v ? "table" : "line")} /> : null}<ViewSwitch view={view} onChange={setView} /></> : undefined}
      kpis={known.length > 1 ? [
        { label: "Accumulated", value: `+${num(total, 0)}`, unit: "°C·d", hint: `${days.length} days` },
        { label: "Last 7 days", value: `+${num(last7, 0)}`, unit: "°C·d", hint: `≈ ${num(last7 / Math.min(7, known.length), 1)} a day` },
        { label: "Daily average", value: num(total / known.length, 1), unit: "°C·d" },
        { label: "Hottest day", value: hottest?.tmax != null ? `${num(hottest.tmax, 0)}°` : "—", hint: hottest ? shortDate(hottest.date) : undefined },
      ] : undefined}
      legend={known.length > 1 ? view === "line" ? cum ? <>
        <Key color="var(--fc-heat)" label="This season" />
        <span className="fc-key"><i className="ixc-dash is-past" style={{ borderColor: "var(--text-2)" }} />{`Average ${normals!.years[0]}–${normals!.years[normals!.years.length - 1]}`}</span>
        <Key color="color-mix(in srgb, var(--text-3) 22%, transparent)" label="Lowest–highest year" kind="band" />
      </> : <Key color="var(--fc-heat)" label="Degree-days per day" /> : (
        <span className="fc-key ixv-steps" title={`${num(mn, 1)} – ${num(mx, 1)} °C·d a day`}><span>Cooler</span>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => <i key={f} style={{ background: heatColor(mn + (mx - mn) * f) }} />)}<span>Warmer</span></span>
      ) : undefined}>
      {known.length > 1 && view === "heat" ? <DayHeatmap {...calProps} />
      : known.length > 1 && view === "sky" ? <DaySkyline {...calProps} />
      : known.length > 1 && view === "ring" ? <DaySkyline key="ring" {...calProps} ring />
      : known.length > 1 && view === "line" && cum ? (() => {
        let a = 0;
        const curCum = cells.filter((c) => c.gdd != null).map((c) => ({ date: c.date, v: (a += c.gdd as number) }));
        const show = !!stages && fromSowing;
        return <>
          <CumulativeVsNormal cur={curCum} marks={show ? stages!.stages.map((s) => ({ y: s.gdd, label: currentLang() === "ar" ? s.ar : s.en })) : undefined}
            norm={normals!.days.map((n) => ({ date: n.date, mean: n.gdd_mean, lo: n.gdd_lo, hi: n.gdd_hi }))} years={normals!.years} unit="°C·d" color="var(--fc-heat)" label="heat" />
          {stages && <CropStageList stages={stages} cur={curCum} fromSowing={fromSowing} />}
        </>;
      })()
      : known.length > 1 && view === "line" ? (
        <div className="fc-plot">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={lineRows} margin={MARGIN}>
              <defs>
                <linearGradient id="fc-heat-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--fc-heat)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--fc-heat)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} ticks={heatTicks.ticks} tickFormatter={heatTicks.fmt} {...axisFixed} tickMargin={10} />
              <YAxis {...axisFixed} width={Y_W} domain={[0, "auto"]} />
              <Tooltip cursor={cursorLine} content={({ active, payload }) => {
                const r = payload?.[0]?.payload as (typeof lineRows)[number] | undefined;
                if (!active || !r) return null;
                return <Tip title={date(r.date)} rows={[
                  { color: "var(--fc-heat)", label: "Degree-days", value: r.gdd == null ? "—" : `+${num(r.gdd, 1)}` },
                  ...(r.tmin != null && r.tmax != null ? [{ color: "transparent", label: "Min / max", value: `${num(r.tmin, 0)}° / ${num(r.tmax, 0)}°` }] : []),
                ]} />;
              }} />
              <Area type="monotone" dataKey="gdd" stroke="var(--fc-heat)" strokeWidth={2} fill="url(#fc-heat-fill)" connectNulls isAnimationActive={false} baseValue={0}
                dot={false} activeDot={{ r: 5, fill: "var(--fc-heat)", stroke: "var(--surface)", strokeWidth: 2.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : known.length > 1 ? (
        <div className="fc-cal" onMouseLeave={() => setHover(null)}>
          <div className="fc-cal-scroll" ref={scroller}>
            <div className="fc-cal-grid" style={{ gridTemplateColumns: `auto repeat(${grid.cols.length}, minmax(var(--fc-cell), 1fr))`, maxWidth: `calc(32px + ${grid.cols.length} * 26px)` }} role="grid" aria-label="Daily degree-days">
              {["Mon", "Wed", "Fri"].map((d, k) => <span key={d} className="fc-cal-wd" style={{ gridRow: 2 + 2 * k, gridColumn: 1 }}>{d}</span>)}
              {grid.months.map((m) => <span key={m.col} className="fc-cal-month" style={{ gridColumn: `${m.col + 2} / span ${Math.max(1, Math.min(3, grid.cols.length - m.col))}` }}>{m.label}</span>)}
              {grid.cols.map((col, ci) => col.map((c, ri) => (
                <span key={`${ci}-${ri}`} role="gridcell" className={`fc-cal-cell ${c ? "" : "is-pad"}`} style={{ gridColumn: ci + 2, gridRow: ri + 2, background: c ? (step(c.gdd) < 0 ? undefined : HEAT[step(c.gdd)]) : "transparent" }}
                  aria-label={c ? `${date(c.date)}: ${c.gdd == null ? "no data" : `+${num(c.gdd, 1)} degree-days`}` : undefined}
                  onMouseEnter={c ? (e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), p = (e.currentTarget.closest(".fc-cal") as HTMLElement).getBoundingClientRect(); setHover({ c, x: r.left - p.left + r.width / 2, y: r.top - p.top }); } : undefined} />
              )))}
            </div>
          </div>
          {hover && (
            <div className="fc-cal-tip viz-tip" style={{ left: hover.x, top: hover.y }}>
              <div className="viz-tip-title">{date(hover.c.date)}</div>
              <div className="viz-tip-row"><i style={{ background: HEAT[Math.max(0, step(hover.c.gdd))] }} /><span className="viz-tip-name">Degree-days</span><b className="num">{hover.c.gdd == null ? "—" : `+${num(hover.c.gdd, 1)}`}</b></div>
              {hover.c.tmax != null && hover.c.tmin != null && <div className="viz-tip-row"><i style={{ background: "transparent" }} /><span className="viz-tip-name">Min / max</span><b className="num">{num(hover.c.tmin, 0)}° / {num(hover.c.tmax, 0)}°</b></div>}
            </div>
          )}
        </div>
      ) : <Empty>{loading ? <span className="spinner" /> : "No temperature history for this field yet"}</Empty>}
    </ChartCard>
  );
}

