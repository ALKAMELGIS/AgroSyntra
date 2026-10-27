import { useEffect, useRef } from "react";
import { zoneColor } from "@/gis/mapStyle";
import { api, imageUrl, type FieldT, type Observation, type Scene, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, daysAgo, iso, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { INDEX_INFO, indexRampCss, observationMapReady } from "./indices";
import { zoneName } from "./tabs/ZonesTab";
import { useWorkspace } from "./workspace";

/** Keeps map rasters/zones in sync with the layer picker for the selected field. */
export function FieldMapLayer({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const {
    mapLayer,
    activeIndex,
    activeObservation,
    setActiveObservation,
    setLayers,
    fieldPanel,
  } = useWorkspace();
  const statusDrivesObs = fieldPanel === "open";

  const indexKey =
    mapLayer.kind === "vegetation" || mapLayer.kind === "moisture"
      ? mapLayer.index
      : mapLayer.kind === "satellite"
        ? "truecolor"
        : activeIndex;

  const obs = useApi<Observation[]>(
    mapLayer.kind === "vegetation" || mapLayer.kind === "moisture" || mapLayer.kind === "satellite"
      ? `/fields/${field.id}/observations?index=${indexKey}`
      : null,
    [field.id, indexKey, mapLayer.kind],
  );
  const scenes = useApi<Scene[]>(
    mapLayer.kind === "vegetation" || mapLayer.kind === "moisture" || mapLayer.kind === "satellite"
      ? `/fields/${field.id}/scenes?start=${daysAgo(120)}&end=${iso(new Date())}&max_cloud=40`
      : null,
    [field.id, mapLayer.kind],
  );
  const zoneMaps = useApi<ZoneMapT[]>(
    mapLayer.kind === "productivity" ? `/fields/${field.id}/zone-maps` : null,
    [field.id, mapLayer.kind],
  );

  const hydrating = useRef<string | null>(null);
  const autoStarted = useRef(false);
  const overlayUrl = useRef<string | null>(null);

  useEffect(() => {
    autoStarted.current = false;
    if (statusDrivesObs) return;
    if (mapLayer.kind === "vegetation" || mapLayer.kind === "moisture" || mapLayer.kind === "satellite") {
      setActiveObservation(null);
    }
  }, [field.id, indexKey, mapLayer.kind, setActiveObservation, statusDrivesObs]);

  useEffect(() => {
    if (statusDrivesObs) return;
    if (mapLayer.kind !== "vegetation" && mapLayer.kind !== "moisture" && mapLayer.kind !== "satellite") return;
    if (autoStarted.current || obs.data?.length || !scenes.data?.length || !can("analysis:run")) return;
    const pick = [...scenes.data].sort((a, b) => (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100))[0];
    if (!pick) return;
    autoStarted.current = true;
    let cancelled = false;
    api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, {
      body: { scene_id: pick.id, index: indexKey, stretch: "absolute" },
    }).then((fresh) => {
      if (!cancelled) {
        setActiveObservation(fresh);
        obs.reload();
      }
    }).catch(() => { autoStarted.current = false; });
    return () => { cancelled = true; };
  }, [obs.data, scenes.data, field.id, indexKey, mapLayer.kind, can, setActiveObservation, obs, statusDrivesObs]);

  useEffect(() => {
    if (statusDrivesObs) return;
    if (mapLayer.kind !== "vegetation" && mapLayer.kind !== "moisture" && mapLayer.kind !== "satellite") return;
    if (!obs.data?.length) return;
    if (activeObservation?.index === indexKey || (indexKey === "truecolor" && activeObservation?.index === "truecolor")) return;
    const mappable = obs.data.filter(observationMapReady);
    const pool = mappable.length ? mappable : obs.data;
    const best = pool.reduce((a, b) => (b.valid_fraction > a.valid_fraction ? b : a));
    setActiveObservation(best.valid_fraction >= 0.55 ? best : pool[pool.length - 1]);
  }, [obs.data, field.id, indexKey, mapLayer.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (statusDrivesObs) return;
    if (mapLayer.kind !== "vegetation" && mapLayer.kind !== "moisture" && mapLayer.kind !== "satellite") return;
    const o = activeObservation;
    if (!o?.scene_id || !can("analysis:run") || observationMapReady(o)) return;
    const sid = o.scene_id;
    if (o.index && o.index !== indexKey && !(indexKey === "truecolor" && o.index === "truecolor")) return;
    if (hydrating.current === sid) return;
    hydrating.current = sid;
    let cancelled = false;
    (async () => {
      try {
        const fresh = await api<Observation & { cached: boolean }>(`/fields/${field.id}/analysis`, {
          body: { scene_id: sid, index: indexKey, stretch: "absolute" },
        });
        if (!cancelled) {
          setActiveObservation(fresh);
          obs.reload();
        }
      } catch {
        /* Status tab may surface errors */
      } finally {
        if (hydrating.current === sid) hydrating.current = null;
      }
    })();
    return () => { cancelled = true; };
  }, [activeObservation?.id, activeObservation?.scene_id, activeObservation?.image_url, indexKey, field.id, can, mapLayer.kind, statusDrivesObs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const clearOverlay = () => {
      if (overlayUrl.current?.startsWith("blob:")) URL.revokeObjectURL(overlayUrl.current);
      overlayUrl.current = null;
    };

    if (mapLayer.kind === "crop" || mapLayer.kind === "yield" || mapLayer.kind === "planting" || mapLayer.kind === "harvest") {
      setLayers({ overlay: null, zones: null, legend: null });
      return clearOverlay;
    }

    if (mapLayer.kind === "productivity") {
      const zm = zoneMaps.data?.[0];
      if (!zm) {
        setLayers({ overlay: null, zones: null, legend: null });
        return clearOverlay;
      }
      if (zm.geojson && !zm.image_url) {
        setLayers({
          overlay: null,
          zones: { fc: zm.geojson, n: zm.n_zones },
          legend: {
            title: "Productivity zones",
            items: zm.zones.map((z) => ({
              color: zoneColor(z.zone_class, zm.n_zones),
              label: `${zoneName(z.zone_class, zm.n_zones)} · ${z.area_ha.toFixed(1)} ha`,
            })),
          },
        });
        return clearOverlay;
      }
      if (!zm.image_url || !zm.corners) {
        setLayers({ overlay: null, zones: null, legend: null });
        return clearOverlay;
      }
      let cancelled = false;
      imageUrl(zm.image_url).then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        clearOverlay();
        overlayUrl.current = u;
        setLayers({
          zones: null,
          overlay: { url: u, corners: zm.corners! },
          legend: {
            title: "Relative productivity",
            ramp: "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)",
            labels: ["Low", "High"],
          },
        });
      }).catch(() => setLayers({ overlay: null, zones: null, legend: null }));
      return () => {
        cancelled = true;
        clearOverlay();
        setLayers({ overlay: null, zones: null, legend: null });
      };
    }

    const indexOverlay =
      mapLayer.kind === "vegetation" || mapLayer.kind === "moisture"
        ? mapLayer.index
        : mapLayer.kind === "satellite"
          ? "truecolor"
          : statusDrivesObs
            ? activeIndex
            : null;

    if (indexOverlay) {
      let cancelled = false;
      const o = activeObservation;
      const ix = indexOverlay;
      if (!o || (o.index && o.index !== ix && !(ix === "truecolor" && o.index === "truecolor")) || !observationMapReady(o)) {
        return;
      }
      imageUrl(o.image_url!).then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        clearOverlay();
        overlayUrl.current = u;
        const r = o.range;
        if (ix === "truecolor") {
          setLayers({
            overlay: { url: u, corners: o.corners! },
            zones: null,
            legend: null,
          });
        } else {
          setLayers({
            overlay: { url: u, corners: o.corners! },
            zones: null,
            legend: {
              title: `${INDEX_INFO[ix as keyof typeof INDEX_INFO].label} · ${date(o.date)}`,
              ramp: indexRampCss(ix as keyof typeof INDEX_INFO),
              labels: r ? [num(r[0]), num(r[1])] : INDEX_INFO[indexOverlay as keyof typeof INDEX_INFO].range,
            },
          });
        }
      }).catch(() => setLayers({ overlay: null, legend: null }));
      return () => {
        cancelled = true;
        clearOverlay();
      };
    }

    return clearOverlay;
  }, [
    mapLayer,
    activeIndex,
    statusDrivesObs,
    activeObservation?.id,
    activeObservation?.image_url,
    activeObservation?.corners,
    activeObservation?.index,
    zoneMaps.data,
    setLayers,
  ]);

  useEffect(() => () => {
    if (overlayUrl.current?.startsWith("blob:")) URL.revokeObjectURL(overlayUrl.current);
    overlayUrl.current = null;
  }, [field.id]);

  return null;
}
