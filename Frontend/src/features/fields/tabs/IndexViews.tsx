import { useEffect, useMemo, useRef, useState } from "react";
import { date, num } from "@/lib/format";
import type { Observation } from "@/lib/api";
import { classOf, type FieldIndex } from "../indices";
import type { IxRow } from "./FieldCharts";

/* The two calendar readings of the index series, as in the map's Time series panel (Layer index ▸ AOI):
   - Heatmap: one square per day, weeks as columns, Monday first. A clear Sentinel-2 date is a full colour square;
     the days between two clear dates are estimated (straight line between them) and drawn lighter.
   - 3D skyline: the same calendar as prisms whose height is the value; drag to turn, double-click to reset.
   Colours: a contrast ramp from the period's lowest to its highest value, the same in both views. */

const DAY = 864e5;
const RAMP = ["#C9372C", "#F08A4B", "#F6D77A", "#A8D27A", "#3E9A5C", "#1F6B45"];

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Colour of a value on the contrast ramp between lo and hi. */
export function rampColor(v: number, lo: number, hi: number): string {
  const t = Math.max(0, Math.min(1, (v - lo) / Math.max(hi - lo, 1e-6))) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(t)), f = t - i;
  const [a, b] = [hex(RAMP[i]), hex(RAMP[i + 1])];
  return `rgb(${a.map((x, k) => Math.round(x + (b[k] - x) * f)).join(",")})`;
}
export const rampCss = `linear-gradient(90deg, ${RAMP.join(", ")})`;

export type IxDay = { t: number; iso: string; v: number | null; est: boolean; row: IxRow | null };

const iso = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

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
    if (m !== last) { if (months.length && c - months[months.length - 1].col < 3) months.pop(); months.push({ col: c, label: new Date(d.t).toLocaleDateString(undefined, { month: "short" }) }); last = m; }
  });
  return { weeks, months };
}

type ViewProps = { ix: FieldIndex; rows: IxRow[]; t0: number; t1: number; lo: number; hi: number; cur: IxRow | null; onPick: (o: Observation) => void };

function DayTip({ ix, d }: { ix: FieldIndex; d: IxDay }) {
  const cls = classOf(ix, d.v);
  return (
    <div className="viz-tip">
      <div className="viz-tip-title">{date(d.iso)}</div>
      {d.v == null ? <div className="viz-tip-hint">No clear date</div> : <>
        <div className="viz-tip-row"><i style={{ background: "transparent" }} /><span className="viz-tip-name">{d.est ? "Estimated" : "Field average"}</span><b className="num">{num(d.v)}</b></div>
        {cls && <div className="viz-tip-row"><i style={{ background: "transparent" }} /><span className="viz-tip-name">Class</span><b>{cls.en}</b></div>}
        {d.row && <div className="viz-tip-row"><i style={{ background: "transparent" }} /><span className="viz-tip-name">Most of the field</span><b className="num">{num(d.row.band[0])} – {num(d.row.band[1])}</b></div>}
        <div className="viz-tip-hint">{d.est ? "Between two clear dates" : "Click to show this date on the map"}</div>
      </>}
    </div>
  );
}

/* ------------------------------------------------------------------ heatmap: a calendar of days */

export function IndexHeatmap({ ix, rows, t0, t1, lo, hi, cur, onPick }: ViewProps) {
  const days = useMemo(() => dailySeries(rows, t0, t1), [rows, t0, t1]);
  const { weeks, months } = useMemo(() => calendar(days), [days]);
  const [tip, setTip] = useState<{ d: IxDay; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const curIso = cur ? iso(dayStart(cur.t)) : null;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth; }, [weeks.length]); // phones: open on the latest weeks
  return (
    <div className="ixv-cal" ref={box} onMouseLeave={() => setTip(null)}>
      <div className="ixv-cal-scroll" ref={scroller} onScroll={() => setTip(null)}>
      <div className="ixv-cal-grid" role="grid" aria-label="Index per day" style={{ gridTemplateColumns: `auto repeat(${weeks.length}, minmax(var(--ixv-cell-min), 1fr))` }}>
        {months.map((m) => <span key={m.col} className="ixv-cal-m" style={{ gridColumn: `${m.col + 2} / span 3` }}>{m.label}</span>)}
        {["Mon", "Wed", "Fri"].map((d, k) => <span key={d} className="ixv-cal-wd" style={{ gridRow: 2 + 2 * k }}>{d}</span>)}
        {weeks.map((w, c) => w.map((d, r) => (
          <span key={`${c}-${r}`} role="gridcell"
            className={`ixv-cal-cell${!d ? " is-pad" : d.v == null ? " is-nil" : d.est ? " is-est" : ""}${d && d.iso === curIso ? " is-cur" : ""}`}
            style={{ gridColumn: c + 2, gridRow: r + 2, ["--ink" as string]: d?.v != null ? rampColor(d.v, lo, hi) : undefined }}
            aria-label={d ? `${date(d.iso)}: ${d.v == null ? "no clear date" : `${num(d.v)}${d.est ? " estimated" : ""}`}` : undefined}
            onMouseEnter={d ? (e) => { const a = e.currentTarget.getBoundingClientRect(), b = box.current!.getBoundingClientRect(); setTip({ d, x: a.left - b.left + a.width / 2, y: a.top - b.top }); } : undefined}
            onClick={d?.row ? () => onPick(d.row!.o) : undefined} />
        )))}
      </div>
      </div>
      {tip && <div className="ixv-cal-tip" style={{ left: tip.x, top: tip.y }}><DayTip ix={ix} d={tip.d} /></div>}
    </div>
  );
}

