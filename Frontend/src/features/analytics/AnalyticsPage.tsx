import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, barH, ChartTip, cursorBand, Donut, grid } from "@/design-system/charts";
import { Link } from "react-router-dom";
import { FileText , BarChart3, CalendarRange } from "lucide-react";
import { useState } from "react";
import { Alert, Button, Empty, Skeleton, Stat } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { ha, ndviColor, ndviInk, num, titleCase, date } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { SeasonReportModal } from "./SeasonReportModal";
import { FarmMonthModal } from "./FarmMonthModal";
import { VraResults } from "./VraResults";
import { cropColor } from "@/features/fields/crops";
import "@/features/fleet/fleet.css";

type Overview = {
  fields: number; area_ha: number; crops: { crop: string; fields: number; area_ha: number }[]; season?: { id: string; name: string } | null; operations: Record<string, number>;
  credits_spent_30d: number; usage_30d: { action: string; count: number; credits: number }[];
  field_vigor: { field_id: string; name: string; ndvi: number; date: string; area_ha: number }[]; wallet_balance: number;
};

export default function AnalyticsPage() {
  const o = useApi<Overview>("/analytics/overview");
  const [report, setReport] = useState(false);
  const [month, setMonth] = useState(false);
  if (o.loading) return <Skeleton kind="page" />;
  if (o.error) return <Alert tone="error">{o.error.message}</Alert>;
  const d = o.data!;
  return (
    <div className="page">
      <PageHeader title="Analytics" icon={<BarChart3 size={22} />} sub="Fields, crops, operations and credits across the organization"
        actions={<div className="row" style={{ gap: 8 }}>
          <Button icon={<CalendarRange size={16} />} disabled={!d.fields} onClick={() => setMonth(true)}>Farm month</Button>
          <Button variant="primary" icon={<FileText size={16} />} disabled={!d.fields} title={d.fields ? undefined : "Add a field first"} onClick={() => setReport(true)}>Season report</Button></div>} />
      {month && <FarmMonthModal onClose={() => setMonth(false)} />}
      {report && <SeasonReportModal onClose={() => setReport(false)} />}
      <div className="grid grid-4">
        <Stat label="Fields" value={d.fields} />
        <Stat label="Total area" value={ha(d.area_ha, 0)} />
        <Stat label="Operations done" value={d.operations.done ?? 0} hint={`${d.operations.planned ?? 0} planned`} />
        <Stat label="Credits" value={d.wallet_balance} hint={`${d.credits_spent_30d} used in 30 days`} />
      </div>
      <div className="grid grid-2">
        <div className="card">
          <div className="card-head"><h3>Crop structure</h3>{d.season && <span className="subtle" data-no-i18n>{d.season.name}</span>}</div>
          {d.crops.length ? (
            <div style={{ marginTop: 16 }}>
              <Donut data={d.crops} value="area_ha" name="crop" fmt={(v) => ha(v, 0)} total={ha(d.crops.reduce((s, c) => s + c.area_ha, 0), 0)} totalLabel="cropped" color={cropColor} />
            </div>
          ) : <div style={{ marginTop: 16 }}><Empty title="No crops assigned" text="Assign crops per season from each field’s menu." /></div>}
        </div>
        <div className="card">
          <div className="card-head"><h3>Latest NDVI by field</h3></div>
          {d.field_vigor.length ? (
            <div style={{ height: Math.max(220, d.field_vigor.length * 26), marginTop: 16 }}><ResponsiveContainer>
              <BarChart data={d.field_vigor} layout="vertical" margin={{ left: 4, right: 36 }}>
                <CartesianGrid {...grid} vertical horizontal={false} />
                <XAxis type="number" domain={[0, 1]} ticks={[0, 0.25, 0.5, 0.75, 1]} {...axis} />
                <YAxis type="category" dataKey="name" width={96} {...axis} tick={{ fontSize: 12, fill: "var(--text-2)" }} />
                <Tooltip cursor={cursorBand} content={<ChartTip fmt={(v) => num(v, 2)} />} />
                <Bar dataKey="ndvi" name="NDVI" {...barH} isAnimationActive={false}>
                  {d.field_vigor.map((f) => <Cell key={f.field_id} fill={ndviColor(f.ndvi)} stroke="var(--text)" strokeOpacity={0.14} strokeWidth={1} />)}
                  <LabelList dataKey="ndvi" position="right" formatter={(v: number) => num(v, 2)} style={{ fontSize: 11, fill: "var(--text-2)", fontWeight: 600 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer></div>
          ) : <div style={{ marginTop: 16 }}><Empty title="No vegetation data" text="Run an NDVI analysis on your fields." /></div>}
        </div>
      </div>
      <VraResults />
      <div className="card">
        <div className="card-head"><h3>Weakest fields — scout first</h3></div>
        <div className="table-wrap" style={{ marginTop: 12 }}><table className="table">
          <thead><tr><th>Field</th><th>Area</th><th>NDVI</th><th>Observed</th></tr></thead>
          <tbody>{d.field_vigor.slice(0, 8).map((f) => <tr key={f.field_id}><td><Link to={`/fields/${f.field_id}`}>{f.name}</Link></td><td>{ha(f.area_ha)}</td><td className="num"><span className="ndvi-pill" style={{ background: ndviColor(f.ndvi), color: ndviInk(f.ndvi) }}>{num(f.ndvi)}</span></td><td>{date(f.date)}</td></tr>)}</tbody>
        </table></div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Usage · last 30 days</h3></div>
        <div className="table-wrap" style={{ marginTop: 12 }}><table className="table">
          <thead><tr><th>Action</th><th>Runs</th><th>Credits</th></tr></thead>
          <tbody>{d.usage_30d.map((u) => <tr key={u.action}><td>{titleCase(u.action)}</td><td>{u.count}</td><td>{u.credits}</td></tr>)}</tbody>
        </table></div>
      </div>
    </div>
  );
}
