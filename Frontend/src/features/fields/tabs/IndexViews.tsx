import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { date, num } from "@/lib/format";
import type { Observation } from "@/lib/api";
import { classOf, type FieldIndex } from "../indices";
import { currentLang } from "@/lib/i18n";

const T = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const LOC = () => (currentLang() === "ar" ? "ar" : "en");
/** Short weekday names for Monday, Wednesday, Friday in the app's language. */
const WEEKDAYS = () => [1, 3, 5].map((d) => new Date(2024, 0, d).toLocaleDateString(LOC(), { weekday: "short" }));
import type { IxRow } from "./FieldCharts";

/* The two calendar readings of the index series, as in the map's Time series panel (Layer index ▸ AOI):
   - Heatmap: one square per day, weeks as columns, Monday first. A clear Sentinel-2 date is a full colour square;
     the days between two clear dates are estimated (straight line between them) and drawn lighter.
   - 3D skyline: the same calendar as prisms whose height is the value; drag to turn, double-click to reset.
   Colours: a contrast ramp from the period's lowest to its highest value, the same in both views. */

const DAY = 864e5;
const RAMP = ["#C9372C", "#F08A4B", "#F6D77A", "#A8D27A", "#3E9A5C", "#1F6B45"];

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** A colour scale through `colors`, from lo to hi. */
export function rampOf(colors: readonly string[]) {
  return (v: number, lo: number, hi: number): string => {
    const t = Math.max(0, Math.min(1, (v - lo) / Math.max(hi - lo, 1e-6))) * (colors.length - 1);
    const i = Math.min(colors.length - 2, Math.floor(t)), f = t - i;
    const [a, b] = [hex(colors[i]), hex(colors[i + 1])];
    return `rgb(${a.map((x, k) => Math.round(x + (b[k] - x) * f)).join(",")})`;
  };
}
/** Colour of a value on the index contrast ramp between lo and hi. */
export const rampColor = rampOf(RAMP);
export const cssRamp = (colors: readonly string[]) => `linear-gradient(90deg, ${colors.join(", ")})`;
export const rampCss = `linear-gradient(90deg, ${RAMP.join(", ")})`;

/** The calendar starts a week before the first clear date of the period, so no empty months lead it. */
export function dataStart(rows: IxRow[], t0: number): number {
  const first = rows.reduce((m, r) => (r.mean != null && r.t < m ? r.t : m), Infinity);
  return Number.isFinite(first) ? Math.max(t0, first - 7 * DAY) : t0;
}

export type IxDay = { t: number; iso: string; v: number | null; est: boolean; row: IxRow | null };

/** Leading days without a value are dropped (a week of them is kept), so no empty months lead a calendar. */
export function trimLead(days: IxDay[]): IxDay[] {
  const i = days.findIndex((d) => d.v != null);
  return i < 0 ? days : days.slice(Math.max(0, i - 7));
}

export const iso = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** One entry per calendar day of the period: clear dates as measured, days between two clear dates estimated. */
export function dailySeries(rows: IxRow[], t0: number, t1: number): IxDay[] {
  const clear = rows.filter((r) => r.mean != null).map((r) => ({ t: dayStart(r.t), r })).sort((a, b) => a.t - b.t);
  const out: IxDay[] = [];
  let k = 0;
  for (let t = dayStart(t0); t <= t1; t += DAY) {
    const tt = dayStart(t + DAY / 2); // DST-safe
    while (k < clear.length - 1 && clear[k + 1].t <= tt) k++;
    const a = clear[k], b = clear[k + 1];
    if (a && a.t === tt) out.push({ t: tt, iso: iso(tt), v: a.r.mean, est: false, row: a.r });
    else if (a && b && a.t < tt && tt < b.t) {
      const f = (tt - a.t) / (b.t - a.t);
      out.push({ t: tt, iso: iso(tt), v: (a.r.mean ?? 0) + ((b.r.mean ?? 0) - (a.r.mean ?? 0)) * f, est: true, row: null });
    } else out.push({ t: tt, iso: iso(tt), v: null, est: false, row: null });
  }
  return out;
}

