import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "react-router-dom";
import { FileText , BarChart3} from "lucide-react";
import { useState } from "react";
import { Alert, Button, Empty, Spinner, Stat } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { ha, ndviColor, num, titleCase, date } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { SeasonReportModal } from "./SeasonReportModal";
import { VraResults } from "./VraResults";
import "@/features/fleet/fleet.css";

type Overview = {
  fields: number; area_ha: number; crops: { crop: string; fields: number; area_ha: number }[]; operations: Record<string, number>;
  credits_spent_30d: number; usage_30d: { action: string; count: number; credits: number }[];
  field_vigor: { field_id: string; name: string; ndvi: number; date: string; area_ha: number }[]; wallet_balance: number;
};
const PIE = ["#167046", "#4BA876", "#82C59D", "#B3DDC2", "#37403B", "#9CA59F", "#0B3825", "#D8EEDF"];

export default function AnalyticsPage() {
  const o = useApi<Overview>("/analytics/overview");
  const [report, setReport] = useState(false);
  if (o.loading) return <Spinner />;
  if (o.error) return <Alert tone="error">{o.error.message}</Alert>;
  const d = o.data!;
  return (
    <div className="page">
      <PageHeader title="Analytics" icon={<BarChart3 size={22} />} sub="Fields, crops, operations and credits across the organization"
        actions={<Button variant="primary" icon={<FileText size={16} />} onClick={() => setReport(true)}>Season report</Button>} />
      {report && <SeasonReportModal onClose={() => setReport(false)} />}
      <div className="grid grid-4">
        <Stat label="Fields" value={d.fields} />
        <Stat label="Total area" value={ha(d.area_ha, 0)} />
        <Stat label="Operations done" value={d.operations.done ?? 0} hint={`${d.operations.planned ?? 0} planned`} />
        <Stat label="Credits" value={d.wallet_balance} hint={`${d.credits_spent_30d} used in 30 days`} />
      </div>
      <div className="grid grid-2">
        <div className="card">
          <div className="card-head"><h3>Crop structure</h3></div>
          {d.crops.length ? (
            <div style={{ height: 260, marginTop: 16 }}><ResponsiveContainer>
              <PieChart><Pie data={d.crops} dataKey="area_ha" nameKey="crop" innerRadius={60} outerRadius={100} paddingAngle={2}>{d.crops.map((_, i) => <Cell key={i} fill={PIE[i % PIE.length]} />)}</Pie><Tooltip formatter={(v: any) => ha(Number(v))} /></PieChart>
            </ResponsiveContainer></div>
          ) : <div style={{ marginTop: 16 }}><Empty title="No crops assigned" text="Assign crops per season from each field’s menu." /></div>}
          <div className="row wrap">{d.crops.map((c, i) => <span key={c.crop} className="row subtle"><span style={{ width: 10, height: 10, borderRadius: 3, background: PIE[i % PIE.length] }} />{c.crop} · {ha(c.area_ha, 0)}</span>)}</div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Latest NDVI by field</h3></div>
          {d.field_vigor.length ? (
            <div style={{ height: Math.max(220, d.field_vigor.length * 26), marginTop: 16 }}><ResponsiveContainer>
              <BarChart data={d.field_vigor} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid stroke="var(--border)" horizontal={false} />
                <XAxis type="number" domain={[0, 1]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: any) => num(Number(v), 3)} labelFormatter={(l) => String(l)} />
                <Bar dataKey="ndvi" radius={[0, 6, 6, 0]}>{d.field_vigor.map((f) => <Cell key={f.field_id} fill={ndviColor(f.ndvi)} />)}</Bar>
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
          <tbody>{d.field_vigor.slice(0, 8).map((f) => <tr key={f.field_id}><td><Link to={`/fields/${f.field_id}`}>{f.name}</Link></td><td>{ha(f.area_ha)}</td><td className="num"><span className="ndvi-pill" style={{ background: ndviColor(f.ndvi) }}>{num(f.ndvi)}</span></td><td>{date(f.date)}</td></tr>)}</tbody>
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
