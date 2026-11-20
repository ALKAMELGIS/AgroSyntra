import { Clock, Droplets, Gauge, Info, Plus, Repeat, Ruler, Settings2, Timer, Waves } from "lucide-react";
import { currentLang } from "@/lib/i18n";
import { useState } from "react";
import { DateInput, todayYmd } from "@/design-system/DatePicker";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, bar, ChartLegend, ChartTip, cursorBand, cursorLine, grid, line } from "@/design-system/charts";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { RootZone } from "./RootZone";

type Day = { date: string; et0: number; etc: number; rain: number; eff_rain: number; irrigation: number; depletion: number; soil_water_pct: number; forecast: boolean; estimated?: boolean };
type Cfg = { system: string; efficiency: number; flow_m3h: number | null; pivot_mm_at_100: number | null; root_depth_m: number; depletion_p: number; awc_mm_m: number;
  kc_override: number | null; crop: string; kc_mid: number };
type Plan = {
  today: string; config: Cfg; kc: number; kc_source: string;
  soil: { taw_mm: number; raw_mm: number; depletion_mm: number; soil_water_pct: number | null; start_assumption: string };
  status: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; next_irrigation: string | null;
  week: { etc_mm: number; eff_rain_mm: number; refill_mm: number; net_mm: number; gross_mm: number; volume_m3: number; pump_hours: number | null; days: number };
  schedule: { type: "pivot" | "daily"; passes?: number; net_mm_per_pass?: number; gross_mm_per_pass?: number; speed_pct?: number; hours_per_pass?: number;
    gross_mm_per_day?: number; m3_per_day?: number; hours_per_day?: number };
  history: Day[]; forecast: Day[];
};

const STATUS: Record<Plan["status"], { label: string; tone: string }> = {
  ok: { label: "Soil water OK", tone: "ok" },
  irrigate_soon: { label: "Irrigate soon", tone: "soon" },
  irrigate_now: { label: "Irrigate now", tone: "now" },
  stress: { label: "Water stress", tone: "stress" },
};
const SYSTEMS = [["drip", "Drip"], ["pivot", "Centre pivot"], ["sprinkler", "Sprinkler"], ["flood", "Flood / basin"], ["furrow", "Furrow"], ["bubbler", "Bubbler (palms)"]];

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const ltr = (x: string) => `\u2066${x}\u2069`;

/** Water to apply with a bar of where it goes (crop use not covered by rain, soil refill, application losses),
 *  then one line for the pivot or the daily schedule with its buttons. */
