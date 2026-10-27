import { CalendarPlus, Cloud, Leaf, Satellite } from "lucide-react";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Empty, Segmented, Spinner, useToast } from "@/design-system/components";
import { api, imageUrl, type FieldT, type Observation, type Scene } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { daysAgo, date, dateShort, iso, num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { INDEX_INFO, STATUS_INDICES, indexRampCss, observationMapReady, type FieldIndex } from "../indices";
import { mapLayerForIndex, useWorkspace } from "../workspace";
import { StatusCharts, StatusWeatherStrip } from "./StatusCharts";

export type Index = FieldIndex;
export { INDEX_INFO, indexRampCss as rampCss };

export { observationMapReady };

function useObservationImage(obs: Observation | null | undefined) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let blobUrl: string | null = null;
    if (!obs?.image_url) { setSrc(null); return; }
    imageUrl(obs.image_url).then((u) => {
      if (cancelled) { URL.revokeObjectURL(u); return; }
      blobUrl = u;
      setSrc(u);
    }).catch(() => setSrc(null));
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [obs?.id, obs?.image_url]);
  return src;
}

function IndexPreview({
  field,
  obs,
  ix,
  ramp,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  field: FieldT;
  obs: Observation | null;
  ix: FieldIndex;
  ramp?: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const src = useObservationImage(obs);
  if (!obs) {
    return (
      <div className="fd-preview">
        <div className="fd-preview-placeholder">No scene selected</div>
      </div>
    );
  }
  const range = INDEX_INFO[ix].range;
  return (
    <FieldScenePreview
      field={field}
      label={`${INDEX_INFO[ix].label}, ${date(obs.date)}`}
      overlayUrl={src}
      corners={obs.corners}
      ramp={ramp}
      rampLabels={range}
      showLegend
      overlayOpacity={0.78}
      showNav
      canPrev={canPrev}
      canNext={canNext}
      onPrev={onPrev}
      onNext={onNext}
      expanded={expanded}
      onExpand={() => setExpanded(true)}
      onCloseExpand={() => setExpanded(false)}
      placeholder={!src ? <span className="spinner" /> : undefined}
    />
  );
}

function TruecolorPreview({
  field,
  sceneId,
  sceneDate,
  corners,
}: {
  field: FieldT;
  sceneId: string | undefined;
  sceneDate: string | undefined;
  corners: Observation["corners"];
}) {
  const { can } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [obs, setObs] = useState<Observation | null>(null);
  const [loading, setLoading] = useState(false);
  const cache = useRef(new Map<string, Observation>());

  useEffect(() => {
    let cancelled = false;
    setObs(null);
    if (!sceneId) return;
    const hit = cache.current.get(sceneId);
    if (hit) { setObs(hit); return; }
    const load = async () => {
      setLoading(true);
      try {
        const existing = await api<Observation[]>(`/fields/${field.id}/observations?index=truecolor`);
        let o = existing.find((x) => x.scene_id === sceneId) ?? null;
        if (!o?.image_url && can("analysis:run")) {
          o = await api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, {
            body: { scene_id: sceneId, index: "truecolor", stretch: "absolute" },
          });
        }
        if (!o || cancelled) return;
        cache.current.set(sceneId, o);
        setObs(o);
      } catch { /* preview optional */ }
      finally { if (!cancelled) setLoading(false); }
    };
    load();
    return () => { cancelled = true; };
  }, [field.id, sceneId, can]);

  const src = useObservationImage(obs);
  const useCorners = obs?.corners ?? corners;

  if (!sceneId) {
    return (
      <div className="fd-preview">
        <div className="fd-preview-placeholder">Satellite preview</div>
      </div>
    );
  }
  return (
    <FieldScenePreview
      field={field}
      label={`Satellite image${sceneDate ? `, ${date(sceneDate)}` : ""}`}
      overlayUrl={src}
      corners={useCorners}
      overlayOpacity={0.92}
      expanded={expanded}
      onExpand={() => setExpanded(true)}
      onCloseExpand={() => setExpanded(false)}
      placeholder={loading || !src ? <span className="spinner" /> : undefined}
    />
  );
}