type Cal = { weeks: (IxDay | null)[][]; months: { col: number; label: string }[] };
function calendar(days: IxDay[]): Cal {
  if (!days.length) return { weeks: [], months: [] };
  const lead = (new Date(days[0].t).getDay() + 6) % 7;
  const flat: (IxDay | null)[] = [...Array(lead).fill(null), ...days];
  const weeks: (IxDay | null)[][] = [];
  for (let i = 0; i < flat.length; i += 7) weeks.push(Array.from({ length: 7 }, (_, j) => flat[i + j] ?? null));
  const months: Cal["months"] = [];
  let last = -1;
  weeks.forEach((w, c) => {
    const d = w.find(Boolean);
    if (!d) return;
    const m = new Date(d.t).getMonth();
    if (m !== last) { if (months.length && c - months[months.length - 1].col < 3) months.pop(); months.push({ col: c, label: new Date(d.t).toLocaleDateString(LOC(), { month: "short" }) }); last = m; }
  });
  // a period a little over a year starts and ends in the same month: name both with their year
  if (months.length > 1 && months[0].label === months[months.length - 1].label) {
    const y = (c: number) => { const d = weeks[c].find(Boolean)!; return `${months.find((m) => m.col === c)!.label} ’${String(new Date(d.t).getFullYear()).slice(2)}`; };
    const a = months[0], b = months[months.length - 1];
    months[0] = { ...a, label: y(a.col) }; months[months.length - 1] = { ...b, label: y(b.col) };
  }
  return { weeks, months };
}

type ViewProps = { ix: FieldIndex; rows: IxRow[]; t0: number; t1: number; lo: number; hi: number; cur: IxRow | null; onPick: (o: Observation) => void; est?: boolean;
  /** The map's colours (Classes, 5 · 10 · 15) when given; else the period's own contrast ramp. */
  color?: (v: number) => string };

/** What a calendar view needs: one entry per day, a colour per value, a short description of a day. */
export type DayViewProps = {
  days: IxDay[]; lo: number; hi: number; colorOf: (v: number) => string; describe: (d: IxDay) => ReactNode;
  curIso?: string | null; onPickDay?: (d: IxDay) => void; label: string; ring?: boolean;
};

/** One fixed line under the chart for the day under the pointer (or the selected one): nothing floats over the chart. */
function Readout({ d, colorOf, describe }: { d: IxDay | null; colorOf: (v: number) => string; describe: (d: IxDay) => ReactNode }) {
  return (
    <div className="ixv-read" aria-live="polite">
      {!d ? <span className="ixv-read-hint">{T("Point at a day to read it", "أشر إلى يوم لقراءة قيمته")}</span> : <>
        <i style={{ background: d.v != null ? colorOf(d.v) : "var(--ixv-nil)" }} />
        {describe(d)}
      </>}
    </div>
  );
}

/* ------------------------------------------------------------------ heatmap: a calendar of days */

export function DayHeatmap({ days, colorOf, describe, curIso = null, onPickDay, label }: DayViewProps) {
  // a period over a year is drawn one calendar year per row (like a contribution graph), every row on the same
  // 53-week grid: the squares keep a readable size instead of shrinking to dots in one long scrolling strip
  const blocks = useMemo(() => {
    // rows of equal length (two years → two rows of ~53 weeks), each named by its months: no stub row of a
    // few weeks when the period does not start in January
    const all = calendar(days);
    const n = Math.ceil(all.weeks.length / 53), per = Math.ceil(all.weeks.length / Math.max(n, 1));
    const span = (ds: IxDay[]) => {
      const f = (d: IxDay) => new Date(d.t).toLocaleDateString(LOC(), { month: "short", year: "numeric" });
      return `${f(ds[0])} – ${f(ds[ds.length - 1])}`;
    };
    const parts = n <= 1 ? [{ year: null as string | null, ...all }] : Array.from({ length: n }, (_, k) => {
      const ds = all.weeks.slice(k * per, (k + 1) * per).flat().filter((d): d is IxDay => !!d);
      return { year: span(ds) as string | null, ...calendar(ds) };
    }).filter((p) => p.weeks.length);
    return { parts, cols: Math.max(...parts.map((p) => p.weeks.length)) };
  }, [days]);
  const [hot, setHot] = useState<IxDay | null>(null);
  const curDay = days.find((d) => d.iso === curIso) ?? null;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth; }, [blocks.cols]); // phones: open on the latest weeks
  return (
    <div className="ixv-cal" onMouseLeave={() => setHot(null)}>
      <div className="ixv-cal-scroll" ref={scroller}>
        {blocks.parts.map(({ year, weeks, months }) => (
          <div key={year ?? "all"} className="ixv-cal-block">
            {year != null && blocks.parts.length > 1 && <span className="ixv-cal-year num">{year}</span>}
            <div className="ixv-cal-grid" role="grid" aria-label={year != null ? `${label} ${year}` : label}
              style={{ gridTemplateColumns: `auto repeat(${blocks.cols}, minmax(var(--ixv-cell-min), 1fr))` }}>
              {months.map((m) => <span key={m.col} className="ixv-cal-m" style={{ gridColumn: `${m.col + 2} / span 3` }}>{m.label}</span>)}
              {/* a label cell on every row (named on Mon, Wed, Fri): the sticky column hides the squares scrolling under it */}
              {Array.from({ length: 7 }, (_, r) => <span key={r} className="ixv-cal-wd" data-no-i18n style={{ gridRow: 2 + r }}>{r % 2 === 0 ? WEEKDAYS()[r / 2] : ""}</span>)}
              {weeks.map((w, c) => w.map((d, r) => (
                <span key={`${c}-${r}`} role="gridcell"
                  className={`ixv-cal-cell${!d ? " is-pad" : d.v == null ? " is-nil" : d.est ? " is-est" : ""}${d && d.iso === curIso ? " is-cur" : ""}`}
                  style={{ gridColumn: c + 2, gridRow: r + 2, ["--ink" as string]: d?.v != null ? colorOf(d.v) : undefined }}
                  aria-label={d ? `${date(d.iso)}: ${d.v == null ? "no data" : `${num(d.v)}${d.est ? " estimated" : ""}`}` : undefined}
                  onPointerEnter={d ? () => setHot(d) : undefined}
                  onClick={d ? () => { setHot(d); onPickDay?.(d); } : undefined} />
              )))}
            </div>
          </div>
        ))}
      </div>
      <Readout d={hot ?? curDay} colorOf={colorOf} describe={describe} />
    </div>
  );
}

