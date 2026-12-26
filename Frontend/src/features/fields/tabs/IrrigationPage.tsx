import { ChartColumn, Clock, Droplets, Gauge, Info, Plus, Repeat, Ruler, Settings2, Timer, Waves } from "lucide-react";
import { SubTabs, useSubTab } from "./SubTabs";
import { currentLang } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useCardView, ViewSwitch } from "./FieldCharts";
import { type IxDay } from "./IndexViews";
import { DateInput, todayYmd } from "@/design-system/DatePicker";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { RootZone } from "./RootZone";
import { mapLayerForIndex, useWorkspace } from "../workspace";
import type { FieldIndex } from "../indices";
/** the water indices offered on the irrigation page: leaf water, water stress, water on the surface */
const WATER_IX: FieldIndex[] = ["ndmi", "msi", "mndwi"];
import { WaterPivot } from "./WaterPivot";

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

/** Water balance: one column per day, the bar on top and that day's numbers under it, so the chart is the table. */

function WaterBalance({ days, today, line }: { days: Day[]; today: string; line: number }) {
  const ar = currentLang() === "ar";
  const loc = ar ? "ar" : "en";
  // two honest views of 14 days: soil water as a line against the irrigation line (default), or the day columns with
  // their numbers; calendar, 3D and ring views distort or leave a short series mostly empty
  const [stored, setView] = useCardView("waterbalance", "line");
  const view = stored === "table" ? "table" : "line";
  const byIso = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const describe = (c: IxDay) => { const d = byIso.get(c.iso); return <><b>{date(c.iso)}</b>{c.iso === today ? <span>{L("Today", "اليوم")}</span> : d?.forecast ? <span>{L("Forecast", "توقعات")}</span> : null}
    <span>{L("Soil water", "ماء التربة")} <b className="num">{num(c.v ?? 0, 0)}%</b></span>
    {d && <span>{L("Crop use", "استهلاك المحصول")} <b className="num">{num(d.etc, 1)}</b> mm</span>}
    {d && d.rain > 0 && <span>{L("Rain", "المطر")} <b className="num">{num(d.rain, 1)}</b> mm</span>}
    {d && d.irrigation > 0 && <span>{L("Irrigation", "الري")} <b className="num">{num(d.irrigation, 1)}</b> mm</span>}</>; };
  // past solid, forecast dashed: both series share today so the line has no gap
  const lineRows = useMemo(() => days.map((d) => {
    const past = !d.forecast || d.date === today, fut = d.forecast || d.date === today;
    return { ...d, t: Date.parse(`${d.date}T00:00:00`), sw_past: past ? d.soil_water_pct : null, sw_fc: fut ? d.soil_water_pct : null };
  }), [days, today]);
  const fcDate = lineRows.find((d) => d.date === today)?.date ?? lineRows.find((d) => d.forecast)?.date;
  const top = Math.max(3, ...days.map((d) => Math.max(d.etc, d.eff_rain, d.irrigation)));
  const hasRain = days.some((d) => d.rain > 0), hasIrr = days.some((d) => d.irrigation > 0);
  const now = days.find((d) => d.date === today) ?? days[days.length - 1];
  const low = !!now && now.soil_water_pct < line;
  let k = now ? days.indexOf(now) : 0;
  while (low && k > 0 && days[k - 1].soil_water_pct < line) k--;
  const since = days[k] ? new Date(days[k].date).toLocaleDateString(loc, { weekday: "short", day: "numeric" }) : "";
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { // open on today: on a phone the strip starts with the last days
    const box = scroller.current, cell = box?.querySelector<HTMLElement>(".wb-h.is-today");
    if (!box || !cell || box.scrollWidth <= box.clientWidth) return;
    const b = box.getBoundingClientRect(), c = cell.getBoundingClientRect();
    box.scrollLeft += c.left - b.left - (b.width - c.width) / 2;
  }, [days.length, today]);
  const h = (v: number) => `${Math.max(2, Math.round((v / top) * 88))}px`;
  const fc = (d: Day) => (d.forecast || d.date === today ? " is-fc" : "");
  const row = (label: string, cell: (d: Day) => ReactNode) => (
    <>
      <div className="wb-rl">{label}</div>
      {days.map((d) => <div key={d.date} className={"wb-c" + fc(d)}>{cell(d)}</div>)}
    </>
  );
  const mm = (v: number) => (v > 0 ? <span className="num">{num(v, 1)}</span> : <span className="wb-nil">—</span>);
  return (
    <div className="ir-card wb" data-no-i18n>
      <div className="wb-hd">
        <b><Waves size={15} /> {L("Water balance", "الموازنة المائية")}</b>
        <small>{L("mm per day · last 7 days and forecast", "مم في اليوم · آخر 7 أيام والتوقعات")}</small>
        <span className="wb-sp" />
        <span className={"wb-flag" + (low ? " is-low" : "")}><i />{low
          ? (k === days.indexOf(now!) ? L("Below the irrigation line", "تحت حد الري") : L(`Below the irrigation line since ${since}`, `تحت حد الري منذ ${since}`))
          : L("Above the irrigation line", "فوق حد الري")}</span>
        <ViewSwitch view={view} onChange={setView} withTable only={["line", "table"]} />
      </div>
      {view === "line" ? (
        <div className="wb-line2">
          <div className="wb-line">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={lineRows} syncId="wb" margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <defs><linearGradient id="wb-soil-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2E7FC0" stopOpacity={0.2} /><stop offset="100%" stopColor="#2E7FC0" stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} />
                <ReferenceArea y1={0} y2={line} fill="#B42318" fillOpacity={0.06} stroke="none" ifOverflow="hidden" />
                {fcDate && <ReferenceArea x1={fcDate} x2={lineRows[lineRows.length - 1].date} fill="var(--text-3)" fillOpacity={0.05} stroke="none" />}
                <ReferenceLine y={line} stroke="#B42318" strokeDasharray="4 4" label={{ value: L(`Irrigate below ${line}%`, `الري تحت ${line}%`), position: "insideTopRight", fill: "#B42318", fontSize: 11 }} />
                <XAxis dataKey="date" type="category" scale="band" hide />
                <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} width={40} tick={{ fontSize: 11, fill: "var(--text-3)" }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ stroke: "var(--text-3)", strokeDasharray: "3 3" }} content={({ active, payload }) => {
                  const r = payload?.[0]?.payload as (typeof lineRows)[number] | undefined;
                  if (!active || !r) return null;
                  return <div className="viz-tip wb-tip">{describe({ t: r.t, iso: r.date, v: r.soil_water_pct, est: r.forecast, row: null })}</div>;
                }} />
                <Area type="monotone" dataKey="sw_past" stroke="#2E7FC0" strokeWidth={2.2} fill="url(#wb-soil-fill)" isAnimationActive={false} baseValue={0} connectNulls={false}
                  dot={{ r: 3, fill: "#2E7FC0", stroke: "var(--surface)", strokeWidth: 1.5 }} activeDot={{ r: 5, stroke: "var(--surface)", strokeWidth: 2 }} />
                <Line type="monotone" dataKey="sw_fc" stroke="#2E7FC0" strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false} connectNulls={false}
                  dot={{ r: 3, fill: "var(--surface)", stroke: "#2E7FC0", strokeWidth: 1.5 }} activeDot={{ r: 5, stroke: "var(--surface)", strokeWidth: 2 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="wb-uses">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={lineRows} syncId="wb" margin={{ top: 4, right: 12, bottom: 0, left: 0 }} barGap={1}>
                <XAxis dataKey="date" type="category" scale="band" interval={0} tickFormatter={(d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(loc, { day: "numeric" })}
                  tick={{ fontSize: 11, fill: "var(--text-3)" }} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
                <YAxis width={40} tick={{ fontSize: 10, fill: "var(--text-3)" }} tickLine={false} axisLine={false} tickCount={2} tickFormatter={(v: number) => `${v}`} unit=" mm" />
                <Tooltip cursor={{ fill: "var(--text-3)", fillOpacity: 0.06 }} content={({ active, payload }) => {
                  const r = payload?.[0]?.payload as (typeof lineRows)[number] | undefined;
                  if (!active || !r) return null;
                  return <div className="viz-tip wb-tip">{describe({ t: r.t, iso: r.date, v: r.soil_water_pct, est: r.forecast, row: null })}</div>;
                }} />
                <Bar dataKey="etc" fill="var(--ir-crop)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                {hasRain && <Bar dataKey="eff_rain" fill="var(--ir-rain)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />}
                {hasIrr && <Bar dataKey="irrigation" fill="var(--ir-refill)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      ) : <>
      <div className="wb-scroll" ref={scroller}>
        <div className="wb-grid" style={{ gridTemplateColumns: `84px repeat(${days.length}, minmax(46px, 1fr))` }}>
          <div className="wb-rl wb-h" />
          {days.map((d) => {
            const dt = new Date(d.date);
            return (
              <div key={d.date} className={"wb-c wb-h" + fc(d) + (d.date === today ? " is-today" : "")}>
                <b className="num">{dt.toLocaleDateString(loc, { day: "numeric" })}</b>
                <span>{d.date === today ? L("Today", "اليوم") : dt.toLocaleDateString(loc, { weekday: "short" })}</span>
              </div>
            );
          })}
          <div className="wb-rl wb-bars" />
          {days.map((d) => (
            <div key={d.date} className={"wb-c wb-bars" + fc(d)}
              title={`${L("Crop use", "استهلاك المحصول")} ${num(d.etc, 1)} mm${d.eff_rain ? ` · ${L("Rain", "مطر")} ${num(d.eff_rain, 1)} mm` : ""}${d.irrigation ? ` · ${L("Irrigation", "ري")} ${num(d.irrigation, 1)} mm` : ""}`}>
              <i className="wb-bar wb-bar--crop" style={{ height: h(d.etc) }} />
              {d.eff_rain > 0 && <i className="wb-bar wb-bar--rain" style={{ height: h(d.eff_rain) }} />}
              {d.irrigation > 0 && <i className="wb-bar wb-bar--irr" style={{ height: h(d.irrigation) }} />}
            </div>
          ))}
          {row(L("Crop use", "استهلاك المحصول"), (d) => <span className="num wb-strong">{num(d.etc, 1)}</span>)}
          {row("ET0", (d) => <span className="num">{num(d.et0, 1)}</span>)}
          {row(L("Rain", "المطر"), (d) => mm(d.rain))}
          {hasIrr && row(L("Irrigation", "الري"), (d) => mm(d.irrigation))}
          {row(L("Soil water", "ماء التربة"), (d) => (
            <span className={"wb-soil num" + (d.soil_water_pct < line ? " is-low" : "")}>{num(d.soil_water_pct, 0)}%</span>
          ))}
        </div>
      </div>
      <ul className="wb-key">
        <li><i className="wb-sw wb-sw--crop" />{L("Crop water use", "استهلاك المحصول")}</li>
        {hasRain && <li><i className="wb-sw wb-sw--rain" />{L("Rain", "المطر")}</li>}
        {hasIrr && <li><i className="wb-sw wb-sw--irr" />{L("Irrigation", "الري")}</li>}
        <li><i className="wb-sw wb-sw--low" />{L(`Soil water below ${line}%`, `ماء التربة تحت ${line}%`)}</li>
        <li><i className="wb-sw wb-sw--fc" />{L("Forecast", "توقعات")}</li>
      </ul>
      </>}
      {view === "line" && (
        <ul className="wb-key">
          <li><i className="wb-sw wb-sw--soil" />{L("Soil water", "ماء التربة")}</li>
          <li><i className="wb-dash wb-dash--soil" />{L("Forecast", "توقعات")}</li>
          <li><i className="wb-dash" />{L(`Irrigate below ${line}%`, `الري تحت ${line}%`)}</li>
          <li><i className="wb-sw wb-sw--crop" />{L("Crop water use, mm", "استهلاك المحصول، مم")}</li>
          {hasRain && <li><i className="wb-sw wb-sw--rain" />{L("Rain", "المطر")}</li>}
          {hasIrr && <li><i className="wb-sw wb-sw--irr" />{L("Irrigation", "الري")}</li>}
        </ul>
      )}
    </div>
  );
}