function useStatusObservations(fieldId: string) {
  const ndvi = useApi<Observation[]>(`/fields/${fieldId}/observations?index=ndvi`, [fieldId]);
  const ndmi = useApi<Observation[]>(`/fields/${fieldId}/observations?index=ndmi`, [fieldId]);
  const ndwi = useApi<Observation[]>(`/fields/${fieldId}/observations?index=ndwi`, [fieldId]);
  const savi = useApi<Observation[]>(`/fields/${fieldId}/observations?index=savi`, [fieldId]);
  const ndre = useApi<Observation[]>(`/fields/${fieldId}/observations?index=ndre`, [fieldId]);
  const byIndex = useMemo(() => ({ ndvi, ndmi, ndwi, savi, ndre }), [ndvi, ndmi, ndwi, savi, ndre]);
  return {
    pick: (index: FieldIndex) => byIndex[index],
    reloadAll: () => STATUS_INDICES.forEach((k) => byIndex[k].reload()),
    loadingAny: STATUS_INDICES.some((k) => byIndex[k].loading && !byIndex[k].data),
  };
}

export function StatusTab({
  field,
  onAddCrop,
  onAddPlanting,
}: {
  field: FieldT;
  onAddCrop?: () => void;
  onAddPlanting?: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const {
    activeIndex: ix,
    setActiveIndex,
    setActiveObservation,
    setMapLayer,
    setIndexLayerVisible,
  } = useWorkspace();
  const [stretch, setStretch] = useState<"absolute" | "relative">("absolute");
  const [cloud, setCloud] = useState(40);
  const [current, setCurrent] = useState<Observation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const autoTried = useRef(new Set<string>());
  const scenes = useApi<Scene[]>(`/fields/${field.id}/scenes?start=${daysAgo(120)}&end=${iso(new Date())}&max_cloud=${cloud}`);
  const statusObs = useStatusObservations(field.id);
  useEffect(() => {
    setMapLayer(mapLayerForIndex(ix));
    setIndexLayerVisible(true);
  }, [field.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const obs = statusObs.pick(ix);
  const byScene = useMemo(() => new Map((obs.data ?? []).map((o) => [o.scene_id, o])), [obs.data]);

  useEffect(() => {
    if (!obs.data?.length) { setCurrent(null); return; }
    const forIndex = obs.data.filter((o) => !o.index || o.index === ix);
    const mappable = forIndex.filter(observationMapReady);
    const pool = mappable.length ? mappable : forIndex;
    const best = pool.reduce((a, b) => (b.valid_fraction > a.valid_fraction ? b : a));
    setCurrent(best.valid_fraction >= 0.55 ? best : pool[pool.length - 1]);
  }, [obs.data, field.id, ix]);

  useEffect(() => { setActiveObservation(current); }, [current, setActiveObservation]);

  const pickIndex = (next: FieldIndex) => {
    if (next === ix) return;
    autoTried.current.delete(`${field.id}:${next}`);
    setCurrent(null);
    setActiveIndex(next);
    setMapLayer(mapLayerForIndex(next));
    setIndexLayerVisible(true);
  };

  // Stats-only rows: fetch PNG + corners for the map preview.
  useEffect(() => {
    const o = current;
    if (!o?.scene_id || !can("analysis:run") || observationMapReady(o)) return;
    if (o.index && o.index !== ix) return;
    const sceneId = o.scene_id;
    let cancelled = false;
    (async () => {
      try {
        const fresh = await api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, {
          body: { scene_id: sceneId, index: ix, stretch },
        });
        if (!cancelled) {
          setCurrent(fresh);
          statusObs.pick(ix).reload();
        }
      } catch {
        /* analyze() / auto flow may surface errors */
      }
    })();
    return () => { cancelled = true; };
  }, [current?.id, current?.scene_id, current?.image_url, ix, stretch, field.id, can]); // eslint-disable-line react-hooks/exhaustive-deps

  const runOne = (scene: Scene | { id: string }) =>
    api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, { body: { scene_id: scene.id, index: ix, stretch } });

  const analyze = async (scene: Scene, auto = false) => {
    const cached = byScene.get(scene.id);
    if (cached && stretch === "absolute" && observationMapReady(cached)) { setCurrent(cached); return; }
    setBusy(scene.id);
    setAutoState(auto ? { scene } : null);
    try {
      const o = await runOne(scene);
      setCurrent(o);
      if (!o.cached) toast(`${auto ? "Latest clear scene" : INDEX_INFO[ix].label} · ${date(scene.date)} computed · 1 credit`);
      setAutoState(null);
      statusObs.reloadAll();
    } catch (e) {
      if (auto) setAutoState({ scene, error: errorMessage(e) });
      else toast(errorMessage(e), true);
    } finally { setBusy(null); }
  };

  // First visit: compute the clearest scene automatically, once per field + index. The satellite's own
  // cloud_cover % is for the whole tile, not this field, so a "clear" scene can still land mostly cloudy
  // over the field once we actually read it (low valid_fraction). Rather than leave the user staring at
  // an "unrepresentative" result, quietly try the next-clearest candidate(s) and keep the best one.
  const [autoState, setAutoState] = useState<{ scene: Scene; error?: string } | null>(null);
  const clearCandidates = useMemo(() => {
    const list = [...(scenes.data ?? [])].sort((a, b) => (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100));
    const under = (max: number) => list.filter((s) => (s.cloud_cover ?? 100) <= max);
    const pool = under(15).length ? under(15) : under(25).length ? under(25) : under(40);
    return pool.slice(0, 8);
  }, [scenes.data]);
  useEffect(() => {
    const key = `${field.id}:${ix}`;
    if (!clearCandidates.length || !can("analysis:run") || busy || autoTried.current.has(key)) return;
    autoTried.current.add(key);
    let stop = false;
    // Ask the server (not possibly-stale state for the previous index) whether anything exists yet.
    api<Observation[]>(`/fields/${field.id}/observations?index=${ix}`).then(async (existing) => {
      const bestExisting = existing.reduce<Observation | null>((a, o) => (!a || o.valid_fraction > a.valid_fraction ? o : a), null);
      if (stop) return;
      // Stats-only rows (e.g. time series) skip auto scene search; hydrate effect renders the map PNG.
      if (bestExisting && bestExisting.valid_fraction >= 0.55) return;
      let best: (Observation & { cached: boolean }) | null = null;
      let spent = 0;
      for (const scene of clearCandidates) {
        if (stop) return;
        setBusy(scene.id);
        setAutoState({ scene });
        try {
          const o = await runOne(scene);
          if (!o.cached) spent++;
          if (!best || o.valid_fraction > best.valid_fraction) best = o;
          if (o.valid_fraction >= 0.6) break; // good enough — stop spending credits on more scenes
        } catch (e) {
          if (!best) setAutoState({ scene, error: errorMessage(e) });
        }
      }
      if (stop) return;
      setBusy(null);
      if (best) {
        setCurrent(best);
        setAutoState(null);
        toast(`Latest clear scene · ${date(best.date)} computed${spent ? ` · ${spent} credit${spent > 1 ? "s" : ""}` : ""}`);
        statusObs.reloadAll();
      }
    }).catch(() => {});
    return () => { stop = true; };
  }, [field.id, ix, clearCandidates]); // eslint-disable-line react-hooks/exhaustive-deps

  const ndviList = statusObs.pick("ndvi").data ?? [];

  const sceneTimeline = useMemo(
    () => [...(obs.data ?? [])].filter(observationMapReady).sort((a, b) => b.date.localeCompare(a.date)),
    [obs.data],
  );
  const sceneIdx = current ? sceneTimeline.findIndex((o) => o.scene_id === current.scene_id) : -1;
  const goScene = (delta: -1 | 1) => {
    const next = sceneIdx + delta;
    if (next >= 0 && next < sceneTimeline.length) setCurrent(sceneTimeline[next]);
  };

  return (
    <>
      <div className="fd-meta-row">
        <button type="button" className="fd-meta-card" onClick={onAddCrop}><Leaf size={16} /><span>Add crop</span></button>
        <button type="button" className="fd-meta-card" onClick={onAddPlanting}><CalendarPlus size={16} /><span>Add planting date</span></button>
        <StatusWeatherStrip fieldId={field.id} fieldName={field.name} />
      </div>

      <div className="fd-index-row fd-index-row-compact">
        <Segmented options={STATUS_INDICES.map((k) => ({ id: k, label: INDEX_INFO[k].label }))} value={ix} onChange={pickIndex} />
        <Segmented options={[{ id: "absolute", label: "Absolute" }, { id: "relative", label: "Contrast" }]} value={stretch} onChange={setStretch} />
      </div>

      <div className="fd-preview-row">
        <IndexPreview
          field={field}
          obs={current}
          ix={ix}
          ramp={indexRampCss(ix)}
          canPrev={sceneIdx > 0}
          canNext={sceneIdx >= 0 && sceneIdx < sceneTimeline.length - 1}
          onPrev={() => goScene(-1)}
          onNext={() => goScene(1)}
        />
        <TruecolorPreview
          field={field}
          sceneId={current?.scene_id}
          sceneDate={current?.date}
          corners={current?.corners ?? null}
        />
      </div>

      <StatusCharts field={field} ndviObs={ndviList} latest={current} />

      {current ? (
        <div className="kv fd-kv-compact">
          <div><span>Mean</span><b>{num(current.mean)}</b></div>
          <div><span>P10 – P90</span><b>{num(current.p10)}–{num(current.p90)}</b></div>
          <div><span>Clear pixels</span><b>{Math.round(current.valid_fraction * 100)}%</b></div>
        </div>
      ) : autoState && !autoState.error ? (
        <Spinner label={`Computing ${INDEX_INFO[ix].label} from the latest clear scene (${date(autoState.scene.date)}, ${Math.round(autoState.scene.cloud_cover ?? 0)}% cloud)…`} />
      ) : autoState?.error ? (
        <Alert tone="warning"><Satellite size={16} /> Couldn’t compute {INDEX_INFO[ix].label} for {date(autoState.scene.date)}: {autoState.error}</Alert>
      ) : obs.loading || statusObs.loadingAny || scenes.loading ? <Spinner /> : !can("analysis:run") ? (
        <Alert tone="info"><Satellite size={16} /> No {INDEX_INFO[ix].label} map yet. Your role can view analyses; an agronomist or admin can run one.</Alert>
      ) : !clearCandidates.length && scenes.data?.length ? (
        <Alert tone="info"><Cloud size={16} /> No scene with ≤ 20% cloud in the last 120 days. Pick one below to compute {INDEX_INFO[ix].label} anyway.</Alert>
      ) : null}
      {current && current.valid_fraction < 0.6 && (
        <Alert tone="warning">
          <Cloud size={16} /> Clouds cover a large part of the field on {date(current.date)} ({Math.round(current.valid_fraction * 100)}% clear pixels).
          Pick another date/tile below, or raise the cloud filter — tile cloud % is for the whole satellite strip, not your field.
        </Alert>
      )}

      <details className="fd-scenes-details">
        <summary>Sentinel-2 scenes · last 120 days</summary>
      <div className="row between" style={{ marginTop: 8 }}>
        <span className="subtle">Pick a date to compute {INDEX_INFO[ix].label}</span>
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
              <span className="cloud"><Cloud size={11} /> {s.cloud_cover != null ? Math.round(s.cloud_cover) : "?"}%{s.mgrs_tile ? ` · ${s.mgrs_tile}` : ""}</span>
              <div style={{ marginTop: 6 }}>{busy === s.id ? <span className="spinner" style={{ width: 14, height: 14 }} /> : o ? <Badge tone="green">{num(o.mean)}</Badge> : <Badge>1 cr</Badge>}</div>
            </button>
          );
        })}
      </div>
      {current && <p className="subtle mono">Scene {current.scene_id}</p>}
      {!can("analysis:run") && <p className="subtle">Your role is read-only for analyses.</p>}
      <Button variant="ghost" size="sm" onClick={() => statusObs.reloadAll()}>Refresh</Button>
      </details>
    </>
  );
}