/* ------------------------------------------------------------------ 3D skyline / pivot of the same calendar */

const YAW0 = 0;
const Z_MAX = 6; // height of the highest prism, in cell units
const TAU = Math.PI * 2;

/** The calendar as a 3D skyline: a straight strip of weeks, or bent into a pivot circle (`ring`): one ring per
    weekday (Monday inside), the weeks around it clockwise from the top, the same prisms, colours and read-out. */
export function DaySkyline({ days, lo, hi, colorOf, describe, curIso = null, onPickDay, label, ring = false }: DayViewProps) {
  // up to six weeks reads better as one row of days (a strip, or one ring) than as a few wide week columns
  const short = days.length <= 42;
  const { weeks, months } = useMemo(() => {
    if (!short) return calendar(days);
    const step = days.length > 21 ? 3 : days.length > 10 ? 2 : 1;
    return { weeks: days.map((d) => [d]), months: days.map((d, i) => ({ col: i, label: String(new Date(d.t).getDate()) })).filter((_, i) => i % step === 0) };
  }, [days, short]);
  const RW = short ? 2.4 : 1, nRows = short ? 1 : 7; // depth of a row, rows of the calendar
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [yaw, setYaw] = useState(YAW0);
  const drag = useRef<{ x: number; yaw: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hot, setHot] = useState<IxDay | null>(null);
  const nW = weeks.length, cx = nW / 2, cy = nRows / 2;
  const R0 = 3.4, zTop = ring ? 4.5 : Z_MAX; // pivot: hub radius; rings one cell wide
  /** Calendar cell coordinates (week x, weekday y) to ground coordinates around the centre. */
  const ground = (x: number, y: number): [number, number] => {
    if (!ring) return [x - cx, (y - cy) * RW];
    const th = (x / Math.max(nW, 1)) * TAU - Math.PI / 2, r = R0 + y * RW;
    return [r * Math.cos(th), r * Math.sin(th)];
  };
  const view = (gx: number, gy: number, z: number, a: number) => {
    const c = Math.cos(a), s = Math.sin(a);
    const X = gx * c - gy * s, Y = gx * s + gy * c;
    return { px: (X - Y) * 0.866, py: (X + Y) * 0.5 - z, depth: X + Y };
  };
  const project = (x: number, y: number, z: number, a: number) => { const [gx, gy] = ground(x, y); return view(gx, gy, z, a); };
  const circle = (r: number, a: number, n = 72) => Array.from({ length: n }, (_, i) => view(r * Math.cos((i / n) * TAU), r * Math.sin((i / n) * TAU), 0, a));

  // one frame that holds the whole calendar (and its month labels) at every angle: turning never clips or rescales it
  const frame = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const a of ring ? Array.from({ length: 24 }, (_, i) => (i / 24) * TAU) : [yaw])
      for (const [gx, gy] of ring
        ? Array.from({ length: 24 }, (_, i) => [(R0 + nRows * RW + 2.2) * Math.cos((i / 24) * TAU), (R0 + nRows * RW + 2.2) * Math.sin((i / 24) * TAU)])
        : [[-0.6, -0.6], [nW + 0.6, -0.6], [nW + 0.6, nRows + (short ? 1.2 : 3.2)], [-0.6, nRows + (short ? 1.2 : 3.2)]].map(([x, y]) => ground(x, y)))
        for (const z of [0, zTop + (ring ? 1.6 : 0.3)]) {
          const p = view(gx, gy, z, a);
          minX = Math.min(minX, p.px); maxX = Math.max(maxX, p.px); minY = Math.min(minY, p.py); maxY = Math.max(maxY, p.py);
        }
    const pad = ring ? 30 : 8, k = (W - pad * 2) / (maxX - minX); // pivot: room for the month names at the sides
    const H = ring ? Math.round(Math.min(Math.max((maxY - minY) * k + pad * 2 + 10, 200), 380)) : W < 520 ? 220 : 280;
    const k2 = Math.min(k, (H - pad * 2 - 10) / (maxY - minY));
    return { k: k2, H, ox: W / 2 - ((minX + maxX) / 2) * k2, oy: H / 2 - ((minY + maxY) / 2) * k2 - 4 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nW, W, ring, ring ? 0 : yaw, short]);

  const scene = useMemo(() => {
    const z = (v: number) => 0.25 + ((v - lo) / Math.max(hi - lo, 1e-6)) * zTop;
    const items: { d: IxDay; depth: number; faces: { pts: { px: number; py: number }[]; shade: number }[] }[] = [];
    weeks.forEach((w, x) => w.forEach((d, y) => {
      if (!d) return;
      const h = d.v == null ? 0.08 : z(d.v), g = 0.1, x0 = x + g, x1 = x + 1 - g, y0 = y + g, y1 = y + 1 - g;
      const b = [project(x0, y0, 0, yaw), project(x1, y0, 0, yaw), project(x1, y1, 0, yaw), project(x0, y1, 0, yaw)];
      const t = [project(x0, y0, h, yaw), project(x1, y0, h, yaw), project(x1, y1, h, yaw), project(x0, y1, h, yaw)];
      const faces: { pts: { px: number; py: number }[]; shade: number }[] = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, pts = [b[i], b[j], t[j], t[i]];
        const area = pts.reduce((acc, p, k) => { const q = pts[(k + 1) % 4]; return acc + (p.px * q.py - q.px * p.py); }, 0);
        if (area < 0) faces.push({ pts, shade: i % 2 ? 0.72 : 0.84 });
      }
      faces.push({ pts: t, shade: 1 });
      items.push({ d, depth: project(x + 0.5, y + 0.5, 0, yaw).depth, faces });
    }));
    items.sort((a, b) => a.depth - b.depth);
    const base = ring ? { disc: circle(R0 + nRows * RW + 0.35, yaw), hub: circle(R0 - 0.25, yaw, 48) } : null;
    const labels = months.map((m) => {
      // pivot: a month on the far side would sit behind its own bars, so it floats just above the tallest one there
      const ly = ring ? nRows + (short ? 1 / RW : 1.3) : nRows + (short ? 1.4 / RW : 2.4);
      const back = ring && project(m.col + 0.5, ly, 0, yaw).depth < -2;
      const p = project(m.col + 0.5, ly, back ? zTop + 1.1 : 0, yaw); return { label: m.label, x: p.px * frame.k + frame.ox, y: p.py * frame.k + frame.oy + 4 }; });
    return { items, labels, base };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks, months, yaw, lo, hi, frame, ring, colorOf]);
  const P = (p: { px: number; py: number }) => `${(p.px * frame.k + frame.ox).toFixed(1)},${(p.py * frame.k + frame.oy).toFixed(1)}`;
  // the scene follows the hand: a drag (or arrow key) to the right turns the near side to the right
  const turn = (d: number) => setYaw((a) => a + d);
  const deg = Math.round((((yaw % TAU) + TAU) % TAU) * 180 / Math.PI);

  return (
    <div className={`ixv-sky3${ring ? " is-ring" : ""}`} ref={wrap}>
      <svg width={W} height={frame.H} viewBox={`0 0 ${W} ${frame.H}`} role="img" tabIndex={0} aria-label={`${label} in 3D${ring ? ", pivot circle" : ""}, turned ${deg}°`}
        className={dragging ? "is-drag" : undefined}
        onPointerDown={(e) => { try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* synthetic or ended pointer */ } drag.current = { x: e.clientX, yaw, moved: false }; setDragging(true); }}
        onPointerMove={(e) => { const g = drag.current; if (!g) return; if (Math.abs(e.clientX - g.x) > 3) g.moved = true; setYaw(g.yaw - ((e.clientX - g.x) / W) * TAU); }}
        onPointerUp={() => { drag.current = null; setDragging(false); }} onPointerCancel={() => { drag.current = null; setDragging(false); }}
        onDoubleClick={() => setYaw(YAW0)} onMouseLeave={() => setHot(null)}
        onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); turn(TAU / 24); } else if (e.key === "ArrowRight") { e.preventDefault(); turn(-TAU / 24); } else if (e.key === "Home") setYaw(YAW0); }}>
        {scene.base && <>
          <polygon className="ixv-disc" points={scene.base.disc.map(P).join(" ")} />
          <polygon className="ixv-hub" points={scene.base.hub.map(P).join(" ")} />
        </>}
        {scene.items.map((it) => {
          const col = it.d.v == null ? "var(--ixv-nil)" : it.d.est ? `color-mix(in srgb, ${colorOf(it.d.v)} 58%, var(--surface))` : colorOf(it.d.v);
          const cls = `ixv-p${it.d.iso === curIso ? " is-cur" : ""}${hot && hot.iso === it.d.iso ? " is-hot" : ""}`;
          return (
            <g key={it.d.iso} data-day={it.d.iso} className={cls}
              onPointerEnter={() => !drag.current && setHot(it.d)}
              onClick={() => { if (drag.current?.moved) return; setHot(it.d); onPickDay?.(it.d); }}>
              {it.faces.map((f, i) => (
                <polygon key={i} points={f.pts.map(P).join(" ")}
                  style={{ fill: f.shade === 1 ? col : `color-mix(in srgb, ${col} ${Math.round(f.shade * 100)}%, #000)` }} />
              ))}
            </g>
          );
        })}
        {scene.labels.map((l) => <text key={l.label + l.x} x={l.x} y={l.y} className="ixv-sky3-m" textAnchor="middle">{l.label}</text>)}
      </svg>
      <p className="ixv-sky3-hint" aria-live="polite">{hot ? describe(hot) : <>{T("Drag to turn 360° · double-click to reset", "اسحب للتدوير 360° · انقر مرتين للإعادة")}</>}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ the index series in these views */

