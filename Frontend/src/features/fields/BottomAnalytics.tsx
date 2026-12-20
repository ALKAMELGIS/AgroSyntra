import { ChevronDown, ChevronUp, LineChart as LineIcon, RefreshCw, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, ChartTip, cursorLine, grid, line } from "@/design-system/charts";
import { Button, Progress, useToast } from "@/design-system/components";
import { api, ApiError, type FieldT, type Job } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateShort, daysAgo, iso, num } from "@/lib/format";
import { errorMessage, useJob, useLocalState } from "@/lib/hooks";
import { ALL_INDICES, BASIC_INDICES, INDEX_GROUPS, INDEX_INFO, type FieldIndex } from "./indices";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import { mapLayerForIndex, useWorkspace } from "./workspace";

/** Line colour per index (distinct hues; vegetation greens/purples, water blues, soil browns). */
const LINE: Record<FieldIndex, string> = {
  ndvi: "#167046", evi: "#0E9384", savi: "#66C61C", msavi: "#A6EF67", vari: "#4E8A2E", gndvi: "#3B7C0F", ndre: "#7A5AF8", reci: "#BA24D5",
  cigreen: "#6941C6", cire: "#9E77ED", psri: "#DC6803", lswi: "#1570EF", mndwi: "#0086C9",
  ndmi: "#2E90FA", ndwi: "#0BA5EC", ndii: "#155EEF", msi: "#F79009",
  bsi: "#B54708", ndti: "#93370D", si: "#E04F16", cmr: "#7E5700", nbr: "#475467", fvc: "#12B76A", lai: "#027A48", fpar: "#6CE9A6", cvc: "#054F31",
  osavi: "#4CA30D",  evi2: "#099250",  dvi: "#3B7C0F",  rvi: "#2B5314",  ipvi: "#73E2A3",  gli: "#16B364",
  rgbvi: "#3CCB7F",  grvi: "#087443",  nirv: "#05603A",  wdrvi: "#6CE9A6",  gemi: "#1B8A5A",  ndre2: "#6927DA",
  ndre3: "#5925DC",  mtci: "#C11574",  mcari: "#DD2590",  tcari: "#9E165F",  sipi: "#E62E05",  ari: "#BC1B06",
  ari2: "#97180C",  srre: "#7839EE",  msrre: "#A48AFB",  rendvi: "#875BF7",  nd710: "#4A1FB8",  cire2: "#D444F1",
  nbi: "#9F1AB1",  nmdi: "#175CD3",  gvmi: "#1849A9",  aweinsh: "#0E7090",  aweish: "#088AB2",  wi2015: "#06AED4",
  nddi: "#B93815",  dbsi: "#93370D",  bi: "#7A2E0E",  sirn: "#B54708",  sssi: "#DC6803",  srsi: "#C4320A",
  ri: "#E04F16",  cri: "#F38744",  ndsis: "#A15C07",  bi2: "#854A0E",  srr: "#CA8504",  bssr: "#713B12",
  si2: "#F79009",  si4: "#FDB022",  s1: "#B54708",  s3: "#93370D",  s5: "#DC6803",  s6: "#7A2E0E",  ndsal: "#C4320A",  salsev: "#912018",
};

