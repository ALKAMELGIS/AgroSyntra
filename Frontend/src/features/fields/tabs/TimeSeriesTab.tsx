import { Activity, AlertTriangle, Info } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DateInput } from "@/design-system/DatePicker";
import {Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis} from "recharts";
import { axis, ChartLegend, ChartTip, cursorLine, grid, line } from "@/design-system/charts";
import { Alert, Button, Empty, Field, Progress, Spinner, useToast } from "@/design-system/components";
import { api, type FieldT, type Job, type Observation, type Rec } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateShort, daysAgo, iso, num } from "@/lib/format";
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
  const ins = useApi<{ recommendations: Rec[]; trend_ndvi_per_10d: number | null; observations: number }>(`/fields/${field.id}/insights`);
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

  return (
    <>
      {can("analysis:run") && (
        <div className="card-flat col gap-3">
          <div className="grid grid-2">
            <Field label="From"><DateInput value={start} onChange={setStart} clearable={false} aria-label="From" /></Field>
            <Field label="To"><DateInput value={end} onChange={setEnd} clearable={false} aria-label="To" /></Field>
          </div>
          <div className="row between">
            <span className="subtle">NDVI, NDMI & NDWI stats · up to 16 scenes (one COG read per scene) · 3 credits</span>
            <Button variant="primary" size="sm" icon={<Activity size={15} />} loading={!!jobId} onClick={run}>Build time series</Button>
          </div>
          {job && job.status !== "succeeded" && (
            <>
              <Progress value={job.progress} />
              <span className="subtle">{job.status} · {Math.round(job.progress * 100)}% — chart updates as each scene finishes</span>
            </>
          )}
        </div>
      )}
      {ndvi.loading && !rows.length && !jobId && <Spinner />}
      {jobId && !rows.length && (
        <div className="col gap-2 center" style={{ minHeight: 120 }}>
          <Spinner />
          <span className="subtle">First scene processing — chart appears as soon as stats are saved</span>
        </div>
      )}
      {!ndvi.loading && !jobId && rows.length < 2 && (
        <Empty icon={<Activity size={28} />} title="Not enough observations" text="Build a time series to see how vegetation develops through the season." />
      )}
      {rows.length >= 1 && (
        <div style={{ height: 260 }}>
          <ResponsiveContainer>
            <ComposedChart data={rows} margin={{ left: -18, right: 8, top: 8 }}>
              <CartesianGrid {...grid} />
              <XAxis dataKey="date" tickFormatter={dateShort} {...axis} minTickGap={24} />
              <YAxis domain={[-0.2, 1]} {...axis} />
              <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(d) => dateShort(String(d))} fmt={(v) => num(v)} />} />
              <Area dataKey="band" name="NDVI P10–P90" fill="var(--viz-1)" fillOpacity={0.1} stroke="none" isAnimationActive={false} />
              <Line dataKey="ndvi" name="NDVI" stroke="var(--viz-1)" {...line} connectNulls />
              <Line dataKey="ndmi" name="NDMI" stroke="var(--viz-2)" {...line} connectNulls />
              <Line dataKey="ndwi" name="NDWI" stroke="var(--viz-3)" {...line} connectNulls />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {rows.length >= 1 && (
        <ChartLegend items={[{ label: "NDVI", color: "var(--viz-1)" }, { label: "NDMI", color: "var(--viz-2)" }, { label: "NDWI", color: "var(--viz-3)" }, { label: "NDVI P10–P90", color: "color-mix(in srgb, var(--viz-1) 25%, transparent)" }]} />
      )}
      <h3>Decision support</h3>
      {ins.data?.recommendations.length === 0 && <Alert tone="success">No alerts for this field.</Alert>}
      {ins.data?.recommendations.map((r, i) => (
        <Alert key={i} tone={r.severity === "critical" ? "critical" : r.severity === "warning" ? "warning" : "info"}>
          {r.severity === "info" ? <Info size={16} /> : <AlertTriangle size={16} />}<span>{r.date ? <b>{dateShort(r.date)} · </b> : null}{r.message}</span>
        </Alert>
      ))}
    </>
  );
}