function describeIndex(ix: FieldIndex) {
  return (d: IxDay) => {
    const cls = classOf(ix, d.v);
    return <><b>{date(d.iso)}</b>{d.v == null ? <span>No clear date</span> : <>
      <span>{d.est ? "Estimated" : "Field average"} <b className="num">{num(d.v)}</b></span>
      {cls && <span>{cls.en}</span>}
      {d.row && <span>Most of the field <b className="num">{num(d.row.band[0])} – {num(d.row.band[1])}</b></span>}
    </>}</>;
  };
}
function useIndexViewProps({ ix, rows, t0, t1, lo, hi, cur, onPick, est = true, color }: ViewProps): DayViewProps {
  // estimated days off: only the clear dates keep a value
  const days = useMemo(() => dailySeries(rows, dataStart(rows, t0), t1).map((d) => (est || !d.est ? d : { ...d, v: null, est: false })), [rows, t0, t1, est]);
  const colorOf = useMemo(() => color ?? ((v: number) => rampColor(v, lo, hi)), [lo, hi, color]);
  return { days, lo, hi, colorOf, describe: describeIndex(ix), curIso: cur ? iso(dayStart(cur.t)) : null,
    onPickDay: (d) => { if (d.row) onPick(d.row.o); }, label: "Index per day" };
}
export function IndexHeatmap(p: ViewProps) { return <DayHeatmap {...useIndexViewProps(p)} />; }
export function IndexSkyline({ ring, ...p }: ViewProps & { ring?: boolean }) { return <DaySkyline {...useIndexViewProps(p)} ring={ring} />; }
