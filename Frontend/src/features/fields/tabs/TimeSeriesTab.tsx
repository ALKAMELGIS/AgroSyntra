import { Activity, Bell } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import {Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis} from "recharts";
import { axis, ChartTip, cursorLine, grid, line } from "@/design-system/charts";
import { openAlerts } from "../AlertsBell";
import { currentLang } from "@/lib/i18n";
import { Button, Empty, Progress, Spinner, useToast } from "@/design-system/components";
import { api, type FieldT, type Job, type Observation, type Rec } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateShort, daysAgo, iso, num } from "@/lib/format";
import { useCardView, ViewSwitch, type IxRow } from "./FieldCharts";
import { cssRamp, dailySeries, dataStart, DayHeatmap, DaySkyline, rampOf, type DayViewProps, type IxDay } from "./IndexViews";
import { errorMessage, useApi, useJob } from "@/lib/hooks";

export function TimeSeriesTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const [start, setStart] = useState(daysAgo(240));
  const [end, setEnd] = useState(iso(new Date()));
  const [jobId, setJobId] = useState<string | null>(null);
  const ndvi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndvi`);
  const ndmi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndmi`);
  const ndwi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndwi`);
  const ins = useApi<{ recommendations: Rec[]; trend_ndvi_per_10d: number | null; observations: number; notified?: number }>(`/fields/${field.id}/insights`);
  const reloadSeries = () => { ndvi.reload(); ndmi.reload(); ndwi.reload(); ins.reload(); };
  const job = useJob(jobId, (j) => {
    reloadSeries();
    toast(j.status === "succeeded" ? `Time series ready · ${j.result?.processed ?? 0} scenes` : `Time series failed: ${j.error} (credits refunded)`, j.status !== "succeeded");
    setJobId(null);
  }, 450);

  useEffect(() => {
    if (!jobId || job?.status !== "running") return;
    ndvi.reloadSilent();
    ndmi.reloadSilent();
    ndwi.reloadSilent();
  }, [jobId, job?.progress, job?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    try {
      const j = await api<Job>(`/fields/${field.id}/timeseries`, { body: { start, end, indices: ["ndvi", "ndmi", "ndwi"], max_cloud: 50, max_scenes: 16 } });
      setJobId(j.id);
    } catch (e) { toast(errorMessage(e), true); }
  };

  const rows = useMemo(() => {
    const m = new Map<string, { date: string; ndvi?: number | null; ndmi?: number | null; ndwi?: number | null; band?: [number | null, number | null] }>();
    for (const o of ndvi.data ?? []) {
      if (o.valid_fraction >= 0.4) m.set(o.date, { date: o.date, ndvi: o.mean, band: [o.p10, o.p90] });
    }
    for (const o of ndmi.data ?? []) {
      if (o.valid_fraction >= 0.4) m.set(o.date, { ...(m.get(o.date) ?? { date: o.date }), ndmi: o.mean });
    }
    for (const o of ndwi.data ?? []) {
      if (o.valid_fraction >= 0.4) m.set(o.date, { ...(m.get(o.date) ?? { date: o.date }), ndwi: o.mean });
    }
    return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [ndvi.data, ndmi.data, ndwi.data]);

  const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
  const [view, setView] = useCardView("trends", "line");
  // the calendar views: one entry per day of each index, days between two clear images estimated
  const cal = useMemo(() => {
    const src = { ndvi: ndvi.data, ndmi: ndmi.data, ndwi: ndwi.data };
    const tEnd = Date.parse(`${end}T00:00:00`);
    return Object.fromEntries(SERIES.map((x) => {
      const r: IxRow[] = (src[x.key] ?? []).filter((o) => o.valid_fraction >= 0.4 && o.mean != null)
        .map((o) => ({ t: Date.parse(`${o.date}T00:00:00`), date: o.date, mean: o.mean, band: [o.p10 ?? o.mean ?? 0, o.p90 ?? o.mean ?? 0] as [number, number], o }))
        .sort((a, b) => a.t - b.t);
      const vals = r.map((q) => q.mean as number);
      const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals, lo + 0.01) : 1;
      const days = r.length ? dailySeries(r, dataStart(r, r[0].t), Math.max(tEnd, r[r.length - 1].t)) : [];
      const f = rampOf(x.ramp);
      const props: DayViewProps = { days, lo, hi, colorOf: (v) => f(v, lo, hi), label: `${x.key.toUpperCase()} per day`,
        describe: (d: IxDay) => <><b>{date(d.iso)}</b>{d.v == null ? <span>{L("No clear image", "لا توجد صورة صافية")}</span>
          : <span>{d.est ? L("Estimated", "تقديري") : L("Field average", "متوسط الحقل")} <b className="num">{num(d.v, 2)}</b></span>}</> };
      return [x.key, props];
    })) as Record<(typeof SERIES)[number]["key"], DayViewProps>;
  }, [ndvi.data, ndmi.data, ndwi.data, end]); // eslint-disable-line react-hooks/exhaustive-deps
  const findings = ins.data?.recommendations.length ?? 0;
  const urgent = ins.data?.recommendations.filter((r) => r.severity !== "info").length ?? 0;
  return (
    <section className="ixt-trends">
      <header className="ixt-head">
        <div>
          <h3>{L("Index trends", "اتجاهات المؤشرات")}</h3>
          <p>{L("Field average of each clear image. Hover a chart to read all three on that date.", "متوسط الحقل في كل صورة صافية. مرّر على أي رسم لقراءة المؤشرات الثلاثة في ذلك التاريخ.")}</p>
        </div>
        {rows.length >= 2 && <ViewSwitch view={view} onChange={setView} />}
        {can("analysis:run") && (
          <div className="ixt-range">
            <DateInput value={start} onChange={setStart} clearable={false} aria-label="From" />
            <span aria-hidden>–</span>
            <DateInput value={end} onChange={setEnd} clearable={false} aria-label="To" />
            <Button size="sm" variant="primary" icon={<Activity size={15} />} loading={!!jobId} onClick={run} title={L("Up to 16 clear images · 3 credits", "حتى 16 صورة صافية · 3 أرصدة")}>{L("Update", "تحديث")}</Button>
          </div>
        )}
      </header>
      {job && job.status !== "succeeded" && (
        <div className="ixt-job"><Progress value={job.progress} /><span>{Math.round(job.progress * 100)}% · {L("charts fill in as each image is read", "تمتلئ الرسوم مع قراءة كل صورة")}</span></div>
      )}
      {ndvi.loading && !rows.length && !jobId && <Spinner />}
      {!ndvi.loading && !jobId && rows.length < 2 && (
        <Empty icon={<Activity size={28} />} title="Not enough observations" text="Build a time series to see how vegetation develops through the season." />
      )}
      {rows.length >= 2 && (
        <div className="ixt-charts">
          {SERIES.filter((x) => rows.some((r) => r[x.key] != null)).map((x) => {
            const vals = rows.map((r) => r[x.key]).filter((v): v is number => v != null);
            const lo = Math.min(...vals, ...(x.key === "ndvi" ? rows.map((r) => r.band?.[0] ?? 1) : [])), hi = Math.max(...vals, ...(x.key === "ndvi" ? rows.map((r) => r.band?.[1] ?? -1) : []));
            const pad = Math.max((hi - lo) * 0.12, 0.03);
            const last = [...rows].reverse().find((r) => r[x.key] != null);
            return (
              <div key={x.key} className="ixt-chart">
                <div className="ixt-chart-h">
                  <span><i style={{ background: x.color }} aria-hidden /><b>{x.key.toUpperCase()}</b> {L(x.en, x.ar)}</span>
                  {last && <span className="num">{num(last[x.key] as number, 2)} <small>{dateShort(last.date)}</small></span>}
                </div>
                {view !== "line" && (
                  <div className="ixt-scale" data-no-i18n>
                    <span className="num">{num(cal[x.key].lo, 2)}</span><i style={{ background: cssRamp(x.ramp) }} /><span className="num">{num(cal[x.key].hi, 2)}</span>
                    <span className="ixt-scale-est"><i />{L("Estimated between clear images", "تقديري بين الصور الصافية")}</span>
                  </div>
                )}
                {view === "heat" ? <DayHeatmap {...cal[x.key]} />
                : view === "sky" ? <DaySkyline {...cal[x.key]} />
                : view === "ring" ? <DaySkyline key="ring" {...cal[x.key]} ring />
                : <div style={{ height: 132 }}>
                  <ResponsiveContainer>
                    <ComposedChart data={rows} syncId="ix-trends" margin={{ left: -14, right: 8, top: 6, bottom: 0 }}>
                      <CartesianGrid {...grid} />
                      <XAxis dataKey="date" tickFormatter={dateShort} {...axis} minTickGap={32} hide={x.key !== SERIES[SERIES.length - 1].key && rows.some((r) => r.ndwi != null)} />
                      <YAxis domain={[lo - pad, hi + pad]} ticks={[...new Set([lo, (lo + hi) / 2, hi].map((v) => +v.toFixed(2)))]} tickFormatter={(v) => num(v, 2)} {...axis} width={44} />
                      <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(d) => dateShort(String(d))} fmt={(v) => num(v, 2)} />} />
                      {x.key === "ndvi" && <Area dataKey="band" name={L("Middle 80% of the field", "80٪ الوسطى من الحقل")} fill={x.color} fillOpacity={0.12} stroke="none" isAnimationActive={false} />}
                      <Line dataKey={x.key} name={x.key.toUpperCase()} stroke={x.color} {...line} connectNulls />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>}
              </div>
            );
          })}
        </div>
      )}
      {findings > 0 && (
        <div className="ixt-note">
          <Bell size={15} aria-hidden />
          <span>{L(`${findings} findings from these trends${urgent ? `, ${urgent} to check in the field` : ""}, are in your notifications`, `${findings} ملاحظات من هذه الاتجاهات${urgent ? `، منها ${urgent} تحتاج فحصاً ميدانياً` : ""}، موجودة في الإشعارات`)}</span>
          <Button size="sm" variant="ghost" onClick={openAlerts}>{L("Open", "فتح")}</Button>
        </div>
      )}
    </section>
  );
}

const SERIES = [
  // each index on the scale that reads it: vigour red → green, leaf water dry brown → blue, surface water pale → deep blue
  { key: "ndvi", color: "var(--viz-1)", en: "vegetation vigour", ar: "قوة النمو", ramp: ["#C9372C", "#F08A4B", "#F6D77A", "#A8D27A", "#3E9A5C", "#1F6B45"] },
  { key: "ndmi", color: "var(--viz-2)", en: "water in the leaves", ar: "الماء في الأوراق", ramp: ["#8C5A2B", "#C9A26B", "#EDE3C8", "#8FC1DE", "#3A86C2", "#1B4F8A"] },
  { key: "ndwi", color: "var(--viz-3)", en: "surface water", ar: "الماء السطحي", ramp: ["#EEF3F6", "#C9DEEC", "#8FC1DE", "#4A94CC", "#1F5F9E"] },
] as const;
