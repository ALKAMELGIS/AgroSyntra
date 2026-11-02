import type { ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

/**
 * One chart language for the whole app (validated with the dataviz palette checks, light and dark):
 * - categorical hues in a fixed order, brand green first; a 7th+ series folds into "Other"
 * - recessive axes (no axis line, muted ticks), solid hairline grid, 2px lines, ≤24px bars with 4px rounded ends
 * - one glass tooltip with a colour key per row; text always in text colours, never the series colour
 */
export const VIZ = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"];
export const vizColor = (i: number) => (i < VIZ.length ? VIZ[i] : "var(--viz-other)");

export const axis = { tick: { fontSize: 11, fill: "var(--text-3)" }, axisLine: false, tickLine: false } as const;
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
export function Donut<T extends Record<string, unknown>>({ data, value, name, fmt, total, totalLabel, height = 240 }: {
  data: T[]; value: keyof T & string; name: keyof T & string; fmt: (v: number) => string; total?: string; totalLabel?: string; height?: number;
}) {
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
              {rows.map((_, i) => <Cell key={i} fill={vizColor(i)} />)}
            </Pie>
            <Tooltip content={<ChartTip fmt={(v) => fmt(v)} />} />
          </PieChart>
        </ResponsiveContainer>
        {total && <div className="viz-donut-center"><b className="num">{total}</b>{totalLabel && <span>{totalLabel}</span>}</div>}
      </div>
      <ChartLegend items={rows.map((r, i) => ({ label: String(r[name]), color: vizColor(i), value: `${Math.round((Number(r[value]) / sum) * 100)}%` }))} />
    </div>
  );
}
