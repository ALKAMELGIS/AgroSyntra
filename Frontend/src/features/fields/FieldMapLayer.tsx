import { useEffect, useRef } from "react";
import { fieldView } from "./fieldView";
import { analyse } from "./analyse";
import { zoneColor } from "@/gis/mapStyle";
import { imageUrl, releaseImageUrl, type FieldT, type Observation, type Scene, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { daysAgo, iso } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { liveTiles, resolveLive, useLiveConfig, contrastRange } from "@/lib/live";
import { INDEX_INFO, observationImage, observationMapReady, pickBestObservation, type FieldIndex } from "./indices";
import { zoneName } from "./tabs/ZonesTab";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import { compositeOf, isIndexLayer, useWorkspace, type Composite } from "./workspace";
import { superResOf, type Corners4 } from "./superres";

function obsIndexMatches(o: Observation | null | undefined, indexKey: string): boolean {
  if (!o) return false;
  if (indexKey === "truecolor") return o.index === "truecolor";
  return !o.index || o.index === indexKey;
}

/** Keeps map rasters/zones in sync with the layer picker for the selected field. */
export function FieldMapLayer({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const {
    mapLayer,
    activeIndex,
    activeObservation,
    setActiveObservation,
    setLayers,
    statusOpen,
    contrast,
    detail,
    imageRes,
  } = useWorkspace();
  /** The Satellite tab owns the observation while it is open; otherwise this component drives the map itself. */
  const statusDrivesObs = statusOpen;

  const indexObs = useFieldIndexObservations(field.id);
  const composite = compositeOf(mapLayer);
  const truecolorObs = useApi<Observation[]>(
    composite === "truecolor" ? `/fields/${field.id}/observations?index=truecolor` : null,
    [field.id, composite],
  );

  const indexKey =
    isIndexLayer(mapLayer)
      ? mapLayer.index
      : composite ?? activeIndex;

  const obsForIndex =
    isIndexLayer(mapLayer)
      ? indexObs.pick(mapLayer.index)
      : composite === "truecolor"
        ? truecolorObs
        : null;

  const liveCfg = useLiveConfig();
  const scenes = useApi<Scene[]>(
    isIndexLayer(mapLayer) || mapLayer.kind === "satellite"
      ? `/fields/${field.id}/scenes?start=${daysAgo(120)}&end=${iso(new Date())}&max_cloud=40`
      : null,
    [field.id, mapLayer.kind],
  );
  const zoneMaps = useApi<ZoneMapT[]>(
    mapLayer.kind === "productivity" ? `/fields/${field.id}/zone-maps` : null,
    [field.id, mapLayer.kind],
  );

  /** Concrete, user-visible reason the imagery overlay is missing — surfaced on the map canvas
      itself (via the legend slot) instead of leaving it silently blank when StatusTab isn't open. */
  const needsScenes = isIndexLayer(mapLayer) || mapLayer.kind === "satellite";
  const sceneMessage: string | null =
    needsScenes && !statusDrivesObs
      ? scenes.error
        ? "Couldn't reach the satellite imagery catalog. Try again shortly."
        : !scenes.loading && scenes.data && scenes.data.length === 0
          ? "No cloud-free Sentinel-2 scene found for this field in the last 120 days."
          : null
      : null;

  const hydrating = useRef<string | null>(null);
  const autoStarted = useRef<string | null>(null);
  const overlayUrl = useRef<string | null>(null);

  useEffect(() => {
    autoStarted.current = null;
  }, [field.id, indexKey, mapLayer.kind]);

  useEffect(() => {
    if (statusDrivesObs) return;
    if (!isIndexLayer(mapLayer)) return; // band combinations are drawn live for the timeline's date: nothing to analyse
    const obsData = obsForIndex?.data;
    const autoKey = `${field.id}:${indexKey}`;
    if (autoStarted.current === autoKey || !scenes.data?.length || !can("analysis:run")) return;
    const hasMapReady = obsData?.some(observationMapReady) ?? false;
    if (hasMapReady) return;
    const pick = [...scenes.data].sort((a, b) => (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100))[0];
    if (!pick) return;
    autoStarted.current = autoKey;
    let cancelled = false;
    analyse(field.id, pick.id, indexKey).then((fresh) => {
      if (!cancelled) {
        setActiveObservation(fresh);
        if (isIndexLayer(mapLayer)) indexObs.upsert(fresh);
        else truecolorObs.reload();
      }
    }).catch(() => {
      if (autoStarted.current === autoKey) autoStarted.current = null;
      if (!cancelled) {
        setLayers({
          overlay: null,
          imageryLegend: { title: indexKey === "truecolor" ? "Satellite imagery" : INDEX_INFO[indexKey as FieldIndex].label, message: "Analysis of the latest scene failed. Try a different date or try again shortly." },
        });
      }
    });
    return () => { cancelled = true; };
  }, [obsForIndex?.data, scenes.data, field.id, indexKey, mapLayer.kind, can, setActiveObservation, setLayers, statusDrivesObs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (statusDrivesObs) return;
    if (!isIndexLayer(mapLayer)) return; // band combinations are drawn live for the timeline's date: nothing to analyse
    const obsData = obsForIndex?.data;
    if (obsIndexMatches(activeObservation, indexKey) && observationMapReady(activeObservation)) return;

    if (indexKey === "truecolor") {
      if (!obsData?.length) {
        if (activeObservation && !obsIndexMatches(activeObservation, indexKey)) setActiveObservation(null);
        return;
      }
      const mappable = obsData.filter(observationMapReady);
      const pool = mappable.length ? mappable : obsData;
      const best = pool.reduce((a, b) => (b.valid_fraction > a.valid_fraction ? b : a));
      setActiveObservation(best.valid_fraction >= 0.55 ? best : pool[pool.length - 1]);
      return;
    }

    const want = fieldView(field.id);
    const kept = want.index === indexKey && want.scene_id ? obsData?.find((o) => o.scene_id === want.scene_id && observationMapReady(o)) : undefined;
    const best = kept ?? pickBestObservation(obsData, indexKey as FieldIndex);
    if (best) setActiveObservation(best);
    else if (activeObservation && !obsIndexMatches(activeObservation, indexKey)) setActiveObservation(null);
  }, [obsForIndex?.data, field.id, indexKey, mapLayer.kind, statusDrivesObs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (statusDrivesObs) return;
    if (!isIndexLayer(mapLayer)) return; // band combinations are drawn live for the timeline's date: nothing to analyse
    const o = activeObservation;
    if (!o?.scene_id || !can("analysis:run") || observationMapReady(o)) return;
    if (!obsIndexMatches(o, indexKey)) return;
    const sid = o.scene_id;
    if (hydrating.current === `${indexKey}:${sid}`) return;
    hydrating.current = `${indexKey}:${sid}`;
    let cancelled = false;
    (async () => {
      try {
        const fresh = await analyse(field.id, sid, indexKey);
        if (!cancelled) {
          setActiveObservation(fresh);
          if (isIndexLayer(mapLayer)) indexObs.upsert(fresh);
          else truecolorObs.reload();
        }
      } catch {
        /* Status tab may surface errors */
      } finally {
        if (hydrating.current === `${indexKey}:${sid}`) hydrating.current = null;
      }
    })();
    return () => { cancelled = true; };
  }, [activeObservation?.id, activeObservation?.scene_id, activeObservation?.image_url, indexKey, field.id, can, mapLayer.kind, statusDrivesObs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const clearOverlay = () => {
      overlayUrl.current = null;
    };

    if (mapLayer.kind === "crop" || mapLayer.kind === "yield" || mapLayer.kind === "planting" || mapLayer.kind === "harvest") {
      setLayers({ overlay: null, productivityZones: null, imageryLegend: null });
      return clearOverlay;
    }

    if (mapLayer.kind === "productivity") {
      const zm = zoneMaps.data?.find((z) => z.source !== "sampling");
      if (!zm) {
        setLayers({ overlay: null, productivityZones: null, imageryLegend: null });
        return clearOverlay;
      }
      if (zm.geojson && !zm.image_url) {
        setLayers({
          overlay: null,
          productivityZones: { fc: zm.geojson, n: zm.n_zones },
          imageryLegend: {
            title: "Productivity zones",
            items: zm.zones.map((z) => ({
              color: zoneColor(z.zone_class, zm.n_zones),
              label: `${z.name ?? zoneName(z.zone_class, zm.n_zones)} · ${z.area_ha.toFixed(1)} ha`,
            })),
          },
        });
        return clearOverlay;
      }
      if (!zm.image_url || !zm.corners) {
        setLayers({ overlay: null, productivityZones: null, imageryLegend: null });
        return clearOverlay;
      }
      let cancelled = false;
      const zmImg = zm.image_url;
      imageUrl(zmImg).then((u) => {
        if (cancelled) {
          releaseImageUrl(zmImg);
          return;
        }
        clearOverlay();
        overlayUrl.current = u;
        setLayers({
          productivityZones: null,
          overlay: { url: u, corners: zm.corners! },
          imageryLegend: {
            title: "Relative productivity",
            ramp: "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)",
            labels: ["Low", "High"],
          },
        });
      }).catch(() => setLayers({ overlay: null, productivityZones: null, imageryLegend: null }));
      return () => {
        cancelled = true;
        releaseImageUrl(zmImg);
        clearOverlay();
        setLayers({ overlay: null, productivityZones: null, imageryLegend: null });
      };
    }

    const indexOverlay =
      isIndexLayer(mapLayer)
        ? mapLayer.index
        : composite
          ? composite
          : statusDrivesObs
            ? activeIndex
            : null;

    if (indexOverlay) {
      let cancelled = false;
      const ix = indexOverlay;
      const o = activeObservation;
      const indexMatches = obsIndexMatches(o, ix);

      // LIVE: stream the acquisition as tiles right away (no waiting for an analysis / image download)
      // a band combination shows the date picked on the timeline (any index), else the clearest recent scene
      const liveScene = (indexMatches || composite) && o?.scene_id ? { id: o.scene_id, date: o.date }
        : !statusDrivesObs || composite ? (() => {
          const best = [...(scenes.data ?? [])].sort((a, b) => (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100) || b.date.localeCompare(a.date))[0];
          return best ? { id: best.id, date: best.date } : null;
        })() : null;
      // a date already analysed: its stored image (cached in memory, read ahead by the timeline) shows at once —
      // re-rendering it as live tiles would make every click wait for the server
      const storedReady = indexMatches && o != null && observationMapReady(o);
      // finer classes (10 / 15) exist only as live tiles: the stored image is the 5-class picture
      if (liveCfg && liveScene && (!storedReady || (!contrast && detail !== 5 && !composite))) {
        const range: [number, number] | null = !composite && contrast && indexMatches && o?.p10 != null && o.p90 != null && o.p90 > o.p10
          ? contrastRange(ix as FieldIndex, o.p10, o.p90) : null;
        const t = liveTiles(liveCfg, field, liveScene.id, liveScene.date, ix as FieldIndex | Composite, range, false, detail);
        void resolveLive(t).then((tiles) => {
          if (!cancelled) setLayers({ overlay: { tiles, bounds: t.bounds, tileSize: t.tileSize }, productivityZones: null, imageryLegend: null });
        });
        return () => { cancelled = true; };
      }

      const mapReady = indexMatches && o && observationMapReady(o);

      if (!composite) {
        // the index legend lives in the timeline dock (horizontal, OneSoil-style); only problems go to the map legend slot
        setLayers({
          imageryLegend: sceneMessage && !mapReady ? { title: INDEX_INFO[ix as FieldIndex].label, message: sceneMessage } : null,
          ...(!mapReady ? { overlay: null } : {}),
        });
      } else if (!mapReady) {
        setLayers({
          imageryLegend: !sceneMessage ? null : { title: "Satellite imagery", message: sceneMessage },
          overlay: null,
        });
      }

      if (!mapReady || !o) {
        return () => { cancelled = true; };
      }

      // 5 m (AI-enhanced): the same date and index through the super-resolution model; the 10 m picture stays on
      // the map until the 5 m one is ready, and comes back if it fails
      let held: string | null = null;
      const show = (path: string, corners: Corners4) => imageUrl(path).then((u) => {
        if (cancelled) { releaseImageUrl(path); return; }
        if (held && held !== path) releaseImageUrl(held);
        held = path;
        overlayUrl.current = u;
        setLayers({ overlay: { url: u, corners }, productivityZones: null, imageryLegend: null });
      });
      const obsImg = observationImage(o, contrast);
      void show(obsImg, o.corners!).catch(() => setLayers({ overlay: null }));
      if (imageRes !== 10 && can("analysis:run")) {
        void superResOf(field.id, o.scene_id, o.index, imageRes).then((sr) => {
          if (cancelled) return;
          const path = contrast && sr.contrast_url ? sr.contrast_url : sr.image_url;
          return show(path, sr.corners);
        }).catch(() => undefined);
      }
      return () => {
        cancelled = true;
        if (held) releaseImageUrl(held);
        clearOverlay();
      };
    }

    return clearOverlay;
  }, [
    field.geom_updated_at,
    mapLayer,
    activeIndex,
    statusDrivesObs,
    activeObservation?.id,
    activeObservation?.image_url,
    activeObservation?.corners,
    activeObservation?.index,
    activeObservation?.contrast_url,
    activeObservation?.scene_id,
    activeObservation?.p10,
    contrast,
    detail,
    imageRes,
    liveCfg,
    scenes.data,
    zoneMaps.data,
    sceneMessage,
    setLayers,
  ]);

  useEffect(() => () => {
    overlayUrl.current = null;
  }, [field.id]);

  return null;
}
