import type { StyleSpecification } from "maplibre-gl";
import type { Map as MlMap } from "maplibre-gl";
import { ALL_BASEMAPS, basemapRasterPaint, basemapRasterSource, currentBasemapId, defaultBasemapId, isBasemapAvailable } from "./basemaps";

export const BASEMAP_URL = (import.meta.env.VITE_BASEMAP_URL as string | undefined)
  || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const BASEMAP_ATTRIBUTION = (import.meta.env.VITE_BASEMAP_ATTRIBUTION as string | undefined)
  || "Imagery © Esri, Maxar, Earthstar Geographics";

/** Web Mercator at every zoom, kept inside the globe projection (see setThreeD): the map starts in it, so going to 3D
 *  never has to rebuild the projection (which reloads every tile: a flash). Drawn exactly as Web Mercator. */
const MERCATOR = ["interpolate", ["linear"], ["zoom"], -100, "vertical-perspective", -99, "mercator"];

export function satelliteStyle(basemapId = currentBasemapId(), globeReady = false): StyleSpecification {
  const id = basemapId || defaultBasemapId();
  const preset = ALL_BASEMAPS.find((b) => b.id === id && isBasemapAvailable(b))
    ?? ALL_BASEMAPS.find((b) => b.id === defaultBasemapId())
    ?? ALL_BASEMAPS[0];
  return {
    version: 8,
    ...(globeReady ? { projection: { type: MERCATOR as unknown as "mercator" } } : {}),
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
const PRODUCTIVITY_RAMP: [number, string][] = [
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
const TOOL_LAYERS = ["draft-fill", "draft-line", "draft-pts", "edit-fill", "edit-line", "edit-mid", "edit-vertex"] as const;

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

/**
 * 3D on: the globe projection with its atmosphere, terrain from the elevation tiles, soft relief shading under the fields,
 * a tilted camera, rotation by right-drag. 3D off: Web Mercator, flat.
 *
 * The change is one continuous move (1.2 s, eased), never a cut: the projection is blended from one to the other at the
 * camera's own zoom (an interpolate expression whose stops slide past the current zoom frame by frame, so the mix of
 * globe and Mercator goes 0 → 1), the terrain rises from flat (exaggeration 0 → 1.6) or sinks back before it is removed,
 * the relief shading fades, and the camera tilts at the same time. Sources are added before the move, so no tile pops
 * in mid-way. A new toggle stops the running one where it is; reduced motion makes it instant.
 */
const EXAGGERATION = 1.6;
const anims = new WeakMap<MlMap, number>();
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** The projection at the current zoom, `merc` = share of Web Mercator (1 = flat, 0 = the globe). */
const blend = (zoom: number, merc: number) => ["interpolate", ["linear"], ["zoom"], zoom - merc, "vertical-perspective", zoom - merc + 1, "mercator"];
/** MapLibre's own globe preset: the sphere up to zoom 10, Mercator from 12. */
const GLOBE = ["interpolate", ["linear"], ["zoom"], 10, "vertical-perspective", 12, "mercator"];

/**
 * Change the projection without rebuilding it. `map.setProjection` with a new expression replaces the projection object
 * and reloads every tile (a flash each frame of an animation); the globe projection's own type, updated in place, only
 * re-evaluates. The first call puts a globe projection in place (once), every later one is in place.
 */
function projectionTo(map: MlMap, type: unknown[]): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const style = (map as any).style;
  const gp = style?.projection;
  if (gp && typeof gp.setProjection === "function" && typeof gp.updateTransitions === "function" && Array.isArray(style.stylesheet?.projection?.type)) {
    gp.setProjection({ type });
    gp.updateTransitions({ now: performance.now(), transition: { duration: 0, delay: 0 } });
    style.stylesheet.projection = { type };
    map.triggerRepaint();
    return;
  }
  map.setProjection({ type: type as unknown as "mercator" });
}

/**
 * Change the terrain's exaggeration without rebuilding it. `map.setTerrain` destroys the terrain and its
 * render-to-texture pipeline and makes new ones on every call (a stutter and a flash each frame of an animation); the
 * live terrain's own exaggeration, changed in place, is read by the next frame's shaders and elevation lookups.
 */
function terrainTo(map: MlMap, ex: number): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = (map as any).terrain;
  if (t && typeof t.exaggeration === "number") {
    t.exaggeration = ex;
    t.options = { ...t.options, exaggeration: ex };
    if (t.coverage) { t.coverage.exaggeration = ex; t.coverage.reset?.(); }
    t.resetElevationCache?.();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (map as any).painter?.markTerrainDepthDirty?.();
    map.triggerRepaint();
    return;
  }
  map.setTerrain({ source: "ags-dem", exaggeration: ex });
}

/** keepCamera: the user is turning the map with the right mouse button — the globe and terrain blend in, the camera stays theirs */
export function setThreeD(map: MlMap, on: boolean, animate = true, keepCamera = false): void {
  const prev = anims.get(map);
  if (prev) cancelAnimationFrame(prev);
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const instant = !animate || reduce;
  if (!map.getSource("ags-dem")) map.addSource("ags-dem", { type: "raster-dem", tiles: DEM_TILES, tileSize: 256, maxzoom: 15, encoding: "terrarium", attribution: DEM_ATTR });
  if (!map.getSource("ags-dem-hs")) map.addSource("ags-dem-hs", { type: "raster-dem", tiles: DEM_TILES, tileSize: 256, maxzoom: 15, encoding: "terrarium" });
  if (on && !map.getLayer("ags-hillshade")) {
    const firstField = map.getLayersOrder().find((id) => id.startsWith("fields"));
    map.addLayer({ id: "ags-hillshade", type: "hillshade", source: "ags-dem-hs", paint: { "hillshade-exaggeration": 0, "hillshade-shadow-color": "#1d2a22" } }, firstField);
  }
  if (on) {
    map.setSky({ "sky-color": "#0b1f3a", "horizon-color": "#9fc4e8", "fog-color": "#d8e6f2", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.4,
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 6, 0.6, 10, 0] });
    map.setMaxPitch(78);
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
  } else {
    // right-drag stays on in 2D: turning or tilting the map is how 3D starts (GisMap switches to 3D on it)
    map.touchZoomRotate.disableRotation();
  }
  const finish = () => {
    anims.delete(map);
    if (on) {
      projectionTo(map, GLOBE); // the globe preset: a sphere from space, flattening into the field view
      terrainTo(map, EXAGGERATION);
      if (map.getLayer("ags-hillshade")) map.setPaintProperty("ags-hillshade", "hillshade-exaggeration", 0.35);
    } else {
      map.setTerrain(null);
      projectionTo(map, MERCATOR); // Web Mercator at every zoom (drawn by the globe projection's Mercator side)
      map.setSky({ "atmosphere-blend": 0 });
      if (map.getLayer("ags-hillshade")) map.removeLayer("ags-hillshade");
    }
  };
  // the terrain exists from the first frame (flat), so it is built once and only its height changes afterwards
  if (on && !map.getTerrain()) map.setTerrain({ source: "ags-dem", exaggeration: 0 });
  if (instant) { if (!keepCamera) map.easeTo({ pitch: on ? 62 : 0, bearing: on ? map.getBearing() || -18 : 0, duration: 0 }); finish(); return; }
  // share of Mercator: the globe preset is the sphere up to zoom 10 and Mercator from 12, so the move ends exactly on it
  const preset = (z: number) => Math.max(0, Math.min(1, (z - 10) / 2));
  const startEx = map.getTerrain()?.exaggeration ?? 0;
  let t0 = 0;
  const D = 1200;
  const frame = () => {
    if (!t0) { // start: the camera and the blend begin together
      t0 = performance.now();
      if (!keepCamera) map.easeTo({ pitch: on ? 62 : 0, bearing: on ? map.getBearing() || -18 : 0, duration: D, easing: ease });
    }
    const k = ease(Math.min(1, (performance.now() - t0) / D));
    const z = map.getZoom();
    try {
      projectionTo(map, blend(z, on ? 1 - k * (1 - preset(z)) : preset(z) + k * (1 - preset(z))));
      terrainTo(map, on ? EXAGGERATION * k : startEx * (1 - k));
      if (map.getLayer("ags-hillshade")) map.setPaintProperty("ags-hillshade", "hillshade-exaggeration", 0.35 * (on ? k : 1 - k));
    } catch { /* the style is being replaced: the end state is set below */ }
    if (k < 1) anims.set(map, requestAnimationFrame(frame));
    else finish();
  };
  // going to 3D, the elevation of the view is loaded first (at most 400 ms), so the ground rises in one piece instead of
  // tile by tile
  if (on && !map.isSourceLoaded("ags-dem")) {
    const go = () => { window.clearTimeout(timer); map.off("sourcedata", check); if (anims.get(map) === -1) anims.set(map, requestAnimationFrame(frame)); };
    const check = () => { if (map.isSourceLoaded("ags-dem")) go(); };
    const timer = window.setTimeout(go, 400);
    map.on("sourcedata", check);
    anims.set(map, -1);
    return;
  }
  anims.set(map, requestAnimationFrame(frame));
}