export function IrrigationPage({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [sub, setSub] = useSubTab("water", ["today", "balance"] as const, "today");
  // the index on the map (when it is a water index, the root-zone profile takes its colours and classes)
  const { activeIndex, setActiveIndex, activeObservation, indexLayerVisible, mapLayer, setMapLayer, setIndexLayerVisible } = useWorkspace();
  // Irrigation reads water: the map (and the root-zone profile with it) switches to leaf water (NDMI) while this page is
  // open, unless a water index is already on, and goes back to the previous layer when the page closes
  const back = useRef<{ layer: typeof mapLayer; ix: FieldIndex } | null>(null);
  useEffect(() => {
    if (!WATER_IX.includes(activeIndex)) { back.current = { layer: mapLayer, ix: activeIndex }; setActiveIndex("ndmi"); setMapLayer(mapLayerForIndex("ndmi")); setIndexLayerVisible(true); }
    return () => { if (back.current) { setActiveIndex(back.current.ix); setMapLayer(back.current.layer); } };
  }, [field.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickWater = (k: FieldIndex) => { setActiveIndex(k); setMapLayer(mapLayerForIndex(k)); setIndexLayerVisible(true); };
  const mapIndex = indexLayerVisible ? { ix: activeIndex, date: activeObservation?.index === activeIndex ? activeObservation.date : null, shares: activeObservation?.index === activeIndex ? activeObservation.class_shares ?? null : null } : null;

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
  const chart = [...p.history.slice(-7), ...p.forecast];
  const s = p.schedule;
  return (
    <div className="ir">
      <SubTabs label="Irrigation views" value={sub} onChange={setSub} tabs={[
        { id: "today", label: "Root zone today", Icon: Droplets, reading: st.label, warn: p.status !== "ok" },
        { id: "balance", label: "Water balance", Icon: ChartColumn, reading: p.next_irrigation ? fmtDay(p.next_irrigation) : null },
      ]} />
      {sub === "today" && <>
      <RootZone days={[...p.history.slice(-7), ...p.forecast]} today={p.today} tawMm={p.soil.taw_mm} rawMm={p.soil.raw_mm} rootDepthM={p.config.root_depth_m}
        soil={field.soil_type} crop={p.config.crop} seed={field.id} todayNote={{ label: st.label, tone: st.tone, text: advice }} mapIndex={mapIndex} choices={WATER_IX} onPick={pickWater} blue />
      <IrrigationSummary p={p} canLog={can("operations:write")} canSet={can("fields:write")} onLog={() => setLogOpen(true)} onSettings={() => setCfgOpen(true)} />
      </>}

      {sub === "balance" && <>
      <WaterPivot name={field.name} days={chart} today={p.today} line={rawLine} tawMm={p.soil.taw_mm} status={st}
        irrigate={p.status === "irrigate_now" || p.status === "stress"} onPlan={can("operations:write") ? () => setLogOpen(true) : undefined} />
      <WaterBalance days={chart} today={p.today} line={rawLine} />

      <p className="ir-note"><Info size={13} /> Kc: {p.kc_source}. Soil holds {num(p.soil.taw_mm, 0)} mm in the root zone ({num(p.config.awc_mm_m, 0)} mm/m × {num(p.config.root_depth_m, 1)} m);
        irrigate before {num(p.soil.raw_mm, 0)} mm are used. Start: {p.soil.start_assumption}. Log every irrigation to keep the balance accurate.</p>
      </>}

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