/* ------------------------------------------------------------------ 3D skyline of the same calendar */

const YAW0 = 0;

export function IndexSkyline({ ix, rows, t0, t1, lo, hi, cur, onPick }: ViewProps) {
  const days = useMemo(() => dailySeries(rows, t0, t1), [rows, t0, t1]);
  const { weeks, months } = useMemo(() => calendar(days), [days]);
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 520 ? 240 : 290;
  const [yaw, setYaw] = useState(YAW0);
  const drag = useRef<{ x: number; yaw: number } | null>(null);
  const [hot, setHot] = useState<{ d: IxDay; x: number; y: number } | null>(null);
  const curIso = cur ? iso(dayStart(cur.t)) : null;

  const scene = useMemo(() => {
    const nW = weeks.length, cx = nW / 2, cy = 3.5;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const zMax = 6; // height of the highest prism, in cell units
    const raw = (x: number, y: number, z: number) => {
      const X = (x - cx) * c - (y - cy) * s, Y = (x - cx) * s + (y - cy) * c;
      return { px: (X - Y) * 0.866, py: (X + Y) * 0.5 - z, depth: X + Y };
    };
    const z = (v: number) => 0.25 + ((v - lo) / Math.max(hi - lo, 1e-6)) * zMax;
    const items: { d: IxDay; depth: number; faces: { pts: { px: number; py: number }[]; shade: number }[]; top: { px: number; py: number } }[] = [];
    weeks.forEach((w, x) => w.forEach((d, y) => {
      if (!d) return;
      const h = d.v == null ? 0.08 : z(d.v), g = 0.1, x0 = x + g, x1 = x + 1 - g, y0 = y + g, y1 = y + 1 - g;
      const b = [raw(x0, y0, 0), raw(x1, y0, 0), raw(x1, y1, 0), raw(x0, y1, 0)];
      const t = [raw(x0, y0, h), raw(x1, y0, h), raw(x1, y1, h), raw(x0, y1, h)];
      const faces: { pts: { px: number; py: number }[]; shade: number }[] = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, pts = [b[i], b[j], t[j], t[i]];
        const area = pts.reduce((acc, p, k) => { const q = pts[(k + 1) % 4]; return acc + (p.px * q.py - q.px * p.py); }, 0);
        if (area < 0) faces.push({ pts, shade: i % 2 ? 0.72 : 0.84 });
      }
      faces.push({ pts: t, shade: 1 });
      items.push({ d, depth: raw(x + 0.5, y + 0.5, 0).depth, faces, top: raw(x + 0.5, y + 0.5, h) });
    }));
    items.sort((a, b) => a.depth - b.depth);
    // fit to the box
    const all = items.flatMap((it) => it.faces.flatMap((f) => f.pts));
    const minX = Math.min(...all.map((p) => p.px)), maxX = Math.max(...all.map((p) => p.px));
    const minY = Math.min(...all.map((p) => p.py)), maxY = Math.max(...all.map((p) => p.py));
    const k = Math.min((W - 24) / Math.max(1, maxX - minX), (H - 40) / Math.max(1, maxY - minY));
    const ox = (W - (maxX - minX) * k) / 2 - minX * k, oy = (H - 22 - (maxY - minY) * k) / 2 - minY * k + 4;
    const P = (p: { px: number; py: number }) => `${(p.px * k + ox).toFixed(1)},${(p.py * k + oy).toFixed(1)}`;
    const labels = months.map((m) => { const p = raw(m.col + 0.5, 7.6, 0); return { label: m.label, x: p.px * k + ox, y: p.py * k + oy + 12 }; });
    return { items, P, labels, k, ox, oy };
  }, [weeks, months, yaw, lo, hi, W, H]);

  return (
    <div className="ixv-sky3" ref={wrap}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Index per day in 3D" className={drag.current ? "is-drag" : undefined}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, yaw }; }}
        onPointerMove={(e) => { if (drag.current) setYaw(drag.current.yaw + (e.clientX - drag.current.x) * 0.008); }}
        onPointerUp={() => { drag.current = null; }} onDoubleClick={() => setYaw(YAW0)} onMouseLeave={() => setHot(null)}>
        {scene.items.map((it) => {
          const col = it.d.v == null ? "var(--ixv-nil)" : it.d.est ? `color-mix(in srgb, ${rampColor(it.d.v, lo, hi)} 58%, var(--surface))` : rampColor(it.d.v, lo, hi);
          const cls = `ixv-p${it.d.est ? " is-est" : ""}${it.d.iso === curIso ? " is-cur" : ""}`;
          return (
            <g key={it.d.iso} className={cls}
              onPointerEnter={() => !drag.current && setHot({ d: it.d, x: it.top.px * scene.k + scene.ox, y: it.top.py * scene.k + scene.oy })}
              onClick={() => it.d.row && onPick(it.d.row.o)}>
              {it.faces.map((f, i) => (
                <polygon key={i} points={f.pts.map(scene.P).join(" ")}
                  style={{ fill: f.shade === 1 ? col : `color-mix(in srgb, ${col} ${Math.round(f.shade * 100)}%, #000)` }} />
              ))}
            </g>
          );
        })}
        {scene.labels.map((l) => <text key={l.label + l.x} x={l.x} y={l.y} className="ixv-sky3-m" textAnchor="middle">{l.label}</text>)}
      </svg>
      {hot && <div className="ixv-cal-tip" style={{ left: hot.x, top: hot.y }}><DayTip ix={ix} d={hot.d} /></div>}
      <span className="ixv-sky3-hint">Drag to turn · double-click to reset</span>
    </div>
  );
}
