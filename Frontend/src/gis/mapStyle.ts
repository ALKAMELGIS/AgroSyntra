import type { StyleSpecification } from "maplibre-gl";
import type { Map as MlMap } from "maplibre-gl";
import { ALL_BASEMAPS, basemapRasterPaint, basemapRasterSource, defaultBasemapId, isBasemapAvailable } from "./basemaps";

export const BASEMAP_URL = (import.meta.env.VITE_BASEMAP_URL as string | undefined)
  || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const BASEMAP_ATTRIBUTION = (import.meta.env.VITE_BASEMAP_ATTRIBUTION as string | undefined)
  || "Imagery © Esri, Maxar, Earthstar Geographics";

export function satelliteStyle(basemapId = defaultBasemapId()): StyleSpecification {
  const id = basemapId || defaultBasemapId();
  const preset = ALL_BASEMAPS.find((b) => b.id === id && isBasemapAvailable(b))
    ?? ALL_BASEMAPS.find((b) => b.id === defaultBasemapId())
    ?? ALL_BASEMAPS[0];
  return {
    version: 8,
    sources: { sat: basemapRasterSource(preset) },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#0A1628" } },
      { id: "sat", type: "raster", source: "sat", paint: basemapRasterPaint(preset) },
    ],
  };
}

/** Swap the basemap raster source (MapLibre `setTiles` misses tileSize / attribution updates). */
export function applyBasemap(map: MlMap, basemapId: string): boolean {
  const preset = ALL_BASEMAPS.find((b) => b.id === basemapId);
  if (!preset || !isBasemapAvailable(preset)) return false;
  const spec = basemapRasterSource(preset);
  if (!spec.tiles?.length) return false;
  const before = map.getLayer("fields-fill") ? "fields-fill" : map.getLayer("overlay") ? "overlay" : undefined;
  if (map.getLayer("sat")) map.removeLayer("sat");
  if (map.getSource("sat")) map.removeSource("sat");
  map.addSource("sat", spec);
  map.addLayer({ id: "sat", type: "raster", source: "sat", paint: basemapRasterPaint(preset) }, before);
  return true;
}

export const ZONE_COLORS = ["#E9D8A6", "#C9D77E", "#8CC46B", "#4FA65F", "#1F7A4D", "#0B4F35", "#06331F"];

export function zoneColorExpr(n: number): any {
  const colors = n <= 3 ? [ZONE_COLORS[0], ZONE_COLORS[3], ZONE_COLORS[5]] : ZONE_COLORS.slice(0, n);
  const expr: any[] = ["match", ["get", "zone"]];
  colors.forEach((c, i) => expr.push(i + 1, c));
  expr.push("#888");
  return expr;
}

export function zoneColor(cls: number, n: number) {
  const colors = n <= 3 ? [ZONE_COLORS[0], ZONE_COLORS[3], ZONE_COLORS[5]] : ZONE_COLORS.slice(0, n);
  return colors[cls - 1] ?? "#888";
}

/** Continuous red→green productivity ramp, used for zone sets too large/irregular for discrete class colors
 * (e.g. adaptive soil-sampling zones) — colors each zone by its own mean_value rather than a shared class id. */
export const PRODUCTIVITY_RAMP: [number, string][] = [
  [0, "#B42318"], [0.25, "#F04438"], [0.45, "#FDB022"], [0.6, "#FEE08B"],
  [0.75, "#A6D96A"], [0.88, "#32D583"], [1, "#039855"],
];

export function productivityColorExpr(min: number, max: number): any {
  const span = max - min || 1;
  const ramp: any[] = ["interpolate", ["linear"], ["get", "mean_value"]];
  PRODUCTIVITY_RAMP.forEach(([t, c]) => ramp.push(min + t * span, c));
  return ["case", ["has", "mean_value"], ramp, "#888"];
}