function IrrigationSummary({ p, canLog, canSet, onLog, onSettings }: { p: Plan; canLog: boolean; canSet: boolean; onLog: () => void; onSettings: () => void }) {
  const w = p.week, s = p.schedule;
  const crop = Math.max(w.etc_mm - w.eff_rain_mm, 0), losses = Math.max(w.gross_mm - w.net_mm, 0), rain = Math.min(w.eff_rain_mm, w.etc_mm);
  const parts = [
    { k: "rain", v: rain, label: L("Covered by rain", "يغطيه المطر"), c: "var(--ir-rain)" },
    { k: "crop", v: crop, label: L("Crop use", "استهلاك المحصول"), c: "var(--ir-crop)" },
    { k: "refill", v: w.refill_mm, label: L("Refill soil", "تعويض التربة"), c: "var(--ir-refill)" },
    { k: "loss", v: losses, label: L("Losses", "الفاقد"), c: "var(--ir-loss)" },
  ];
  const sys = SYSTEMS.find(([k]) => k === p.config.system)?.[1] ?? p.config.system;
  const need = (t: string) => <em className="ir-need">{t}</em>;
  return (
    <section className="ir-sum">
      <div className="ir-hero">
        <div className="ir-big">
          <div className="ir-big-n"><Droplets size={18} aria-hidden /><b className="num">{num(w.gross_mm, 0)}</b><span>{L("mm", "مم")}</span></div>
          <p data-no-i18n>{L(`to apply in the next ${w.days} days`, `للري في الأيام الـ${ltr(String(w.days))} القادمة`)}</p>
          <p className="ir-big-sub" data-no-i18n><span className="num">{ltr(`${num(w.volume_m3, 0)} m³`)}</span>{w.pump_hours != null ? <> · <span className="num">{ltr(num(w.pump_hours, 1))}</span> {L("pump hours", "ساعة ضخ")}</> : null} · Kc <span className="num">{num(p.kc, 2)}</span></p>
        </div>
        <div className="ir-bal">
          <div className="ir-bal-bar" role="img" aria-label={parts.filter((x) => x.v > 0).map((x) => `${x.label} ${num(x.v, 0)} mm`).join(", ")}>
            {parts.filter((x) => x.v > 0).map((x) => <i key={x.k} className={`ir-seg ir-seg--${x.k}`} style={{ flexGrow: x.v, background: x.c }} />)}
          </div>
          <ul className="ir-bal-key" data-no-i18n>
            {parts.map((x) => (
              <li key={x.k} className={x.v > 0 ? undefined : "is-zero"}>
                <i className={`ir-seg--${x.k}`} style={{ background: x.c }} aria-hidden />
                <b className="num">{ltr(num(x.v, 0))}<small>{L("mm", "مم")}</small></b>
                <span>{x.label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="ir-line">
        <div className="ir-m ir-m--name">{s.type === "pivot" ? <Gauge size={16} aria-hidden /> : <Timer size={16} aria-hidden />}
          <div><b>{s.type === "pivot" ? L("Pivot", "المحور") : sys}</b><small>{s.type === "pivot" ? L("this week", "هذا الأسبوع") : L("every day", "يومياً")}</small></div></div>
        {s.type === "pivot" ? (<>
          <div className="ir-m"><Repeat size={16} aria-hidden /><div><small>{L("Passes", "الدورات")}</small><b className="num">{s.passes ?? 0}</b></div></div>
          <div className="ir-m"><Ruler size={16} aria-hidden /><div><small>{L("Depth / pass", "العمق / دورة")}</small><b className="num">{num(s.gross_mm_per_pass, 1)}<em>mm</em></b></div></div>
          <div className="ir-m"><Gauge size={16} aria-hidden /><div><small>{L("Speed", "السرعة")}</small><b className="num">{s.speed_pct != null ? `${num(s.speed_pct, 0)}%` : "—"}</b>{s.speed_pct == null && need(L("set mm at 100 %", "حدد مم عند 100٪"))}</div></div>
          <div className="ir-m"><Clock size={16} aria-hidden /><div><small>{L("Hours / pass", "ساعات / دورة")}</small><b className="num">{s.hours_per_pass != null ? num(s.hours_per_pass, 1) : "—"}</b>{s.hours_per_pass == null && need(L("set the pump flow", "حدد تدفق المضخة"))}</div></div>
        </>) : (<>
          <div className="ir-m"><Droplets size={16} aria-hidden /><div><small>{L("Per day", "يومياً")}</small><b className="num">{num(s.gross_mm_per_day, 1)}<em>mm</em></b></div></div>
          <div className="ir-m"><Waves size={16} aria-hidden /><div><small>{L("Volume / day", "الحجم / يوم")}</small><b className="num">{num(s.m3_per_day, 0)}<em>m³</em></b></div></div>
          <div className="ir-m"><Clock size={16} aria-hidden /><div><small>{L("Pump time / day", "زمن الضخ / يوم")}</small><b className="num">{s.hours_per_day != null ? `${Math.floor(s.hours_per_day)} h ${Math.round((s.hours_per_day % 1) * 60)} min` : "—"}</b>{s.hours_per_day == null && need(L("set the pump flow", "حدد تدفق المضخة"))}</div></div>
          <div className="ir-m"><Settings2 size={16} aria-hidden /><div><small>{L("Efficiency", "الكفاءة")}</small><b className="num">{num(p.config.efficiency * 100, 0)}%</b></div></div>
        </>)}
        <div className="ir-m ir-m--act">
          {canLog && <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={onLog}>{L("Log irrigation", "تسجيل ري")}</Button>}
          {canSet && <button type="button" className="ir-icon" aria-label="Irrigation settings" title="Irrigation settings" onClick={onSettings}><Settings2 size={16} /></button>}
        </div>
      </div>
    </section>
  );
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });

export function IrrigationPage({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  if (plan.loading) return <Spinner />;
  if (plan.error || !plan.data) {
    return (
      <div className="ir-empty">
        <Droplets size={26} />
        <b>Irrigation plan unavailable</b>
        <p>{plan.error?.message ?? "No weather data for this field."} The plan needs the weather forecast (ET0) for the field location.</p>
        <Button onClick={() => plan.reload()}>Try again</Button>
      </div>
    );
  }
  const p = plan.data;
  const st = STATUS[p.status];
  const advice = p.status === "ok" || p.status === "irrigate_soon"
    ? (p.next_irrigation ? `Next irrigation ${p.next_irrigation === p.today ? "today" : fmtDay(p.next_irrigation)}` : "No irrigation needed this week")
    : "Refill the root zone now";
  const rawLine = Math.round(100 * (1 - p.soil.raw_mm / p.soil.taw_mm));
  const chart = [...p.history.slice(-7), ...p.forecast].map((d) => ({ ...d, label: fmtDay(d.date), rainBar: d.eff_rain || null, irrBar: d.irrigation || null }));
  const s = p.schedule;
  return (
    <div className="ir">
      <RootZone days={[...p.history.slice(-7), ...p.forecast]} today={p.today} tawMm={p.soil.taw_mm} rawMm={p.soil.raw_mm} rootDepthM={p.config.root_depth_m}
        soil={field.soil_type} crop={p.config.crop} seed={field.id} todayNote={{ label: st.label, tone: st.tone, text: advice }} />
      <IrrigationSummary p={p} canLog={can("operations:write")} canSet={can("fields:write")} onLog={() => setLogOpen(true)} onSettings={() => setCfgOpen(true)} />

      <div className="ir-card">
        <div className="ir-title"><b><Waves size={15} /> Water balance</b><small>last 7 days · next {p.forecast.length} days (forecast)</small></div>
        {/* one measure per chart: water flows in mm above, the soil water it leaves (%) below, on the same days */}
        <div className="ir-chart">
          <ResponsiveContainer width="100%" height={200}>
            <ComposedChart data={chart} margin={{ top: 8, right: 8, left: -8, bottom: 0 }} barGap={2}>
              <CartesianGrid {...grid} />
              <XAxis dataKey="label" {...axis} interval={0} hide />
              <YAxis {...axis} unit=" mm" width={56} />
              <Tooltip cursor={cursorBand} content={<ChartTip fmt={(v) => `${num(v, 1)} mm`} />} />
              <ReferenceLine x={chart.find((d) => d.forecast)?.label} stroke="var(--text-3)" strokeDasharray="3 3" label={{ value: "today", fontSize: 10, fill: "var(--text-3)", position: "insideTopLeft" }} />
              <Bar dataKey="etc" name="Crop water use" fill="var(--viz-3)" {...bar} maxBarSize={12} isAnimationActive={false} />
              <Bar dataKey="rainBar" name="Effective rain" fill="var(--viz-2)" {...bar} maxBarSize={12} isAnimationActive={false} />
              <Bar dataKey="irrBar" name="Irrigation (net)" fill="var(--viz-1)" {...bar} maxBarSize={12} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
          <ResponsiveContainer width="100%" height={130}>
            <ComposedChart data={chart} margin={{ top: 14, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid {...grid} />
              <XAxis dataKey="label" {...axis} interval={0} scale="band" />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} {...axis} unit="%" width={56} />
              <Tooltip cursor={cursorLine} content={<ChartTip fmt={(v) => `${num(v, 0)}%`} />} />
              <ReferenceLine x={chart.find((d) => d.forecast)?.label} stroke="var(--text-3)" strokeDasharray="3 3" />
              <ReferenceLine y={rawLine} stroke="var(--c-danger, #D92D20)" strokeDasharray="4 3" />
              <Line dataKey="soil_water_pct" name="Soil water" stroke="var(--text)" {...line} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <ChartLegend items={[{ label: "Crop water use", color: "var(--viz-3)" }, { label: "Rain", color: "var(--viz-2)" }, { label: "Irrigation", color: "var(--viz-1)" },
          { label: "Soil water", color: "var(--text)" }, { label: "Irrigate below", color: "var(--c-danger, #D92D20)", dashed: true }]} />
        <div className="table-wrap">
          <table className="table ir-table">
            <thead><tr><th>Day</th><th className="num">ET0</th><th className="num">Crop use</th><th className="num">Rain</th><th className="num">Soil water</th></tr></thead>
            <tbody>
              {p.forecast.map((d) => (
                <tr key={d.date} className={d.depletion >= p.soil.raw_mm ? "is-low" : ""}>
                  <td>{fmtDay(d.date)}</td><td className="num">{num(d.et0, 1)}</td><td className="num">{num(d.etc, 1)}</td>
                  <td className="num">{d.rain ? num(d.rain, 1) : "—"}</td><td className="num"><b>{num(d.soil_water_pct, 0)}%</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="ir-note"><Info size={13} /> Kc: {p.kc_source}. Soil holds {num(p.soil.taw_mm, 0)} mm in the root zone ({num(p.config.awc_mm_m, 0)} mm/m × {num(p.config.root_depth_m, 1)} m);
        irrigate before {num(p.soil.raw_mm, 0)} mm are used. Start: {p.soil.start_assumption}. Log every irrigation to keep the balance accurate.</p>

      {cfgOpen && <ConfigModal field={field} cfg={p.config} onClose={() => setCfgOpen(false)} onSaved={() => { setCfgOpen(false); plan.reload(); }} />}
      {logOpen && <LogModal field={field} hasFlow={!!p.config.flow_m3h} suggestMm={Math.round(s.type === "pivot" ? (s.gross_mm_per_pass ?? 0) : (s.gross_mm_per_day ?? 0))}
        onClose={() => setLogOpen(false)} onSaved={() => { setLogOpen(false); plan.reload(); }} />}
    </div>
  );
}

function ConfigModal({ field, cfg, onClose, onSaved }: { field: FieldT; cfg: Cfg; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ system: cfg.system, efficiency: cfg.efficiency, flow_m3h: cfg.flow_m3h ?? "", pivot_mm_at_100: cfg.pivot_mm_at_100 ?? "",
    root_depth_m: cfg.root_depth_m, awc_mm_m: cfg.awc_mm_m, depletion_p: cfg.depletion_p, kc_override: cfg.kc_override ?? "" });
  const [busy, setBusy] = useState(false);
  const n = (x: unknown) => (x === "" || x == null ? null : Number(x));
  const save = async () => {
    setBusy(true);
    try {
      await api(`/fields/${field.id}/irrigation/config`, { method: "PUT", body: { system: v.system, efficiency: n(v.efficiency), flow_m3h: n(v.flow_m3h),
        pivot_mm_at_100: n(v.pivot_mm_at_100), root_depth_m: n(v.root_depth_m), awc_mm_m: n(v.awc_mm_m), depletion_p: n(v.depletion_p), kc_override: n(v.kc_override) } });
      onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const inp = (k: keyof typeof v, label: string, unit: string, step: number, hint?: string) => (
    <label className="ir-f"><span>{label}</span>
      <span className="als-in"><input className="input num" type="number" step={step} value={String(v[k] ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder="—" /><em>{unit}</em></span>
      {hint && <small>{hint}</small>}
    </label>
  );
  return (
    <Modal title="Irrigation settings" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save</Button></>}>
      <div className="ir-form">
        <label className="ir-f ir-f--wide"><span>System</span>
          <select className="select" value={v.system} onChange={(e) => setV({ ...v, system: e.target.value })}>
            {SYSTEMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {inp("efficiency", "Efficiency", "0–1", 0.05, "Share of pumped water the crop can use")}
        {inp("flow_m3h", "Pump flow", "m³/h", 1, "Gives pump hours")}
        {v.system === "pivot" && inp("pivot_mm_at_100", "Pivot depth at 100 % speed", "mm", 0.5, "Gives the speed setting")}
        {inp("root_depth_m", "Root depth", "m", 0.1)}
        {inp("awc_mm_m", "Soil available water", "mm/m", 5, "Sand 60 · sandy loam 110 · loam 150")}
        {inp("depletion_p", "Allowed depletion", "0–1", 0.05, "Irrigate when this share is used")}
        {inp("kc_override", "Crop coefficient (optional)", "Kc", 0.05, "Empty = from NDVI")}
      </div>
    </Modal>
  );
}

function LogModal({ field, hasFlow, suggestMm, onClose, onSaved }: { field: FieldT; hasFlow: boolean; suggestMm: number; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [d, setD] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState(String(suggestMm || ""));
  const [unit, setUnit] = useState<"mm" | "m3" | "hours">("mm");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api(`/fields/${field.id}/irrigation/log`, { body: { date: d, amount: Number(amount), unit } }); onSaved(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Log irrigation" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!(Number(amount) > 0)} onClick={save}>Save</Button></>}>
      <div className="ir-form">
        <div className="ir-f"><span>Date</span><DateInput value={d} max={todayYmd()} onChange={setD} clearable={false} aria-label="Date" /></div>
        <label className="ir-f"><span>Amount applied</span>
          <span className="als-in"><input className="input num" type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <select className="select" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} style={{ width: 96 }}>
              <option value="mm">mm</option><option value="m3">m³</option>{hasFlow && <option value="hours">hours</option>}
            </select>
          </span>
          <small>{date(d)} · {field.name}</small>
        </label>
      </div>
    </Modal>
  );
}
