import { useEffect, useRef, type ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

/**
 * One chart language for the whole app (validated with the dataviz palette checks, light and dark):
 * - categorical hues in a fixed order, brand green first; a 7th+ series folds into "Other"
 * - recessive axes (no axis line, muted ticks), solid hairline grid, 2px lines, ≤24px bars with 4px rounded ends
 * - one glass tooltip with a colour key per row; text always in text colours, never the series colour
 */
const VIZ = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"];
const vizColor = (i: number) => (i < VIZ.length ? VIZ[i] : "var(--viz-other)");

/** An axis label drawn as plain SVG text. Recharts' own tick measures every label in the page (a forced layout
    per label, about a second on the field page when the period changes); this one never reads the DOM. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function PlainTick(p: any) {
  const v = p.payload?.value;
  const label = p.tickFormatter ? p.tickFormatter(v, p.index) : v;
  const dy = p.verticalAnchor === "start" ? "0.71em" : p.verticalAnchor === "end" ? "0" : "0.355em";
  return <text x={p.x} y={p.y} dy={dy} textAnchor={p.textAnchor} fontSize={11} fill="var(--text-3)" className="recharts-cartesian-axis-tick-value">{label}</text>;
}
export const axis = { tick: <PlainTick />, axisLine: false, tickLine: false } as const;
/** For axes whose ticks are already chosen (time ticks, nice ticks): every tick shown, nothing measured. */
export const axisFixed = { ...axis, interval: 0 } as const;

/** Draws a chart's lines, areas and bars in from the start edge whenever `key` changes (a new period, index or
    view): one short clip reveal, like the line being traced. Still with prefers-reduced-motion. */
export function useChartReveal<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const raf = requestAnimationFrame(() => {
      const rtl = getComputedStyle(el).direction === "rtl";
      const from = rtl ? "inset(-8px -8px -8px 100%)" : "inset(-8px 100% -8px -8px)";
      el.querySelectorAll(".recharts-line, .recharts-area, .recharts-bar, .recharts-scatter").forEach((g) => {
        g.animate([{ clipPath: from, opacity: 0.4 }, { clipPath: "inset(-8px -8px -8px -8px)", opacity: 1 }],
          { duration: 750, easing: "cubic-bezier(.22,.8,.24,1)" });
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [key]);
  return ref;
}
export const grid = { stroke: "var(--border)", vertical: false } as const;
export const bar = { radius: [4, 4, 0, 0] as [number, number, number, number], maxBarSize: 24 };
export const barH = { radius: [0, 4, 4, 0] as [number, number, number, number], maxBarSize: 20 };
export const line = { strokeWidth: 2, dot: false, activeDot: { r: 5, stroke: "var(--surface)", strokeWidth: 2 }, isAnimationActive: false } as const;
export const cursorLine = { stroke: "var(--border-strong)", strokeWidth: 1 };
export const cursorBand = { fill: "var(--action-hover)" };

type Row = { name?: string | number; value?: unknown; color?: string; dataKey?: unknown; payload?: Record<string, unknown> };

/** Glass tooltip: title, then one row per series with a colour key, name and formatted value. */
export function ChartTip({ active, payload, label, fmt, labelFmt }: {
  active?: boolean; payload?: Row[]; label?: unknown;
  fmt?: (v: number, name: string, row: Row) => ReactNode; labelFmt?: (l: unknown) => ReactNode;
}) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((r) => r.value !== null && r.value !== undefined && !(Array.isArray(r.value) && r.value.some((x) => x == null)));
  if (!rows.length) return null;
  return (
    <div className="viz-tip">
      {label !== undefined && label !== "" && <div className="viz-tip-title">{labelFmt ? labelFmt(label) : String(label)}</div>}
      {rows.map((r, i) => (
        <div key={i} className="viz-tip-row">
          <i style={{ background: r.color ?? (r.payload?.fill as string | undefined) ?? "var(--text-3)" }} />
          <span className="viz-tip-name">{String(r.name ?? r.dataKey ?? "")}</span>
          <b className="num">{Array.isArray(r.value) ? r.value.map((x) => (fmt ? fmt(Number(x), String(r.name), r) : String(x))).reduce((a, b) => <>{a}–{b}</>) : fmt ? fmt(Number(r.value), String(r.name), r) : String(r.value)}</b>
        </div>
      ))}
    </div>
  );
}

/** Legend with a colour key per series (always present for ≥ 2 series). */
export function ChartLegend({ items }: { items: { label: ReactNode; color: string; dashed?: boolean; value?: ReactNode }[] }) {
  return (
    <div className="viz-legend">
      {items.map((it, i) => (
        <span key={i} className="viz-legend-item">
          <i className={it.dashed ? "dash" : ""} style={{ background: it.dashed ? undefined : it.color, borderColor: it.color }} />
          <span>{it.label}</span>{it.value !== undefined && <b className="num">{it.value}</b>}
        </span>
      ))}
    </div>
  );
}

/** Donut for parts of a whole: 2px surface gaps between slices, the total in the middle, legend with values beside. */
export function Donut<T extends Record<string, unknown>>({ data, value, name, fmt, total, totalLabel, height = 240, color }: {
  data: T[]; value: keyof T & string; name: keyof T & string; fmt: (v: number) => string; total?: string; totalLabel?: string; height?: number;
  /** a colour that belongs to the thing (a crop keeps its colour on every page); the palette otherwise */
  color?: (label: string) => string;
}) {
  const fill = (r: T, i: number) => (color && String(r[name]) !== "Other" ? color(String(r[name])) : vizColor(i));
  // more than six parts fold into "Other" so every slice keeps a distinct colour
  const sorted = [...data].sort((a, b) => Number(b[value]) - Number(a[value]));
  const rows = sorted.length > 6
    ? [...sorted.slice(0, 5), { [name]: "Other", [value]: sorted.slice(5).reduce((s, r) => s + Number(r[value]), 0) } as T]
    : sorted;
  const sum = rows.reduce((s, r) => s + Number(r[value]), 0) || 1;
  return (
    <div className="viz-donut">
      <div className="viz-donut-chart" style={{ height }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={rows} dataKey={value} nameKey={name} innerRadius="62%" outerRadius="92%" stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {rows.map((r, i) => <Cell key={i} fill={fill(r, i)} />)}
            </Pie>
            <Tooltip content={<ChartTip fmt={(v) => fmt(v)} />} />
          </PieChart>
        </ResponsiveContainer>
        {total && <div className="viz-donut-center"><b className="num">{total}</b>{totalLabel && <span>{totalLabel}</span>}</div>}
      </div>
      <ChartLegend items={rows.map((r, i) => ({ label: String(r[name]), color: fill(r, i), value: `${Math.round((Number(r[value]) / sum) * 100)}%` }))} />
    </div>
  );
}
