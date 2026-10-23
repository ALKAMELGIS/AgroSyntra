import { Cloud, Satellite } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Empty, Segmented, Spinner, useToast } from "@/design-system/components";
import { ramps } from "@/design-system/tokens";
import { api, imageUrl, type FieldT, type Observation, type Scene } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { daysAgo, date, dateShort, iso, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

export type Index = "ndvi" | "ndmi" | "ndwi";
export const INDEX_INFO: Record<Index, { label: string; desc: string; range: [string, string] }> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigor (biomass, chlorophyll)", range: ["0.0", "0.9"] },
  ndmi: { label: "NDMI", desc: "Canopy moisture (water stress)", range: ["-0.2", "0.6"] },
  ndwi: { label: "NDWI", desc: "Surface water / waterlogging", range: ["-0.6", "0.2"] },
};
export const rampCss = (ix: Index) => `linear-gradient(90deg, ${ramps[ix].join(", ")})`;

export function useOverlay(obs: Observation | null, ix: Index) {
  const { setLayers } = useWorkspace();
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    if (obs?.image_url && obs.corners) {
      imageUrl(obs.image_url).then((u) => {
        if (cancelled) { URL.revokeObjectURL(u); return; }
        url = u;
        const r = obs.range;
        setLayers({ overlay: { url: u, corners: obs.corners! }, legend: { title: `${INDEX_INFO[ix].label} · ${date(obs.date)}`, ramp: rampCss(ix), labels: r ? [num(r[0]), num(r[1])] : INDEX_INFO[ix].range } });
      }).catch(() => {});
    }
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); setLayers({ overlay: null, legend: null }); };
  }, [obs?.id, obs?.image_url, ix, setLayers]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function StatusTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const [ix, setIx] = useState<Index>("ndvi");
  const [stretch, setStretch] = useState<"absolute" | "relative">("absolute");
  const [cloud, setCloud] = useState(40);
  const [current, setCurrent] = useState<Observation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const scenes = useApi<Scene[]>(`/fields/${field.id}/scenes?start=${daysAgo(120)}&end=${iso(new Date())}&max_cloud=${cloud}`);
  const obs = useApi<Observation[]>(`/fields/${field.id}/observations?index=${ix}`);
  const byScene = useMemo(() => new Map((obs.data ?? []).map((o) => [o.scene_id, o])), [obs.data]);

  useEffect(() => {
    if (obs.data?.length) setCurrent(obs.data[obs.data.length - 1]);
    else setCurrent(null);
  }, [obs.data]);
  useOverlay(current, ix);

  const analyze = async (scene: Scene, auto = false) => {
    const cached = byScene.get(scene.id);
    if (cached && stretch === "absolute") { setCurrent(cached); return; }
    setBusy(scene.id);
    setAutoState(auto ? { scene } : null);
    try {
      const o = await api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, { body: { scene_id: scene.id, index: ix, stretch } });
      setCurrent(o);
      if (!o.cached) toast(`${auto ? "Latest clear scene" : INDEX_INFO[ix].label} · ${date(scene.date)} computed · 1 credit`);
      setAutoState(null);
      obs.reload();
    } catch (e) {
      if (auto) setAutoState({ scene, error: errorMessage(e) });
      else toast(errorMessage(e), true);
    } finally { setBusy(null); }
  };

  // First visit: compute the most recent clear scene automatically, once per field + index.
  const autoTried = useRef(new Set<string>());
  const [autoState, setAutoState] = useState<{ scene: Scene; error?: string } | null>(null);
  const latestClear = useMemo(() => {
    const list = scenes.data ?? [];
    return list.find((s) => (s.cloud_cover ?? 100) <= 10) ?? list.find((s) => (s.cloud_cover ?? 100) <= 20) ?? null;
  }, [scenes.data]);
  useEffect(() => {
    const key = `${field.id}:${ix}`;
    if (!latestClear || !can("analysis:run") || busy || autoTried.current.has(key)) return;
    autoTried.current.add(key);
    let stop = false;
    // Ask the server (not possibly-stale state for the previous index) whether anything exists yet.
    api<Observation[]>(`/fields/${field.id}/observations?index=${ix}`).then((existing) => {
      if (!stop && !existing.length) analyze(latestClear, true);
    }).catch(() => {});
    return () => { stop = true; };
  }, [field.id, ix, latestClear]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="row between wrap">
        <Segmented options={(Object.keys(INDEX_INFO) as Index[]).map((k) => ({ id: k, label: INDEX_INFO[k].label }))} value={ix} onChange={setIx} />
        <Segmented options={[{ id: "absolute", label: "Absolute" }, { id: "relative", label: "Contrast" }]} value={stretch} onChange={setStretch} />
      </div>
      <p className="subtle">{INDEX_INFO[ix].desc}. “Contrast” stretches colours to the field’s own range to reveal in-field variability.</p>

      {current ? (
        <div className="kv">
          <div><span>Mean</span><b>{num(current.mean)}</b></div>
          <div><span>P10 – P90</span><b>{num(current.p10)}–{num(current.p90)}</b></div>
          <div><span>Clear pixels</span><b>{Math.round(current.valid_fraction * 100)}%</b></div>
        </div>
      ) : autoState && !autoState.error ? (
        <Spinner label={`Computing ${INDEX_INFO[ix].label} from the latest clear scene (${date(autoState.scene.date)}, ${Math.round(autoState.scene.cloud_cover ?? 0)}% cloud)…`} />
      ) : autoState?.error ? (
        <Alert tone="warning"><Satellite size={16} /> Couldn’t compute {INDEX_INFO[ix].label} for {date(autoState.scene.date)}: {autoState.error}</Alert>
      ) : obs.loading || scenes.loading ? <Spinner /> : !can("analysis:run") ? (
        <Alert tone="info"><Satellite size={16} /> No {INDEX_INFO[ix].label} map yet. Your role can view analyses; an agronomist or admin can run one.</Alert>
      ) : !latestClear && scenes.data?.length ? (
        <Alert tone="info"><Cloud size={16} /> No scene with ≤ 20% cloud in the last 120 days. Pick one below to compute {INDEX_INFO[ix].label} anyway.</Alert>
      ) : null}
      {current && current.valid_fraction < 0.6 && <Alert tone="warning"><Cloud size={16} /> Clouds cover a large part of the field on {date(current.date)}; statistics may be unrepresentative.</Alert>}

      <div className="row between">
        <h3>Sentinel-2 scenes · last 120 days</h3>
        <select className="select" style={{ width: 130, height: 30 }} value={cloud} onChange={(e) => setCloud(Number(e.target.value))} aria-label="Max cloud">
          {[10, 20, 40, 60, 100].map((c) => <option key={c} value={c}>≤ {c}% cloud</option>)}
        </select>
      </div>
      {scenes.loading && <Spinner label="Searching the Sentinel-2 catalog…" />}
      {scenes.error && <Alert tone="error">{scenes.error.message}</Alert>}
      {scenes.data && !scenes.data.length && <Empty title="No scenes" text="No acquisitions below this cloud threshold. Raise the limit." />}
      <div className="scene-strip">
        {scenes.data?.map((s) => {
          const o = byScene.get(s.id);
          return (
            <button key={s.id} className="scene" aria-pressed={current?.scene_id === s.id} onClick={() => can("analysis:run") || o ? analyze(s) : toast("Your role can view but not run analyses", true)} disabled={busy !== null}>
              <b>{dateShort(s.date)}</b>
              <span className="cloud"><Cloud size={11} /> {s.cloud_cover != null ? Math.round(s.cloud_cover) : "?"}%</span>
              <div style={{ marginTop: 6 }}>{busy === s.id ? <span className="spinner" style={{ width: 14, height: 14 }} /> : o ? <Badge tone="green">{num(o.mean)}</Badge> : <Badge>1 cr</Badge>}</div>
            </button>
          );
        })}
      </div>
      {current && <p className="subtle mono">Scene {current.scene_id}</p>}
      {!can("analysis:run") && <p className="subtle">Your role is read-only for analyses.</p>}
      <Button variant="ghost" size="sm" onClick={() => obs.reload()}>Refresh</Button>
    </>
  );
}
