import type { StyleSpecification } from "maplibre-gl";
import type { Map as MlMap } from "maplibre-gl";
import { ALL_BASEMAPS, basemapRasterPaint, basemapRasterSource, currentBasemapId, defaultBasemapId, isBasemapAvailable } from "./basemaps";

export const BASEMAP_URL = (import.meta.env.VITE_BASEMAP_URL as string | undefined)
  || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const BASEMAP_ATTRIBUTION = (import.meta.env.VITE_BASEMAP_ATTRIBUTION as string | undefined)
  || "Imagery © Esri, Maxar, Earthstar Geographics";

export function satelliteStyle(basemapId = currentBasemapId()): StyleSpecification {
  const id = basemapId || defaultBasemapId();
  const preset = ALL_BASEMAPS.find((b) => b.id === id && isBasemapAvailable(b))
    ?? ALL_BASEMAPS.find((b) => b.id === defaultBasemapId())
    ?? ALL_BASEMAPS[0];
  return {
    version: 8,
    sources: { sat: basemapRasterSource(preset) },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#0E1210" } },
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
  // keep the basemap exactly where it was in the layer stack (just above the background)
  const order = map.getStyle().layers.map((l) => l.id);
  const at = order.indexOf("sat");
  const before = at >= 0 ? order[at + 1] : order.find((id) => id !== "bg");
  if (map.getLayer("sat")) map.removeLayer("sat");
  if (map.getSource("sat")) map.removeSource("sat");
  map.addSource("sat", spec);
  map.addLayer({ id: "sat", type: "raster", source: "sat", paint: basemapRasterPaint(preset) }, before);
  return true;
}

/** Zone palette, low → high: the same ColorBrewer RdYlGn steps as the index colour standard (red weak, green strong), so a
 *  zone, its row in a table, its legend chip and the report cards always share one colour. */
const ZONE_PALETTES: Record<number, string[]> = {
  2: ["#D73027", "#1A9850"],
  3: ["#D73027", "#FEE08B", "#1A9850"],
  4: ["#D73027", "#FC8D59", "#91CF60", "#1A9850"],
  5: ["#D73027", "#FC8D59", "#FEE08B", "#91CF60", "#1A9850"],
  6: ["#D73027", "#FC8D59", "#FEE08B", "#D9EF8B", "#91CF60", "#1A9850"],
  7: ["#D73027", "#FC8D59", "#FEE08B", "#D9EF8B", "#91CF60", "#1A9850", "#006837"],
};

export function zonePalette(n: number): string[] {
  if (n <= 1) return ["#1A9850"];
  if (n > 7) return ZONE_PALETTES[7].concat(Array(n - 7).fill("#006837"));
  return ZONE_PALETTES[n];
}

export function zoneColorExpr(n: number): any {
  const expr: any[] = ["match", ["get", "zone"]];
  zonePalette(Math.max(n, 2)).forEach((c, i) => expr.push(i + 1, c));
  expr.push("#888");
  return expr;
}

export function zoneColor(cls: number, n: number) {
  return zonePalette(Math.max(n, 2))[cls - 1] ?? "#888";
}

/** Purple-shade palette for variable-rate RESULT maps, visually distinct from the green
 * productivity-zone palette above so a prescription's rate map reads apart from its source zones. */
const RATE_COLORS = ["#F3E8FF", "#E4C9F5", "#D0A3EC", "#B87BE0", "#9A4FD1", "#7A2EB8", "#5A1A94"];

export function rateColorExpr(n: number): any {
  const colors = n <= 3 ? [RATE_COLORS[0], RATE_COLORS[3], RATE_COLORS[5]] : RATE_COLORS.slice(0, n);
  const expr: any[] = ["match", ["get", "zone"]];
  colors.forEach((c, i) => expr.push(i + 1, c));
  expr.push("#888");
  return expr;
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

/** Keep a secondary map (source pane, preview) on the basemap the user picked on the main map. */
export function followBasemap(map: MlMap): () => void {
  const h = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (map.isStyleLoaded()) applyBasemap(map, id); };
  window.addEventListener("ags:basemap", h);
  return () => window.removeEventListener("ags:basemap", h);
}

/** The layers of the drawing and editing tools: always the topmost, so a shape being drawn is never hidden under a
 *  saved layer, a farm filling or an index image added later. */
export const TOOL_LAYERS = ["draft-fill", "draft-line", "draft-pts", "edit-fill", "edit-line", "edit-mid", "edit-vertex"] as const;

/** The layer new content must go under (the first tool layer), so it lands below the drawing tools. */
export function belowTools(map: MlMap): string | undefined {
  return TOOL_LAYERS.find((id) => map.getLayer(id));
}

/** Put the tool layers back on top if anything was added or moved above them (cheap: compares the layer order). */
export function keepToolsOnTop(map: MlMap): void {
  const order = map.getLayersOrder();
  const present = TOOL_LAYERS.filter((id) => map.getLayer(id));
  if (!present.length) return;
  const tail = order.slice(-present.length);
  if (tail.every((id, i) => id === present[i])) return;
  for (const id of present) map.moveLayer(id);
}

/** Elevation for the 3D view: the open AWS Terrain Tiles (Terrarium encoding), draped under the satellite image. */
const DEM_TILES = ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"];
const DEM_ATTR = 'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>';

/** 3D on: the globe projection with its atmosphere, terrain from the elevation tiles, soft relief shading under the fields, tilted camera, rotation by right-drag. */
export function setThreeD(map: MlMap, on: boolean, animate = true): void {
  if (on) {
    if (!map.getSource("ags-dem")) map.addSource("ags-dem", { type: "raster-dem", tiles: DEM_TILES, tileSize: 256, maxzoom: 15, encoding: "terrarium", attribution: DEM_ATTR });
    if (!map.getSource("ags-dem-hs")) map.addSource("ags-dem-hs", { type: "raster-dem", tiles: DEM_TILES, tileSize: 256, maxzoom: 15, encoding: "terrarium" });
    if (!map.getLayer("ags-hillshade")) {
      const firstField = map.getLayersOrder().find((id) => id.startsWith("fields"));
      map.addLayer({ id: "ags-hillshade", type: "hillshade", source: "ags-dem-hs", paint: { "hillshade-exaggeration": 0.35, "hillshade-shadow-color": "#1d2a22" } }, firstField);
    }
    // the whole Earth as a globe: zoomed out it is a sphere in space, zoomed in it flattens into the field view
    map.setProjection({ type: "globe" });
    map.setSky({ "sky-color": "#0b1f3a", "horizon-color": "#9fc4e8", "fog-color": "#d8e6f2", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.4,
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 6, 0.6, 10, 0] });
    map.setTerrain({ source: "ags-dem", exaggeration: 1.6 });
    map.setMaxPitch(78);
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
    map.easeTo({ pitch: 62, bearing: map.getBearing() || -18, duration: animate ? 900 : 0 });
  } else {
    map.setTerrain(null);
    map.setProjection({ type: "mercator" });
    map.setSky({ "atmosphere-blend": 0 });
    if (map.getLayer("ags-hillshade")) map.removeLayer("ags-hillshade");
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.easeTo({ pitch: 0, bearing: 0, duration: animate ? 700 : 0 });
  }
}