/** Collapsible analytics strip under the map: multi-index time series + quick stats (the date cards live in IndexDock on the map). */
export function BottomAnalytics({ field, open, setOpen }: { field: FieldT; open: boolean; setOpen: (v: boolean) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { activeIndex, setMapLayer, setActiveIndex, setIndexLayerVisible } = useWorkspace();
  const obs = useFieldIndexObservations(field.id);
  const [shown, setShown] = useLocalState<FieldIndex[]>("ags.timeline.series", ["ndvi", "ndre", "ndmi"]);
  const [jobId, setJobId] = useState<string | null>(null);
  const ix = activeIndex;
  const job = useJob(jobId, (j) => {
    setJobId(null);
    obs.reloadAll();
    if (j.status === "succeeded") toast(`History updated · ${j.result.processed} scenes × ${j.result.indices?.length ?? 1} indices`);
    else toast(j.status === "cancelled" ? "Cancelled — credits refunded" : `Time series failed: ${j.error} — credits refunded`, true);
  }, 1200);
  // stream results into the chart while the job runs
  useEffect(() => { if (jobId && job?.status === "running") obs.all.reloadSilent(); }, [jobId, job?.progress]); // eslint-disable-line react-hooks/exhaustive-deps

  const series = useMemo(() => (obs.pick(ix).data ?? []).filter((o) => o.mean != null && o.valid_fraction >= 0.3), [obs, ix]);
  const latest = series[series.length - 1];
  const prev = series[series.length - 2];
  const delta = latest && prev && latest.mean != null && prev.mean != null ? latest.mean - prev.mean : null;
  const counts = useMemo(() => {
    const c: Partial<Record<FieldIndex, number>> = {};
    for (const o of obs.all.data ?? []) c[o.index as FieldIndex] = (c[o.index as FieldIndex] ?? 0) + 1;
    return c;
  }, [obs.all.data]);

  const chart = useMemo(() => {
    const rows = new Map<string, Record<string, number | string>>();
    for (const o of obs.all.data ?? []) {
      if (o.mean == null || o.valid_fraction < 0.3 || !shown.includes(o.index as FieldIndex)) continue;
      const r = rows.get(o.date) ?? { date: o.date };
      r[o.index] = o.mean;
      rows.set(o.date, r);
    }
    return [...rows.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [obs.all.data, shown]);
  const domain = useMemo<[number, number]>(() => {
    const v = chart.flatMap((r) => shown.map((k) => r[k]).filter((x): x is number => typeof x === "number"));
    if (!v.length) return [0, 1];
    const lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo) * 0.1 || 0.05;
    return [Math.floor((lo - pad) * 20) / 20, Math.ceil((hi + pad) * 20) / 20];
  }, [chart, shown]);

  const selectIndex = (k: FieldIndex) => { setActiveIndex(k); setMapLayer(mapLayerForIndex(k)); setIndexLayerVisible(true); };
  const loadHistory = async () => {
    const body = (indices: FieldIndex[]) => ({ start: daysAgo(365), end: iso(new Date()), indices, max_cloud: 40, max_scenes: 40 });
    try {
      let j: Job;
      try { j = await api<Job>(`/fields/${field.id}/timeseries`, { body: body(ALL_INDICES) }); }
      catch (e) {
        if (!(e instanceof ApiError && e.code === "plan_limit")) throw e;
        j = await api<Job>(`/fields/${field.id}/timeseries`, { body: body(BASIC_INDICES) });
        toast("Your plan includes NDVI, NDMI and NDWI — upgrade for red-edge and soil indices");
      }
      setJobId(j.id);
    } catch (e) { toast(errorMessage(e), true); }
  };
  const toggleSeries = (k: FieldIndex) => setShown(shown.includes(k) ? shown.filter((x) => x !== k) : [...shown, k].slice(-5));

  return (
    <section className={`wx-bottom ${open ? "is-open" : ""}`} aria-label="Field analytics">
      <button type="button" className="wx-bottom-bar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <LineIcon size={15} />
        <b>Index timeline</b>
        {latest ? (
          <span className="num subtle">
            {INDEX_INFO[ix].label} <b style={{ color: "var(--text)" }}>{num(latest.mean)}</b> · {date(latest.date)}
            {delta != null && <span className={delta >= 0 ? "wx-up" : "wx-down"}> {delta >= 0 ? "▲" : "▼"} {num(Math.abs(delta))}</span>}
          </span>
        ) : <span className="subtle">{obs.all.loading ? "Loading…" : `No ${INDEX_INFO[ix].label} observations yet`}</span>}
        <span className="grow" />
        {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {open && (
        <div className="wx-bottom-body">
          <div className="wx-ix-row">
            <label className="wx-ix-select">
              <span className="wx-dot" style={{ background: LINE[ix] }} />
              <select className="select" value={ix} onChange={(e) => selectIndex(e.target.value as FieldIndex)} aria-label="Index" title={INDEX_INFO[ix].formula}>
                {INDEX_GROUPS.map((g) => (
                  <optgroup key={g.id} label={g.label}>
                    {g.indices.map((k) => <option key={k} value={k}>{INDEX_INFO[k].label}{counts[k] ? ` · ${counts[k]}` : ""}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <span className="subtle num" data-no-i18n>{INDEX_INFO[ix].formula}</span>
          </div>
          <div className="wx-bottom-grid">
            <div className="wx-bottom-chart">
              <div className="row between wrap">
                <div className="wx-series">
                  {ALL_INDICES.filter((k) => counts[k]).map((k) => (
                    <button key={k} type="button" className="wx-series-btn" aria-pressed={shown.includes(k)} onClick={() => toggleSeries(k)}>
                      <span className="wx-dot" style={{ background: LINE[k] }} />{INDEX_INFO[k].label}
                    </button>
                  ))}
                </div>
                {can("analysis:run") && (jobId ? (
                  <Button size="sm" variant="ghost" icon={<Square size={13} />} onClick={() => api(`/jobs/${jobId}/cancel`, { method: "POST" }).catch(() => undefined)}>Cancel</Button>
                ) : (
                  <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={loadHistory} title="Reads the last 12 months of Sentinel-2 for every index (uses credits)">Update history</Button>
                ))}
              </div>
              {job && job.status !== "succeeded" && <Progress value={job.progress} />}
              <div style={{ height: 150 }}>
                {chart.length > 1 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid {...grid} />
                      <XAxis dataKey="date" tickFormatter={(d) => dateShort(String(d))} {...axis} minTickGap={24} />
                      <YAxis domain={domain} {...axis} width={44} />
                      <Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(d) => date(String(d))} fmt={(v) => num(v)} />} />
                      {shown.map((k) => (
                        <Line key={k} type="monotone" dataKey={k} name={INDEX_INFO[k].label} stroke={LINE[k]} {...line} strokeWidth={k === ix ? 2.5 : 1.5} strokeOpacity={k === ix ? 1 : 0.7} connectNulls />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                ) : <div className="wx-chart-empty subtle">At least two clear observations are needed for a trend.</div>}
              </div>
            </div>
            <dl className="wx-bottom-stats">
              <div><dt>Latest {INDEX_INFO[ix].label}</dt><dd className="num">{num(latest?.mean)}</dd></div>
              <div><dt>Min – max</dt><dd className="num">{latest ? `${num(latest.min)} – ${num(latest.max)}` : "—"}</dd></div>
              <div><dt>Variability (σ)</dt><dd className="num">{num(latest?.std)}</dd></div>
              <div><dt>Clear pixels</dt><dd className="num">{latest ? `${Math.round(latest.valid_fraction * 100)}%` : "—"}</dd></div>
              <div><dt>Previous</dt><dd className="num">{prev ? `${num(prev.mean)} · ${dateShort(prev.date)}` : "—"}</dd></div>
              <div><dt>Observations</dt><dd className="num">{series.length}</dd></div>
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}
