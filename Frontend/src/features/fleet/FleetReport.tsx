import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, ChartTip, cursorBand, grid } from "@/design-system/charts";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { download } from "@/lib/api";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

type RepAsset = {
  id: string; name: string; kind: string; color: string; distance_km: number; moving_h: number; idle_h: number; field_h: number;
  covered_ha: number | null; fuel_used_pct: number | null; implement_width_m: number | null;
  fields: { field_id: string; name: string; hours: number; distance_km: number; covered_ha: number | null; covered_pct: number | null }[];
};
type Report = {
  from: string; to: string; timezone: string;
  totals: { machines: number; distance_km: number; moving_h: number; idle_h: number; field_h: number; covered_ha: number | null };
  assets: RepAsset[];
  fields: { field_id: string; name: string; hours: number; distance_km: number; machines: string[]; covered_ha: number | null; covered_pct: number | null }[];
  days: { date: string; assets: Record<string, { moving_h: number; field_h: number; distance_km: number }> }[];
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const hm = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${m % 60}m`; };
const PRESETS: [string, string, () => [string, string]][] = [
  ["today", "Today", () => [iso(new Date()), iso(new Date())]],
  ["yesterday", "Yesterday", () => [iso(addDays(new Date(), -1)), iso(addDays(new Date(), -1))]],
  ["7d", "7 days", () => [iso(addDays(new Date(), -6)), iso(new Date())]],
  ["month", "This month", () => { const n = new Date(); return [iso(new Date(n.getFullYear(), n.getMonth(), 1)), iso(n)]; }],
];

/** Fleet work report: per machine, per field, per day — exportable to Excel. Rows open the machine on the map. */
export function FleetReport({ onClose, onSelect }: { onClose: () => void; onSelect: (id: string) => void }) {
  const toast = useToast();
  const [preset, setPreset] = useState("7d");
  const [range, setRange] = useState<[string, string]>(PRESETS[2][2]());
  const [busy, setBusy] = useState(false);
  const q = `/fleet/report?from=${range[0]}&to=${range[1]}`;
  const days = Math.round((new Date(range[1]).getTime() - new Date(range[0]).getTime()) / 86_400_000) + 1;
  const rep = useApi<Report>(days >= 1 && days <= 31 ? q : null, [q]);
  const r = rep.data;

  const chart = useMemo(() => (r?.days ?? []).map((d) => ({
    day: new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }),
    ...Object.fromEntries(Object.entries(d.assets).map(([k, v]) => [k, v.field_h || v.moving_h])),
  })), [r]);
  const active = (r?.assets ?? []).filter((a) => a.moving_h + a.field_h > 0);

  const exportXlsx = async () => {
    setBusy(true);
    try { await download(`${q}&format=xlsx`, `fleet-report-${range[0]}-${range[1]}.xlsx`); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Fleet work report" onClose={onClose}
      footer={<><span className="subtle fr-tz">{r ? `Local days · ${r.timezone}` : ""}</span><span className="grow" />
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" icon={<Download size={15} />} loading={busy} disabled={!r?.assets.length} onClick={exportXlsx}>Export Excel</Button></>}>
      <div className="fr">
        <div className="fr-period">
          <div className="nt-seg" role="tablist" aria-label="Period">
            {PRESETS.map(([k, label, fn]) => (
              <button key={k} type="button" role="tab" aria-selected={preset === k} onClick={() => { setPreset(k); setRange(fn()); }}>{label}</button>
            ))}
          </div>
          <label className="fr-dates">
            <input className="input" type="date" value={range[0]} max={range[1]} onChange={(e) => { setPreset(""); setRange([e.target.value, range[1]]); }} aria-label="From" />
            <span>→</span>
            <input className="input" type="date" value={range[1]} min={range[0]} max={iso(new Date())} onChange={(e) => { setPreset(""); setRange([range[0], e.target.value]); }} aria-label="To" />
          </label>
        </div>
        {(days > 31 || days < 1) && <p className="fc-err">Choose a period of up to 31 days</p>}
        {rep.loading && !r && <Spinner />}
        {rep.error && <p className="fc-err">{errorMessage(rep.error)}</p>}
        {r && (
          <>
            <div className="fr-kpis num">
              <div><small>Machines</small><b>{r.totals.machines}</b></div>
              <div><small>Distance</small><b>{num(r.totals.distance_km, 1)} <em>km</em></b></div>
              <div><small>Moving</small><b>{hm(r.totals.moving_h)}</b></div>
              <div><small>In fields</small><b>{hm(r.totals.field_h)}</b></div>
              <div><small>Idle, engine on</small><b className={r.totals.idle_h > r.totals.moving_h * 0.25 ? "fr-warn" : ""}>{hm(r.totals.idle_h)}</b></div>
              <div><small>Area covered</small><b>{r.totals.covered_ha != null ? <>{num(r.totals.covered_ha, 1)} <em>ha</em></> : "—"}</b></div>
            </div>
            {!r.assets.length ? <p className="subtle">No machine positions in this period.</p> : (
              <>
                {chart.length > 1 && (
                  <div className="fr-chart" dir="ltr">
                    <p className="fl-h">Hours per day</p>
                    <ResponsiveContainer width="100%" height={180}>
                      <BarChart data={chart} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                        <CartesianGrid {...grid} />
                        <XAxis dataKey="day" {...axis} />
                        <YAxis {...axis} allowDecimals={false} />
                        <Tooltip cursor={cursorBand} content={<ChartTip fmt={(v) => hm(v)} />} />
                        {active.map((a, i) => <Bar key={a.id} dataKey={a.id} name={a.name} stackId="h" fill={a.color} stroke="var(--surface)" strokeWidth={2} maxBarSize={24} radius={i === active.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />)}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
                <p className="fl-h">Machines</p>
                <div className="fr-table-wrap">
                  <table className="fr-table num">
                    <thead><tr><th>Machine</th><th>Distance</th><th>Moving</th><th>In fields</th><th>Idle</th><th>Covered</th><th>Fuel used</th></tr></thead>
                    <tbody>
                      {r.assets.map((a) => (
                        <tr key={a.id} onClick={() => { onSelect(a.id); onClose(); }} title="Show on the map">
                          <td><i style={{ background: a.color }} /><span data-no-i18n>{a.name}</span></td>
                          <td>{num(a.distance_km, 1)} km</td><td>{hm(a.moving_h)}</td><td>{hm(a.field_h)}</td>
                          <td className={a.idle_h > Math.max(0.5, a.moving_h * 0.25) ? "fr-warn" : ""}>{hm(a.idle_h)}</td>
                          <td>{a.covered_ha != null ? `${num(a.covered_ha, 1)} ha` : a.implement_width_m ? "—" : <span className="subtle" title="Set the implement width to compute it">width?</span>}</td>
                          <td>{a.fuel_used_pct != null ? `${num(a.fuel_used_pct, 0)}%` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {r.fields.length > 0 && (
                  <>
                    <p className="fl-h">Fields</p>
                    <div className="fr-table-wrap">
                      <table className="fr-table num">
                        <thead><tr><th>Field</th><th>Machine hours</th><th>Covered</th><th>Machines</th></tr></thead>
                        <tbody>
                          {r.fields.map((f) => (
                            <tr key={f.field_id} className="is-static">
                              <td data-no-i18n>{f.name}</td><td>{hm(f.hours)}</td>
                              <td>{f.covered_ha != null ? `${num(f.covered_ha, 1)} ha (${num(f.covered_pct ?? 0, 0)}%)` : "—"}</td>
                              <td className="fr-machines" data-no-i18n>{f.machines.join(", ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
