import maplibregl, { ATTRIBUTION, foldAttribution } from "@/gis/maplibre";
import { type GeoJSONSource, type LngLatBoundsLike, type Map as MlMap, type MapMouseEvent, type MapTouchEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Box, Check, Columns2, Search, Circle, Scan, CloudSun, Crosshair, Eye, EyeOff, Hand, Layers, LocateFixed, Magnet, Minus, MousePointer2, Move, PenLine, Pentagon, Plus, Redo2, RotateCw, Scaling, Square, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { filtered, filterKey, installClassFilterProtocol, useClassFilter } from "./classFilter";
import { liveMaxZoom } from "@/lib/live";
import { authHeaders, type Corners, type FieldT } from "@/lib/api";
import { ha as fmtHa, ndviColor } from "@/lib/format";
import {
  ALL_BASEMAPS, ESRI_BASEMAPS, isBasemapAvailable, MAPBOX_BASEMAPS, currentBasemapId, FALLBACK_BASEMAP_ID, pickBasemapId, basemapThumb,
} from "./basemaps";
import { applyBasemap, keepToolsOnTop, setThreeD, productivityColorExpr, rateColorExpr, satelliteStyle, zoneColorExpr } from "./mapStyle";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import type { Place } from "@/lib/places";
import { MapSearch } from "./MapSearch";
import type { FieldWeather } from "@/lib/weather";
import { formatTemp, formatWindMs, windArrow } from "@/lib/weather";
import { IndexMapLegend } from "./IndexMapLegend";
import { WeatherMapPanel } from "./WeatherMapPanel";
import type { LayerKey, LayerState, MapTool, ZoneLayer } from "@/features/fields/workspace";
import { defaultLayerState } from "@/features/fields/workspace";
import {
  asCircle, centroidOf, geodesicAreaHa, circle, constrain45, dedupe, distanceM, type DrawShape, fmtLen, type LngLat, pathLengthM, type Projector, type Px, rectangle,
  rotate, scale, simplify, type SnapKind, snapPoint, translate,
} from "./drawTools";
import "./gis.css";

/** Raster drawn over the selected field: a pre-rendered image (url + corners) or live XYZ/WMS tiles (Sentinel-2 streamed). */
export type Overlay = { url?: string; corners?: Corners; tiles?: string[]; bounds?: [number, number, number, number]; tileSize?: number; opacity?: number; /** the index it draws: a class filter of another index leaves it whole */ index?: string } | null;

type Props = {
  fields: FieldT[];
  selectedId?: string | null;
  bulkSelectedIds?: string[];
  onSelect?: (id: string) => void;
  overlay?: Overlay;
  /** Live index filling for every field (farm map), drawn under the selected field's overlay. */
  farmOverlay?: Overlay;
  /** fields drawn with a view of their own (index, date, scale), over the farm fill */
  fieldOverlays?: { id: string; tiles: string[]; bounds?: [number, number, number, number]; tileSize?: number; index?: string }[];
  /** play the dates: one overlay per date, all loaded first; `at` is the one shown; `onLoaded` counts the ready ones */
  playback?: { key: string; frames: Overlay[]; at: number; onLoaded?: (n: number) => void } | null;
  zones?: ZoneLayer;
  /** A zone class picked in the legend: it stays at full colour, the others fade. */
  zoneFocus?: number | null;
  points?: GeoJSON.FeatureCollection | null;
  notes?: GeoJSON.FeatureCollection | null;
  /** Fleet & live tracking: machines, the selected machine's track (segments with speed `v` / working `w`), worked area, replay marker. */
  fleet?: FleetLayer | null;
  onAssetClick?: (id: string) => void;
  /** Click on a note pin (properties.id). */
  onNoteClick?: (id: string) => void;
  /** Field navigation: my GPS position (+accuracy, m) and the target I'm walking to. */
  nav?: { me: [number, number, number] | null; target: [number, number] | null; follow?: boolean } | null;
  /** On-farm strip-trial design (control/treatment bands), drawn as a thin-lined overlay above `zones`. */
  trialStrips?: GeoJSON.FeatureCollection | null;
  drawing?: boolean;
  /** Select mode while drawing: a field clicked on the map is handed over to be edited (moved, reshaped). */
  onDrawSelectField?: (id: string) => void;
  onDrawComplete?: (geom: GeoJSON.Polygon) => void;
  onDrawCancel?: () => void;
  onMapClick?: (lngLat: [number, number]) => void;
  /** Called first on a plain click (no drawing or tool): true = handled (a 3D model element was picked). */
  onPick?: (pt: { x: number; y: number }, ev: MouseEvent) => boolean;
  /** Fit to this bbox whenever `fitKey` changes (falls back to `selectedId`). */
  /** Extra content at the top of the layers panel (the organisation's GIS data layers). */
  layersPanelTop?: ReactNode;
  /** more buttons at the foot of the map tool column (e.g. weather tools) */
  extraControls?: ReactNode;
  fitTo?: [number, number, number, number] | null;
  fitKey?: string | null;
  /** Extra bottom padding (px) for fits — room for UI floating over the map bottom (date strip, phone sheet). */
  fitPaddingBottom?: number;
  /** A just-drawn AOI: its outer boundary is drawn above every layer (white edge on a dark casing) until it is saved. */
  aoi?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  showControls?: boolean;
  onReady?: (map: MlMap) => void;
  /** Hectares still allowed on the current plan (null/undefined = unlimited). Drives live red/normal feedback while drawing. */
  remainingHa?: number | null;
  /** When set, shows field weather chip + panel (centroid forecast). */
  weatherField?: { id: string; name: string } | null;
  /** Opens the split view (two dates or indices of the selected field side by side); the button shows only with it. */
  onSplitView?: () => void;
  /** Labels for each field (empty string = hidden); rendered as HTML so any script (Arabic, …) shows. */
  fieldLabels?: { id: string; text: string; sub?: string }[];
  /** Index raster legend — anchored on the map canvas (bottom-left). */
  indexLegend?: { title: string; ramp: string; labels: [string, string] } | null;
  /** Layer manager state (visibility / opacity by group). */
  layerState?: LayerState;
  onLayerStateChange?: (s: LayerState) => void;
  /** Interactive tool (point pick, line drawing, boundary vertex editing). */
  tool?: MapTool | null;
  onToolCancel?: () => void;
};


const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function fieldsFC(fields: FieldT[], selected?: string | null, bulk?: string[]): GeoJSON.FeatureCollection {
  const bulkSet = new Set(bulk ?? []);
  return {
    type: "FeatureCollection",
    features: fields.map((f) => ({
      type: "Feature",
      id: f.id,
      geometry: f.geometry,
      properties: { id: f.id, name: f.name, color: f.display?.color ?? ndviColor(f.latest_ndvi), selected: f.id === selected, bulk: bulkSet.has(f.id),
        op: f.display?.opacity ?? 0.28, outline: f.display?.outline ?? "", lw: f.display?.width ?? 1.3, img: !!f.latest_ndvi_date },
    })),
  };
}

/** A point well inside the largest polygon (centroid of its largest ring, nudged to the bbox centre if it falls outside). */
function labelPoint(g: GeoJSON.Geometry): [number, number] | null {
  const polys: number[][][][] = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  if (!polys.length) return null;
  let best: number[][] = polys[0][0];
  let bestA = 0;
  for (const p of polys) {
    const a = Math.abs(geodesicAreaHa(p[0] as [number, number][]));
    if (a > bestA) { bestA = a; best = p[0]; }
  }
  let cx = 0, cy = 0, a2 = 0;
  for (let i = 0; i < best.length - 1; i++) {
    const [x1, y1] = best[i], [x2, y2] = best[i + 1];
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f; cy += (y1 + y2) * f; a2 += f;
  }
  if (Math.abs(a2) < 1e-14) return [best[0][0], best[0][1]];
  return [cx / (3 * a2), cy / (3 * a2)];
}

/** A finger, not a mouse (phones, tablets, the Android and iPhone apps): bigger corners to grab. */
const COARSE = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
/** Below this zoom a click while drawing zooms toward the spot instead of adding a corner. */
const MIN_DRAW_ZOOM = 12;
/** First view for an account without fields: the Gulf, where AgroSyntra's farms are (fields, once added, are fitted). */
const START_VIEW = { center: [55.0, 24.3] as [number, number], zoom: 6.4 };

type LabelSpec = { key: string; at: [number, number]; text: string; sub?: string; cls: string };

export type FleetMarker = { id: string; lon: number; lat: number; heading: number | null; status: string; color: string; name: string; sub?: string };
export type FleetLayer = {
  assets: FleetMarker[];
  selectedId?: string | null;
  track?: GeoJSON.FeatureCollection | null;
  coverage?: GeoJSON.FeatureCollection | null;
  /** As-applied check: polygons with property kind = "overlap" | "gap". */
  quality?: GeoJSON.FeatureCollection | null;
  playhead?: { lon: number; lat: number; heading: number | null } | null;
};
const FLEET_STATUS_COLOR = ["match", ["get", "status"], "working", "#167046", "moving", "#2E90FA", "idle", "#F79009", "off", "#98A2B3", "offline", "#475467", "#667085"];

/** Direction arrow drawn once into the map sprite (no sprite server needed). */
function fleetArrow(): ImageData {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d")!;
  g.translate(s / 2, s / 2);
  g.beginPath();
  g.moveTo(0, -26);
  g.lineTo(13, 4);
  g.lineTo(0, -3);
  g.lineTo(-13, 4);
  g.closePath();
  g.fillStyle = "#ffffff";
  g.strokeStyle = "rgba(16,24,40,.55)";
  g.lineWidth = 3;
  g.stroke();
  g.fill();
  return g.getImageData(0, 0, s, s);
}

/** HTML labels as MapLibre markers, diffed by key. Works without a glyph server and renders every script. */
function useHtmlLabels(map: MlMap | null, specs: LabelSpec[], visible: boolean) {
  const markers = useRef(new Map<string, { m: maplibregl.Marker; text: string; sub?: string }>());
  useEffect(() => {
    if (!map) return;
    const keep = new Set<string>();
    for (const s of visible ? specs : []) {
      keep.add(s.key);
      const cur = markers.current.get(s.key);
      if (cur && cur.text === s.text && cur.sub === s.sub) { cur.m.setLngLat(s.at); continue; }
      cur?.m.remove();
      const el = document.createElement("div");
      el.className = `map-label ${s.cls}`;
      const t = document.createElement("span");
      t.className = "map-label-text";
      t.textContent = s.text;
      el.appendChild(t);
      if (s.sub) {
        const sub = document.createElement("span");
        sub.className = "map-label-sub";
        sub.textContent = s.sub;
        el.appendChild(sub);
      }
      const m = new maplibregl.Marker({ element: el }).setLngLat(s.at).addTo(map);
      markers.current.set(s.key, { m, text: s.text, sub: s.sub });
    }
    for (const [k, v] of markers.current) if (!keep.has(k)) { v.m.remove(); markers.current.delete(k); }
  }, [map, specs, visible]);
  useEffect(() => () => { markers.current.forEach((v) => v.m.remove()); markers.current.clear(); }, []);
}

/** Label decluttering: after each move, labels that would overlap a higher-priority one are hidden
 * (selected > machines > fields > zones), so the map never shows text written over text. */
const LABEL_RANK = (el: Element) => (el.classList.contains("is-selected") ? 0 : el.classList.contains("map-label--fleet") ? 1 : el.classList.contains("map-label--field") ? 2 : 3);
type Box = { left: number; right: number; top: number; bottom: number };
function useLabelDeclutter(map: MlMap | null, icons: [number, number][]) {
  const iconsRef = useRef(icons);
  iconsRef.current = icons;
  useEffect(() => {
    if (!map) return;
    let raf = 0;
    const run = () => {
      raf = 0;
      const els = [...map.getContainer().querySelectorAll<HTMLElement>(".map-label")].sort((a, b) => LABEL_RANK(a) - LABEL_RANK(b));
      const placed: Box[] = [];
      // machine icons are drawn by the map itself: no label may sit on one (except a selected label)
      const cr = map.getContainer().getBoundingClientRect();
      const iconBoxes: Box[] = iconsRef.current.map((ll) => { const pt = map.project(ll); const x = cr.left + pt.x, y = cr.top + pt.y; return { left: x - 13, right: x + 13, top: y - 13, bottom: y + 13 }; });
      // and none hides under the map's own buttons
      for (const c of map.getContainer().parentElement?.querySelectorAll<HTMLElement>(".gis-controls, .gis-map-tools, .gis-tools-col") ?? []) {
        for (const b of c.children) { const r = b.getBoundingClientRect(); if (r.width) iconBoxes.push(r); }
      }
      const overlaps = (r: Box, list: Box[]) => list.some((q) => r.left < q.right + 2 && r.right > q.left - 2 && r.top < q.bottom + 1 && r.bottom > q.top - 1);
      for (const el of els) {
        const boxes = [...el.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
        const hit = boxes.some((r) => overlaps(r, placed) || (!el.classList.contains("is-selected") && overlaps(r, iconBoxes)));
        el.classList.toggle("is-culled", hit);
        if (!hit) placed.push(...boxes);
      }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(run); };
    map.on("render", queue);
    const mo = new MutationObserver(queue);
    mo.observe(map.getContainer(), { childList: true, subtree: true });
    queue();
    return () => { cancelAnimationFrame(raf); mo.disconnect(); map.off("render", queue); };
  }, [map]);
}

const LAYER_LABELS: Record<LayerKey, string> = {
  fields: "Field boundaries", labels: "Field labels", imagery: "Satellite / index imagery", zones: "Zones & prescriptions",
  trial: "Trial strips", samples: "Soil samples", notes: "Scouting notes", fleet: "Machines (fleet)",
};

export function GisMap(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [mapObj, setMapObj] = useState<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(START_VIEW.zoom);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; id: string } | null>(null);
  const wxPath = p.weatherField?.id ? `/fields/${p.weatherField.id}/weather` : null;
  const wx = useApi<FieldWeather>(wxPath, [p.weatherField?.id]);
  const [basemapId, setBasemapId] = useState(() => {
    return currentBasemapId();
  });
  const [basemapTileError, setBasemapTileError] = useState<string | null>(null);
  const cbs = useRef(p);
  cbs.current = p;
  const panelRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchNear, setSearchNear] = useState<[number, number] | null>(null);
  const searchPin = useRef<maplibregl.Marker | null>(null);
  const ls = p.layerState ?? defaultLayerState;
  const lsRef = useRef(ls);
  lsRef.current = ls;

  // ---- boundary editing state (MultiPolygon rings without the closing vertex)
  const [edit, setEdit] = useState<number[][][][] | null>(null);
  const editHistory = useRef<number[][][][][]>([]);
  const dragging = useRef<{ p: number; r: number; i: number } | null>(null);
  const editRef = useRef(edit);
  editRef.current = edit;

  // ---- drawing tools: shape, snapping, live cursor (rubber band, readout, snap marker)
  const [shape, setShapeState] = useState<DrawShape>(() => { try { return (localStorage.getItem("ags.draw.shape") as DrawShape) || "polygon"; } catch { return "polygon"; } });
  const setShape = (s: DrawShape) => { setShapeState(s); setDraft([]); try { localStorage.setItem("ags.draw.shape", s); } catch { /* storage blocked */ } };
  const [snapOn, setSnapState] = useState(() => { try { return localStorage.getItem("ags.draw.snap") !== "0"; } catch { return true; } });
  const setSnapOn = (v: boolean) => { setSnapState(v); try { localStorage.setItem("ags.draw.snap", v ? "1" : "0"); } catch { /* storage blocked */ } };
  const [cursor, setCursor] = useState<{ ll: LngLat; px: Px; snap: SnapKind | null; shift: boolean } | null>(null);
  const [editMode, setEditMode] = useState<"vertices" | "move" | "pan">("vertices");
  /** While drawing: Draw adds points, Pan only moves the map (the drawing so far is kept), Select picks a field to edit. */
  const [mode, setMode] = useState<"draw" | "pan" | "select">("draw");
  /** 3D view (terrain + tilt), remembered per browser. */
  const [threeD, setThreeDState] = useState(() => { try { return localStorage.getItem("ags.map.3d") === "1"; } catch { return false; } });
  const lockRef = useRef<() => void>(() => {});
  const shapeDrag = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const [, setViewTick] = useState(0);
  const [xform, setXform] = useState<null | "rotate" | "scale">(null);
  const [xval, setXval] = useState("");
  const [limitHit, setLimitHit] = useState<string | null>(null);
  const editRedo = useRef<number[][][][][]>([]);
  const draftRedo = useRef<LngLat[]>([]);
  const freehand = useRef<LngLat[] | null>(null);
  const moveFrom = useRef<LngLat | null>(null);
  /** dragging a circle's radius handle (r) or its centre (c) */
  const circDrag = useRef<{ kind: "r" | "c"; c: LngLat; n: number; from?: LngLat } | null>(null);
  const hoverVertex = useRef<{ p: number; r: number; i: number } | null>(null);
  const finishRef = useRef<(ring?: LngLat[] | null) => void>(() => {});
  const pushHist = (prev: number[][][][]) => { editHistory.current.push(prev); editRedo.current = []; };

  const tool = p.tool ?? null;
  const drawingPolygon = !!p.drawing;
  const drawingLine = tool?.kind === "line";
  const drawing = drawingPolygon || drawingLine;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const live = useRef({ shape, snapOn, draft: [] as LngLat[], editMode, mode, fields: p.fields, editFieldId: null as string | null });
  live.current = { shape, snapOn, draft: draft as LngLat[], editMode, mode, fields: p.fields, editFieldId: tool?.kind === "edit" ? tool.fieldId ?? null : null };

  const overlayCoords = (c: Corners): [[number, number], [number, number], [number, number], [number, number]] =>
    c.map(([lng, lat]) => [Number(lng), Number(lat)] as [number, number]) as [[number, number], [number, number], [number, number], [number, number]];

  // init
  useEffect(() => {
    installClassFilterProtocol(maplibregl);
    const m = new maplibregl.Map({ container: el.current!, style: satelliteStyle(basemapId, true), center: START_VIEW.center, zoom: START_VIEW.zoom, attributionControl: ATTRIBUTION, dragRotate: true,
      // live Sentinel-2 tiles from our API need the session headers
      transformRequest: (url) => ((url.includes("/api/v1/fields/") && url.includes("/tiles/")) || url.includes("/api/v1/farm-tiles/") || url.includes("/api/v1/gis/")
        ? { url, headers: authHeaders() } : { url }) });
    map.current = m;
    foldAttribution(m);
    m.on("load", () => {
      m.addSource("fields", { type: "geojson", data: EMPTY, promoteId: "id" });
      m.addSource("field-points", { type: "geojson", data: EMPTY });
      m.addSource("zones", { type: "geojson", data: EMPTY });
      m.addSource("trial-strips", { type: "geojson", data: EMPTY });
      m.addSource("points", { type: "geojson", data: EMPTY });
      m.addSource("notes", { type: "geojson", data: EMPTY });
      m.addSource("nav", { type: "geojson", data: EMPTY });
      m.addSource("fleet", { type: "geojson", data: EMPTY });
      m.addSource("fleet-track", { type: "geojson", data: EMPTY });
      m.addSource("fleet-coverage", { type: "geojson", data: EMPTY });
      m.addSource("fleet-quality", { type: "geojson", data: EMPTY });
      m.addSource("fleet-play", { type: "geojson", data: EMPTY });
      if (!m.hasImage("fleet-arrow")) m.addImage("fleet-arrow", fleetArrow(), { pixelRatio: 2 });
      m.addSource("draft", { type: "geojson", data: EMPTY });
      m.addSource("edit", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "fields-fill", type: "fill", source: "fields", paint: { "fill-color": ["get", "color"], "fill-opacity": ["coalesce", ["get", "op"], 0.28] } });
      m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": "#888", "fill-opacity": 0.85 } });
      m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#0E1210", "line-width": 1, "line-opacity": 0.55 } });
      m.addLayer({ id: "zones-selected", type: "line", source: "zones", filter: ["in", ["get", "zone_id"], ["literal", []]],
        paint: { "line-color": "#6FD9A0", "line-width": 3 } });
      m.addLayer({ id: "trial-strips-fill", type: "fill", source: "trial-strips",
        paint: { "fill-color": ["case", ["==", ["get", "role"], "control"], "#0E1210", "#6FD9A0"], "fill-opacity": ["case", ["==", ["get", "role"], "control"], 0.22, 0.04] } });
      m.addLayer({ id: "trial-strips-line", type: "line", source: "trial-strips",
        paint: { "line-color": ["case", ["==", ["get", "role"], "control"], "#0E1210", "#6FD9A0"], "line-width": 1.4,
          "line-dasharray": ["case", ["==", ["get", "role"], "control"], ["literal", [2, 1.5]], ["literal", [1, 0]]], "line-opacity": 0.95 } });
      // a dark casing under every boundary: the white edge reads on bright desert and on dark green crops alike
      m.addLayer({ id: "fields-casing", type: "line", source: "fields", layout: { "line-join": "round" },
        paint: { "line-color": "rgba(10, 14, 12, 0.6)", "line-width": ["case", ["get", "selected"], 7, 5.5], "line-blur": 0.6 } });
      m.addLayer({ id: "fields-line", type: "line", source: "fields", layout: { "line-join": "round" },
        paint: {
          "line-color": ["case", ["get", "selected"], "#6FD9A0", ["boolean", ["feature-state", "hover"], false], "#FFFFFF", ["get", "bulk"], "#93C5FD",
            ["!=", ["coalesce", ["get", "outline"], ""], ""], ["get", "outline"], "rgba(255,255,255,0.85)"],
          "line-width": ["case", ["get", "selected"], ["max", 3, ["coalesce", ["get", "lw"], 1.3]], ["boolean", ["feature-state", "hover"], false], 2.6, ["get", "bulk"], 2.2,
            ["coalesce", ["get", "lw"], 1.3]],
        } });
      // zoomed out, small fields are sub-pixel: show a dot per field so they stay visible and clickable
      m.addLayer({ id: "field-dots", type: "circle", source: "field-points", maxzoom: 11.5,
        paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 4, 11, 7], "circle-color": ["get", "color"],
          "circle-stroke-color": ["case", ["get", "selected"], "#6FD9A0", "#ffffff"], "circle-stroke-width": ["case", ["get", "selected"], 3, 1.5],
          "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, 1, 11.5, 0], "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 10, 1, 11.5, 0] } });
      m.addLayer({ id: "points-circle", type: "circle", source: "points", paint: { "circle-radius": 6, "circle-color": ["case", ["==", ["get", "status"], "pending"], "#ffffff", "#167046"], "circle-stroke-color": "#0E1210", "circle-stroke-width": 2 } });
      // scouting notes: category colour; resolved = hollow; queued offline = amber ring; selected = larger
      m.addLayer({ id: "notes-halo", type: "circle", source: "notes", filter: ["==", ["get", "selected"], true],
        paint: { "circle-radius": 17, "circle-color": "#ffffff", "circle-opacity": 0.22, "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5, "circle-stroke-opacity": 0.9 } });
      m.addLayer({ id: "notes-circle", type: "circle", source: "notes", paint: {
        "circle-radius": ["case", ["==", ["get", "selected"], true], 10, 8],
        "circle-color": ["case", ["==", ["get", "status"], "resolved"], "#ffffff", ["get", "color"]],
        "circle-stroke-color": ["case", ["==", ["get", "pending"], true], "#F5A524", ["==", ["get", "status"], "resolved"], ["get", "color"], "#ffffff"],
        "circle-stroke-width": ["case", ["==", ["get", "status"], "resolved"], 3, 2.5],
        "circle-opacity": ["case", ["==", ["get", "status"], "resolved"], 0.85, 1] } });
      // fleet: worked area, track coloured by speed (grey when the implement is lifted), machines with heading arrows
      m.addLayer({ id: "fleet-coverage", type: "fill", source: "fleet-coverage", paint: { "fill-color": ["coalesce", ["get", "color"], "#167046"], "fill-opacity": 0.38 } });
      m.addLayer({ id: "fleet-quality", type: "fill", source: "fleet-quality",
        paint: { "fill-color": ["match", ["get", "kind"], "overlap", "#F04438", "gap", "#FDB022", "#667085"], "fill-opacity": 0.72 } });
      m.addLayer({ id: "fleet-quality-line", type: "line", source: "fleet-quality",
        paint: { "line-color": ["match", ["get", "kind"], "overlap", "#B42318", "gap", "#B54708", "#344054"], "line-width": 1.2 } });
      m.addLayer({ id: "fleet-track-casing", type: "line", source: "fleet-track", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "rgba(16,24,40,.55)", "line-width": 5.5 } });
      m.addLayer({ id: "fleet-track", type: "line", source: "fleet-track", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-width": 3.5, "line-color": ["case", ["==", ["get", "w"], false], "#D0D5DD",
          ["interpolate", ["linear"], ["coalesce", ["get", "v"], 0], 0, "#F04438", 3, "#F79009", 6, "#FEE08B", 9, "#32D583", 14, "#2E90FA", 25, "#6938EF"]] } });
      m.addLayer({ id: "fleet-halo", type: "circle", source: "fleet", filter: ["==", ["get", "selected"], true],
        paint: { "circle-radius": 19, "circle-color": "#ffffff", "circle-opacity": 0.25, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
      m.addLayer({ id: "fleet-dot", type: "circle", source: "fleet", paint: {
        "circle-radius": ["case", ["==", ["get", "selected"], true], 12, 10], "circle-color": FLEET_STATUS_COLOR as never,
        "circle-stroke-color": ["get", "color"], "circle-stroke-width": 3 } });
      m.addLayer({ id: "fleet-arrow", type: "symbol", source: "fleet", filter: ["in", ["get", "status"], ["literal", ["working", "moving"]]],
        layout: { "icon-image": "fleet-arrow", "icon-size": 0.62, "icon-rotate": ["coalesce", ["get", "heading"], 0], "icon-rotation-alignment": "map",
          "icon-allow-overlap": true, "icon-ignore-placement": true } });
      m.addLayer({ id: "fleet-play", type: "circle", source: "fleet-play", paint: { "circle-radius": 9, "circle-color": "#ffffff", "circle-stroke-color": "#0B3825", "circle-stroke-width": 4 } });
      m.addLayer({ id: "fleet-play-arrow", type: "symbol", source: "fleet-play", layout: { "icon-image": "fleet-arrow", "icon-size": 0.5,
        "icon-rotate": ["coalesce", ["get", "heading"], 0], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true },
        paint: { "icon-opacity": 0.95 } });
      // navigation: accuracy disc, dashed line to the target, target ring, my position
      m.addLayer({ id: "nav-acc", type: "fill", source: "nav", filter: ["==", ["get", "kind"], "acc"], paint: { "fill-color": "#3B82F6", "fill-opacity": 0.14 } });
      m.addLayer({ id: "nav-line", type: "line", source: "nav", filter: ["==", ["get", "kind"], "line"],
        paint: { "line-color": "#ffffff", "line-width": 2.5, "line-dasharray": [1.5, 1.5], "line-opacity": 0.95 } });
      m.addLayer({ id: "nav-target", type: "circle", source: "nav", filter: ["==", ["get", "kind"], "target"],
        paint: { "circle-radius": 14, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
      m.addLayer({ id: "nav-me", type: "circle", source: "nav", filter: ["==", ["get", "kind"], "me"],
        paint: { "circle-radius": 7.5, "circle-color": "#2F80ED", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
      m.addLayer({ id: "draft-fill", type: "fill", source: "draft", filter: ["==", "$type", "Polygon"], paint: { "fill-color": ["case", ["get", "over"], "#F04438", "#6FD9A0"], "fill-opacity": 0.28 } });
      m.addLayer({ id: "draft-line", type: "line", source: "draft", paint: { "line-color": ["case", ["get", "over"], "#F04438", "#6FD9A0"], "line-width": 2, "line-dasharray": [2, 1] } });
      m.addLayer({ id: "draft-pts", type: "circle", source: "draft", filter: ["==", "$type", "Point"], paint: { "circle-radius": 4, "circle-color": ["case", ["get", "over"], "#F04438", "#6FD9A0"], "circle-stroke-color": "#0E1210", "circle-stroke-width": 1.5 } });
      m.addLayer({ id: "edit-fill", type: "fill", source: "edit", filter: ["==", "$type", "Polygon"], paint: { "fill-color": "#6FD9A0", "fill-opacity": 0.18 } });
      m.addLayer({ id: "edit-line", type: "line", source: "edit", filter: ["==", "$type", "Polygon"], paint: { "line-color": "#6FD9A0", "line-width": 2 } });
      m.addLayer({ id: "edit-mid", type: "circle", source: "edit", filter: ["==", ["get", "kind"], "mid"], paint: { "circle-radius": 4, "circle-color": "#0E1210", "circle-opacity": 0.7, "circle-stroke-color": "#6FD9A0", "circle-stroke-width": 1.5 } });
      m.addLayer({ id: "edit-vertex", type: "circle", source: "edit", filter: ["==", ["get", "kind"], "vertex"], paint: { "circle-radius": COARSE ? 9 : 6, "circle-color": "#ffffff", "circle-stroke-color": "#0E1210", "circle-stroke-width": 2 } });
      // a circle edits with four radius handles and its centre
      m.addLayer({ id: "edit-cline", type: "line", source: "edit", filter: ["==", ["get", "kind"], "cline"], paint: { "line-color": "#ffffff", "line-width": 1.5, "line-dasharray": [3, 2.5] } });
      m.addLayer({ id: "edit-chandle", type: "circle", source: "edit", filter: ["==", ["get", "kind"], "chandle"], paint: { "circle-radius": COARSE ? 10 : 7, "circle-color": "#ffffff", "circle-stroke-color": "#1E6B47", "circle-stroke-width": 2.5 } });
      m.addLayer({ id: "edit-ccenter", type: "circle", source: "edit", filter: ["==", ["get", "kind"], "ccenter"], paint: { "circle-radius": COARSE ? 13 : 10, "circle-color": "#ffffff", "circle-stroke-color": "#1E6B47", "circle-stroke-width": 2.5 } });
      m.addSource("aoi", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "aoi-fill", type: "fill", source: "aoi", paint: { "fill-color": "#6FD9A0", "fill-opacity": 0.12 } });
      m.addLayer({ id: "aoi-casing", type: "line", source: "aoi", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#0A0E0C", "line-width": 7, "line-opacity": 0.75 } });
      m.addLayer({ id: "aoi-line", type: "line", source: "aoi", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#FFFFFF", "line-width": 3 } });
      setReady(true);
      setMapObj(m);
      cbs.current.onReady?.(m);
    });
    m.on("zoomend", () => setZoom(m.getZoom()));
    let hovered: string | null = null;
    const setHovered = (id: string | null) => {
      if (hovered && m.getSource("fields")) m.setFeatureState({ source: "fields", id: hovered }, { hover: false });
      hovered = id;
      if (id) m.setFeatureState({ source: "fields", id }, { hover: true });
    };
    m.on("mousemove", "fields-fill", (e) => {
      if (toolRef.current || cbs.current.drawing || cbs.current.zones?.onZoneClick) return;
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (!id) return;
      if (id !== hovered) setHovered(id);
      m.getCanvas().style.cursor = "pointer";
      setHover({ x: e.point.x, y: e.point.y, id });
    });
    m.on("mouseleave", "fields-fill", () => { setHovered(null); setHover(null); m.getCanvas().style.cursor = ""; });
    m.on("mousemove", "field-dots", (e) => {
      if (toolRef.current || cbs.current.drawing) return;
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) { m.getCanvas().style.cursor = "pointer"; setHover({ x: e.point.x, y: e.point.y, id }); }
    });
    m.on("mouseleave", "field-dots", () => { setHover(null); m.getCanvas().style.cursor = ""; });
    m.on("mouseenter", "zones-fill", () => { if (cbs.current.zones?.onZoneClick && !toolRef.current) m.getCanvas().style.cursor = "pointer"; });
    m.on("mouseleave", "zones-fill", () => { m.getCanvas().style.cursor = ""; });

    const proj = m as unknown as Projector;
    /** The point a click / move means: snapped to a field's vertex or edge (or the first corner, to close), or kept at 45° with Shift. */
    const pointFor = (e: MapMouseEvent | MapTouchEvent): { ll: LngLat; snap: SnapKind | null } => {
      const L = live.current;
      const raw: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const shift = e.originalEvent.shiftKey;
      if (L.snapOn && !shift) {
        const b = m.getBounds();
        const geoms = L.fields.filter((f) => f.id !== L.editFieldId && f.bbox[0] <= b.getEast() && f.bbox[2] >= b.getWest() && f.bbox[1] <= b.getNorth() && f.bbox[3] >= b.getSouth())
          .map((f) => f.geometry);
        const closeable = cbs.current.drawing && L.shape === "polygon" && L.draft.length >= 3;
        const sp = snapPoint(e.point, proj, geoms, { first: closeable ? L.draft[0] : null, extra: L.draft });
        if (sp) return { ll: sp.ll, snap: sp.kind };
      }
      const polyLike = (cbs.current.drawing && L.shape === "polygon") || toolRef.current?.kind === "line";
      if (shift && polyLike && L.draft.length) return { ll: constrain45(L.draft[L.draft.length - 1], e.point, proj), snap: null };
      return { ll: raw, snap: null };
    };

    /** The mouse belongs to the drawing tool (not the map) while drawing in Draw mode close enough to draw, or tracing a line. */
    const panLocked = () => (cbs.current.drawing && live.current.mode === "draw" && m.getZoom() >= MIN_DRAW_ZOOM) || toolRef.current?.kind === "line";
    const restorePan = () => { if (!panLocked()) m.dragPan.enable(); };
    lockRef.current = () => { m.dragPan[panLocked() ? "disable" : "enable"](); };
    m.on("zoomend", () => lockRef.current());

    m.on("click", (e: MapMouseEvent) => {
      const t = toolRef.current;
      if (suppressClick.current) { suppressClick.current = false; return; } // the press-and-drag below already handled this gesture
      const lngLat: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      if (cbs.current.drawing && live.current.mode === "pan") return; // panning: clicks never add points
      if (cbs.current.drawing && live.current.mode === "select") {
        const hit = m.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ["fields-fill", "field-dots"] })[0];
        const fid = hit?.properties?.id as string | undefined;
        if (fid) cbs.current.onDrawSelectField?.(fid);
        return;
      }
      if (cbs.current.drawing || t?.kind === "line") {
        // a field drawn from far away would cover a country: ask to zoom in first (the hint says so)
        if (cbs.current.drawing && m.getZoom() < MIN_DRAW_ZOOM) { m.flyTo({ center: e.lngLat, zoom: Math.max(m.getZoom() + 3, MIN_DRAW_ZOOM) }); return; }
        const L = live.current;
        const { ll: pt, snap } = pointFor(e);
        if (cbs.current.drawing && L.shape === "freehand") return; // traced with press-and-drag
        if (cbs.current.drawing && (L.shape === "rectangle" || L.shape === "circle")) {
          if (!L.draft.length) { setDraft([pt]); return; }
          const a = L.draft[0];
          finishRef.current(L.shape === "rectangle" ? rectangle(a, pt, proj, e.originalEvent.shiftKey) : circle(a, distanceM(a, pt)));
          return;
        }
        if (snap === "close") { finishRef.current(null); return; }
        draftRedo.current = [];
        setDraft((d) => [...d, pt]); return;
      }
      if (t?.kind === "point") { t.onPick(lngLat); return; }
      if (t?.kind === "edit") {
        const mid = live.current.editMode === "vertices" ? m.queryRenderedFeatures(e.point, { layers: ["edit-mid"] })[0] : undefined;
        if (mid && editRef.current) {
          const { p: pi, r, i } = mid.properties as { p: number; r: number; i: number };
          const next = structuredClone(editRef.current);
          next[pi][r].splice(i + 1, 0, lngLat);
          pushHist(editRef.current);
          setEdit(next);
        }
        return;
      }
      if (cbs.current.onPick?.(e.point, e.originalEvent)) return;
      if (cbs.current.onAssetClick && m.getLayer("fleet-dot")) {
        const a = m.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ["fleet-dot"] })[0];
        const aid = a?.properties?.id as string | undefined;
        if (aid) { cbs.current.onAssetClick(aid); return; }
      }
      if (cbs.current.onNoteClick && m.getLayer("notes-circle")) {
        const n = m.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ["notes-circle"] })[0];
        const nid = n?.properties?.id as string | undefined;
        if (nid) { cbs.current.onNoteClick(nid); return; }
      }
      const zl = cbs.current.zones;
      if (zl?.onZoneClick) {
        const z = m.queryRenderedFeatures(e.point, { layers: ["zones-fill"] })[0];
        const zid = z?.properties?.zone_id as string | undefined;
        if (zid) { zl.onZoneClick(zid, e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey); return; }
      }
      const f = m.queryRenderedFeatures(e.point, { layers: ["fields-fill", "field-dots"] })[0];
      const id = f?.properties?.id as string | undefined;
      if (id) { cbs.current.onSelect?.(id); return; }
      cbs.current.onMapClick?.(lngLat);
    });
    m.on("dblclick", (e) => {
      if (cbs.current.drawing || toolRef.current) e.preventDefault();
      if ((cbs.current.drawing && live.current.shape === "polygon") || toolRef.current?.kind === "line") finishRef.current(null);
    });
    // a press while the camera is still flying (opening fit, a search jump) stops it where it is, as the map's own drag did
    // Every press, drag and release below is handled for a mouse and for one finger alike (phones and tablets:
    // the Android and iPhone apps), so freehand, rectangle, circle and boundary editing work by touch too.
    type PE = MapMouseEvent | MapTouchEvent;
    const isTouch = (e: PE) => !(e.originalEvent instanceof MouseEvent);
    /** The left mouse button, or a single finger (two fingers pinch-zoom the map). */
    const primary = (e: PE) => (isTouch(e) ? (e as MapTouchEvent).points.length === 1 : (e.originalEvent as MouseEvent).button === 0);
    const shiftOf = (e: PE) => !!(e.originalEvent as MouseEvent).shiftKey;
    const both = (type: "down" | "move" | "up", fn: (e: PE) => void, layer?: string) => {
      const [mouse, touch] = type === "down" ? ["mousedown", "touchstart"] : type === "move" ? ["mousemove", "touchmove"] : ["mouseup", "touchend"];
      if (layer) { m.on(mouse as "mousedown", layer, fn); m.on(touch as "touchstart", layer, fn); } else { m.on(mouse as "mousedown", fn); m.on(touch as "touchstart", fn); }
    };
    both("down", () => { if ((cbs.current.drawing || toolRef.current) && m.isMoving()) m.stop(); });
    // rectangle / circle: press-and-drag draws it in one gesture (a click, release, click still works)
    both("down", (e) => {
      const L = live.current;
      if (!cbs.current.drawing || L.mode !== "draw" || (L.shape !== "rectangle" && L.shape !== "circle") || L.draft.length
        || !primary(e) || m.getZoom() < MIN_DRAW_ZOOM) return;
      e.preventDefault();
      e.originalEvent.stopPropagation();
      shapeDrag.current = { x: e.point.x, y: e.point.y };
      setDraft([pointFor(e).ll]);
    });
    // freehand: press and drag around the field
    both("down", (e) => {
      if (!cbs.current.drawing || live.current.mode !== "draw" || live.current.shape !== "freehand" || !primary(e) || m.getZoom() < MIN_DRAW_ZOOM) return;
      e.preventDefault();
      e.originalEvent.stopPropagation();
      if (isTouch(e)) e.originalEvent.preventDefault(); // the finger draws: no page scroll, no copied mouse events
      m.dragPan.disable();
      freehand.current = [[e.lngLat.lng, e.lngLat.lat]];
      setDraft([...freehand.current]);
    });
    // move the whole boundary
    both("down", (e) => {
      if (toolRef.current?.kind !== "edit" || live.current.editMode !== "move" || !editRef.current || !primary(e)) return;
      e.preventDefault();
      if (isTouch(e)) e.originalEvent.preventDefault();
      pushHist(editRef.current);
      moveFrom.current = [e.lngLat.lng, e.lngLat.lat];
      m.dragPan.disable();
      m.getCanvas().style.cursor = "move";
    }, "edit-fill");
    m.on("mouseout", () => setCursor(null));

    // a circle: drag a handle to change the radius, the centre to move it
    const circStart = (kind: "r" | "c") => (e: PE) => {
      if (toolRef.current?.kind !== "edit" || live.current.editMode !== "vertices" || !editRef.current || !primary(e)) return;
      const cc = editRef.current.length === 1 && editRef.current[0].length === 1 ? asCircle(editRef.current[0][0] as LngLat[]) : null;
      if (!cc) return;
      e.preventDefault();
      if (isTouch(e)) e.originalEvent.preventDefault();
      pushHist(editRef.current);
      circDrag.current = { kind, c: cc.c, n: cc.n, from: [e.lngLat.lng, e.lngLat.lat] };
      m.dragPan.disable();
      m.getCanvas().style.cursor = kind === "c" ? "move" : "grabbing";
    };
    both("down", circStart("r"), "edit-chandle");
    both("down", circStart("c"), "edit-ccenter");
    // vertex dragging / deleting
    both("down", (e) => {
      if (toolRef.current?.kind !== "edit" || live.current.editMode !== "vertices" || !primary(e)) return;
      const f = (e as PE & { features?: GeoJSON.Feature[] }).features?.[0];
      if (!f) return;
      e.preventDefault();
      if (isTouch(e)) e.originalEvent.preventDefault();
      const { p: pi, r, i } = f.properties as { p: number; r: number; i: number };
      dragging.current = { p: pi, r, i };
      if (editRef.current) pushHist(editRef.current);
      m.dragPan.disable();
      m.getCanvas().style.cursor = "grabbing";
    }, "edit-vertex");
    both("move", (e) => {
      const cd = circDrag.current;
      if (cd && editRef.current) {
        const to: LngLat = [e.lngLat.lng, e.lngLat.lat];
        if (cd.kind === "r") setEdit([[circle(cd.c, Math.max(1, distanceM(cd.c, to)), cd.n)]]);
        else { setEdit(translate(editRef.current, to[0] - cd.from![0], to[1] - cd.from![1])); cd.from = to; }
        setCursor({ ll: to, px: m.project(to), snap: null, shift: false });
        return;
      }
      const d = dragging.current;
      if (d && editRef.current) {
        const { ll: pt, snap } = pointFor(e);
        const next = structuredClone(editRef.current);
        next[d.p][d.r][d.i] = pt;
        setEdit(next);
        setCursor({ ll: pt, px: m.project(pt), snap, shift: false });
        return;
      }
      if (moveFrom.current && editRef.current) {
        const to: LngLat = [e.lngLat.lng, e.lngLat.lat];
        setEdit(translate(editRef.current, to[0] - moveFrom.current[0], to[1] - moveFrom.current[1]));
        moveFrom.current = to;
        return;
      }
      if (freehand.current) {
        const last = m.project(freehand.current[freehand.current.length - 1] as LngLat);
        if (Math.hypot(e.point.x - last.x, e.point.y - last.y) >= 3) { freehand.current.push([e.lngLat.lng, e.lngLat.lat]); setDraft([...freehand.current]); }
        return;
      }
      if ((cbs.current.drawing && live.current.mode === "draw") || toolRef.current?.kind === "line") {
        const r = pointFor(e);
        setCursor({ ll: r.ll, px: m.project(r.ll), snap: r.snap, shift: shiftOf(e) });
      }
    });
    both("up", (e) => {
      if (shapeDrag.current) {
        const start = shapeDrag.current; shapeDrag.current = null;
        suppressClick.current = true; // the click that follows this release is part of the same gesture
        window.setTimeout(() => { suppressClick.current = false; }, 0);
        const L = live.current;
        if (Math.hypot(e.point.x - start.x, e.point.y - start.y) < 6 || !L.draft.length) return; // a plain click: the next click finishes it
        const a = L.draft[0], pt = pointFor(e).ll;
        finishRef.current(L.shape === "rectangle" ? rectangle(a, pt, proj, shiftOf(e)) : circle(a, distanceM(a, pt)));
        return;
      }
      if (freehand.current) {
        const pts = simplify(dedupe(freehand.current), proj);
        freehand.current = null;
        restorePan();
        if (pts.length >= 3) finishRef.current(pts); else setDraft([]);
        return;
      }
      if (circDrag.current) { circDrag.current = null; setCursor(null); restorePan(); m.getCanvas().style.cursor = ""; return; }
      if (moveFrom.current) { moveFrom.current = null; restorePan(); m.getCanvas().style.cursor = ""; return; }
      if (!dragging.current) return;
      dragging.current = null;
      setCursor(null);
      restorePan();
      m.getCanvas().style.cursor = "";
    });
    m.on("contextmenu", "edit-vertex", (e) => {
      if (toolRef.current?.kind !== "edit" || !editRef.current) return;
      const { p: pi, r, i } = e.features![0].properties as { p: number; r: number; i: number };
      if (editRef.current[pi][r].length <= 3) return;
      const next = structuredClone(editRef.current);
      next[pi][r].splice(i, 1);
      pushHist(editRef.current);
      setEdit(next);
    });
    m.on("mouseenter", "edit-vertex", (e) => {
      hoverVertex.current = e.features?.[0]?.properties as { p: number; r: number; i: number } ?? null;
      if (live.current.editMode === "vertices") m.getCanvas().style.cursor = "grab";
    });
    for (const id of ["edit-chandle", "edit-ccenter"]) {
      m.on("mouseenter", id, () => { if (live.current.editMode === "vertices") m.getCanvas().style.cursor = id === "edit-ccenter" ? "move" : "grab"; });
      m.on("mouseleave", id, () => { if (!circDrag.current) m.getCanvas().style.cursor = ""; });
    }
    m.on("mouseleave", "edit-vertex", () => { hoverVertex.current = null; if (!dragging.current) m.getCanvas().style.cursor = ""; });
    m.on("mouseenter", "edit-fill", () => { if (toolRef.current?.kind === "edit" && live.current.editMode === "move") m.getCanvas().style.cursor = "move"; });
    m.on("mouseleave", "edit-fill", () => { if (!moveFrom.current && !dragging.current) m.getCanvas().style.cursor = ""; });
    m.on("error", (e) => {
      const msg = String(e.error?.message ?? e.error ?? "");
      if (/401|403|Not Authorized|Invalid Token/i.test(msg) && currentBasemapId().startsWith("mapbox")) {
        // a rejected Mapbox token must not leave a black map: fall back to Esri World Imagery and say why
        setBasemapTileError("Mapbox rejected the access token, so the map switched to Esri World Imagery. Create a new public token at mapbox.com to use Mapbox again.");
        pickBasemapId(FALLBACK_BASEMAP_ID);
      }
    });
    // remove the map after every other clean-up of this unmount ran: they still take their layers off this map
    return () => { map.current = null; queueMicrotask(() => { try { m.remove(); } catch { /* already gone */ } }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // data sync
  useEffect(() => {
    if (!ready) return;
    (map.current!.getSource("fields") as GeoJSONSource).setData(fieldsFC(p.fields, p.selectedId, p.bulkSelectedIds));
    (map.current!.getSource("field-points") as GeoJSONSource).setData({ type: "FeatureCollection", features: p.fields.map((f) => ({
      type: "Feature", geometry: { type: "Point", coordinates: f.centroid }, properties: { id: f.id, color: ndviColor(f.latest_ndvi), selected: f.id === p.selectedId },
    })) });
  }, [ready, p.fields, p.selectedId, p.bulkSelectedIds]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    (m.getSource("zones") as GeoJSONSource).setData(p.zones?.fc ?? EMPTY);
    if (p.zones) {
      if (p.zones.colorBy === "productivity") {
        const vals = (p.zones.fc.features.map((f) => f.properties?.mean_value).filter((v) => typeof v === "number") as number[]);
        m.setPaintProperty("zones-fill", "fill-color", productivityColorExpr(vals.length ? Math.min(...vals) : 0, vals.length ? Math.max(...vals) : 1));
      } else if (p.zones.colorBy === "rate") {
        m.setPaintProperty("zones-fill", "fill-color", ["case", ["has", "color"], ["get", "color"], rateColorExpr(p.zones.n)]);
      } else {
        m.setPaintProperty("zones-fill", "fill-color", ["case", ["has", "color"], ["get", "color"], zoneColorExpr(p.zones.n)]);
      }
    }
    m.setFilter("zones-selected", ["in", ["get", "zone_id"], ["literal", p.zones?.selected ?? []]]);
    // Shift+click selects zones; MapLibre would otherwise treat Shift+drag/click as box-zoom
    if (p.zones?.onZoneClick) m.boxZoom.disable(); else m.boxZoom.enable();
  }, [ready, p.zones]);
  useEffect(() => { if (ready) (map.current!.getSource("points") as GeoJSONSource).setData(p.points ?? EMPTY); }, [ready, p.points]);
  useEffect(() => { if (ready) (map.current!.getSource("trial-strips") as GeoJSONSource).setData(p.trialStrips ?? EMPTY); }, [ready, p.trialStrips]);
  useEffect(() => { if (ready) (map.current!.getSource("notes") as GeoJSONSource).setData(p.notes ?? EMPTY); }, [ready, p.notes]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const fl = p.fleet;
    (m.getSource("fleet") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: (fl?.assets ?? []).map((a) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [a.lon, a.lat] },
      properties: { id: a.id, status: a.status, color: a.color, heading: a.heading, selected: a.id === fl?.selectedId } })) });
    (m.getSource("fleet-track") as GeoJSONSource | undefined)?.setData(fl?.track ?? EMPTY);
    (m.getSource("fleet-coverage") as GeoJSONSource | undefined)?.setData(fl?.coverage ?? EMPTY);
    (m.getSource("fleet-quality") as GeoJSONSource | undefined)?.setData(fl?.quality ?? EMPTY);
    (m.getSource("fleet-play") as GeoJSONSource | undefined)?.setData(fl?.playhead
      ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [fl.playhead.lon, fl.playhead.lat] }, properties: { heading: fl.playhead.heading } }] }
      : EMPTY);
  }, [ready, p.fleet]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const nv = p.nav;
    const feats: GeoJSON.Feature[] = [];
    if (nv?.me) {
      const [lon, lat, acc] = nv.me;
      if (acc > 3 && acc < 2000) {
        const ring = Array.from({ length: 41 }, (_, i) => {
          const a = (i / 40) * 2 * Math.PI;
          return [lon + (acc * Math.cos(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (acc * Math.sin(a)) / 110540];
        });
        feats.push({ type: "Feature", properties: { kind: "acc" }, geometry: { type: "Polygon", coordinates: [ring] } });
      }
      if (nv.target) feats.push({ type: "Feature", properties: { kind: "line" }, geometry: { type: "LineString", coordinates: [[lon, lat], nv.target] } });
      feats.push({ type: "Feature", properties: { kind: "me" }, geometry: { type: "Point", coordinates: [lon, lat] } });
    }
    if (nv?.target) feats.push({ type: "Feature", properties: { kind: "target" }, geometry: { type: "Point", coordinates: nv.target } });
    (m.getSource("nav") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
    if (nv?.follow && nv.me) {
      const pts: [number, number][] = nv.target ? [[nv.me[0], nv.me[1]], nv.target] : [[nv.me[0], nv.me[1]]];
      const b = m.getBounds();
      const phone = window.innerWidth < 720;
      const visibleTop = phone ? m.unproject([0, 0]).lat : b.getNorth();
      const visibleBottom = phone ? m.unproject([0, m.getContainer().clientHeight * 0.36]).lat : b.getSouth();
      const inView = pts.every(([x, y]) => x >= b.getWest() && x <= b.getEast() && y <= visibleTop && y >= visibleBottom);
      if (!inView) {
        if (pts.length === 2) {
          m.fitBounds([[Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1])], [Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])]],
            // phones: the bottom sheet covers roughly the lower half — keep both points above it
            { padding: { top: 90, bottom: Math.max((p.fitPaddingBottom ?? 0) + 90, window.innerWidth < 720 ? m.getContainer().clientHeight * 0.64 : 0), left: 60, right: 60 }, maxZoom: 18, duration: 600 });
        } else m.easeTo({ center: pts[0], duration: 600 });
      }
    }
  }, [ready, p.nav?.me?.[0], p.nav?.me?.[1], p.nav?.me?.[2], p.nav?.target?.[0], p.nav?.target?.[1], p.nav?.follow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live index / productivity raster — above field fill, under outlines. Double-buffered: a new date is drawn above
  // the previous one, which stays on screen until the new tiles have loaded (no blank flash); an image swapped for
  // another image is updated in place.
  const overlayIds = useRef<string[]>([]);
  const overlaySeq = useRef(0);
  // a colour class picked in the legend: only its pixels stay on the map
  const cf = useClassFilter();
  const cfKey = filterKey(cf.colors, cf.palette);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    // `overlay.url` is a shared, cache-owned object URL (lib/api.ts imageUrl/releaseImageUrl): never revoke it here.
    const drop = (ids: string[]) => ids.forEach((id) => {
      if (m.getLayer(id)) m.removeLayer(id);
      if (m.getSource(id)) m.removeSource(id);
    });
    const prev = overlayIds.current.filter((id) => m.getSource(id));
    const o0 = p.overlay;
    const o = o0 && cf.colors.length ? { ...o0, url: o0.url && filtered(o0.url, cf.colors, cf.palette), tiles: o0.tiles?.map((t) => filtered(t, cf.colors, cf.palette)) } : o0;
    const hasTiles = Boolean(o?.tiles?.length), hasImage = Boolean(o?.url && o.corners);
    if (!o || (!hasTiles && !hasImage)) { drop(prev); overlayIds.current = []; return; }
    const last = prev[prev.length - 1];
    const lastSrc = last ? (m.getSource(last) as maplibregl.ImageSource | undefined) : undefined;
    if (hasImage && lastSrc?.type === "image") {
      lastSrc.updateImage({ url: o.url!, coordinates: overlayCoords(o.corners!) });
      m.setPaintProperty(last, "raster-opacity", (o.opacity ?? 1) * ls.imagery.opacity);
      drop(prev.slice(0, -1));
      overlayIds.current = [last];
      return;
    }
    const id = `overlay-${++overlaySeq.current}`;
    if (hasTiles) m.addSource(id, { type: "raster", tiles: o.tiles!, tileSize: o.tileSize ?? 256, bounds: o.bounds, minzoom: 10, maxzoom: liveMaxZoom(o.tileSize ?? 256) });
    else m.addSource(id, { type: "image", url: o.url!, coordinates: overlayCoords(o.corners!) });
    m.addLayer({ id, type: "raster", source: id,
      paint: { "raster-opacity": (o.opacity ?? 1) * ls.imagery.opacity, "raster-fade-duration": 0, "raster-resampling": "linear" } },
    m.getLayer("zones-fill") ? "zones-fill" : undefined);
    if (!ls.imagery.visible || playing.current) m.setLayoutProperty(id, "visibility", "none");
    overlayIds.current = [...prev, id];
    if (!prev.length) return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      m.off("sourcedata", onData);
      window.clearTimeout(timer);
      drop(prev);
      overlayIds.current = overlayIds.current.filter((x) => !prev.includes(x));
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => { if (e.sourceId === id && m.getSource(id) && m.isSourceLoaded(id)) finish(); };
    m.on("sourcedata", onData);
    const timer = window.setTimeout(finish, 6000); // never keep a stale date for long
  }, [ready, p.overlay?.url, p.overlay?.tiles?.[0], p.overlay?.corners ? JSON.stringify(p.overlay.corners) : "", p.overlay?.opacity, cfKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // farm filling (live tiles for every field)
  // the new date is added over the old one, which goes only once the new tiles are in: never a blank map between dates
  const farmIds = useRef<string[]>([]);
  const farmSeq = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const drop = (ids: string[]) => ids.forEach((id) => { if (m.getLayer(id)) m.removeLayer(id); if (m.getSource(id)) m.removeSource(id); });
    const prev = farmIds.current.filter((id) => m.getSource(id));
    const fo = p.farmOverlay;
    if (!fo?.tiles?.length) { drop(prev); farmIds.current = []; return; }
    const id = `farm-overlay-${++farmSeq.current}`;
    const fcf = !fo.index || fo.index === cf.ix; // the class filter applies to its own index only
    m.addSource(id, { type: "raster", tiles: fo.tiles.map((t) => (fcf ? filtered(t, cf.colors, cf.palette) : t)), tileSize: fo.tileSize ?? 256, bounds: fo.bounds, minzoom: 11, maxzoom: liveMaxZoom(fo.tileSize ?? 256) });
    m.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": ls.imagery.opacity, "raster-fade-duration": 150, "raster-resampling": "linear" } },
      overlayIds.current.find((x) => m.getLayer(x)) ?? (m.getLayer("zones-fill") ? "zones-fill" : undefined));
    if (!ls.imagery.visible || playing.current) m.setLayoutProperty(id, "visibility", "none");
    farmIds.current = [...prev, id];
    if (!prev.length) return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      m.off("sourcedata", onData);
      window.clearTimeout(timer);
      drop(prev);
      farmIds.current = farmIds.current.filter((x) => !prev.includes(x));
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => { if (e.sourceId === id && m.getSource(id) && m.isSourceLoaded(id)) finish(); };
    m.on("sourcedata", onData);
    const timer = window.setTimeout(finish, 6000);
  }, [ready, p.farmOverlay?.tiles?.[0], cfKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { farmIds.current = []; }, []);
  // each field's own view: one raster per field, above the farm fill
  const viewIds = useRef<string[]>([]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const want = new Map((p.fieldOverlays ?? []).map((o) => [`fview-${o.id.replace(/[^\w-]/g, "_")}`, o]));
    for (const id of viewIds.current) { if (m.getLayer(id)) m.removeLayer(id); if (m.getSource(id)) m.removeSource(id); }
    for (const [id, o] of want) {
      const vcf = !o.index || o.index === cf.ix;
      m.addSource(id, { type: "raster", tiles: o.tiles.map((t) => (vcf ? filtered(t, cf.colors, cf.palette) : t)), tileSize: o.tileSize ?? 256, bounds: o.bounds, minzoom: 11, maxzoom: liveMaxZoom(o.tileSize ?? 256) });
      m.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": ls.imagery.opacity, "raster-fade-duration": 150, "raster-resampling": "linear" } },
        overlayIds.current.find((x) => m.getLayer(x)) ?? (m.getLayer("zones-fill") ? "zones-fill" : undefined));
      if (!ls.imagery.visible) m.setLayoutProperty(id, "visibility", "none");
    }
    viewIds.current = [...want.keys()];
  }, [ready, (p.fieldOverlays ?? []).map((o) => o.id).join("|"), cfKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // playback: every date of the period is a layer of its own, loaded in advance at opacity 0; playing only moves the
  // opacity from one to the next (a cross-fade), so no date ever waits for its tiles or images
  const playing = useRef(false);
  const playIds = useRef<string[]>([]);
  const pb = p.playback;
  const pbKey = pb ? `${pb.key}:${cfKey}` : "";
  useEffect(() => {
    if (!ready || !pb?.frames.length) return;
    const m = map.current!;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const ids = pb.frames.map((_, i) => `play-${pb.key}-${i}`.replace(/[^\w-]/g, "_"));
    const before = m.getLayer("zones-fill") ? "zones-fill" : undefined;
    pb.frames.forEach((o, i) => {
      if (!o) return;
      const id = ids[i];
      if (o.tiles?.length) m.addSource(id, { type: "raster", tiles: o.tiles.map((t) => filtered(t, cf.colors, cf.palette)), tileSize: o.tileSize ?? 256, bounds: o.bounds, minzoom: 10, maxzoom: liveMaxZoom(o.tileSize ?? 256) });
      else if (o.url && o.corners) m.addSource(id, { type: "image", url: cf.colors.length ? filtered(o.url, cf.colors, cf.palette) : o.url, coordinates: overlayCoords(o.corners) });
      else return;
      m.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 0, "raster-opacity-transition": { duration: reduce ? 0 : 420, delay: 0 }, "raster-fade-duration": 0, "raster-resampling": "linear" } }, before);
    });
    playIds.current = ids;
    playing.current = true;
    // the still layers step aside while it plays
    const still = () => [...overlayIds.current, ...farmIds.current];
    still().forEach((id) => { if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", "none"); });
    const loaded = new Set<string>();
    const check = () => {
      let n = 0;
      ids.forEach((id) => { if (!m.getSource(id) || loaded.has(id) || m.isSourceLoaded(id)) { loaded.add(id); n++; } }); // a date without an overlay is nothing to wait for
      pb.onLoaded?.(n);
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => { if (ids.includes(e.sourceId)) check(); };
    m.on("sourcedata", onData);
    const poll = window.setInterval(check, 500);
    return () => {
      m.off("sourcedata", onData);
      window.clearInterval(poll);
      ids.forEach((id) => { if (m.getLayer(id)) m.removeLayer(id); if (m.getSource(id)) m.removeSource(id); });
      playIds.current = [];
      playing.current = false;
      still().forEach((id) => { if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", lsRef.current.imagery.visible ? "visible" : "none"); });
    };
  }, [ready, pbKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || !pb) return;
    const m = map.current!;
    playIds.current.forEach((id, i) => { if (m.getLayer(id)) m.setPaintProperty(id, "raster-opacity", i === pb.at ? lsRef.current.imagery.opacity : 0); });
  }, [ready, pbKey, pb?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // layer manager → map
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const vis = (id: string, on: boolean) => { if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", on ? "visible" : "none"); };
    const hasOverlay = Boolean(p.overlay?.url || p.overlay?.tiles?.length || p.farmOverlay?.tiles?.length) && ls.imagery.visible;
    vis("fields-fill", ls.fields.visible);
    vis("field-dots", ls.fields.visible);
    vis("fields-line", ls.fields.visible);
    vis("fields-casing", ls.fields.visible);
    m.setPaintProperty("fields-casing", "line-opacity", 0.9 * ls.fields.opacity);
    const farmFill = Boolean(p.farmOverlay?.tiles?.length) && ls.imagery.visible;
    m.setPaintProperty("fields-fill", "fill-opacity", farmFill
      ? ["case", ["get", "bulk"], 0.3, ["get", "img"], 0.06 * ls.fields.opacity, 0.22 * ls.fields.opacity] // the filling is the colour; a field still waiting for its first image keeps a visible tint
      : ["case", ["get", "selected"], hasOverlay ? 0 : 0.06, ["get", "bulk"], hasOverlay ? 0.3 : 0.18, (hasOverlay ? 0.42 : 0.28) * ls.fields.opacity]);
    // OneSoil look: with an index raster the selected field gets a crisp white outline, neighbours stay tinted by their
    // latest NDVI so the whole farm still reads at a glance
    m.setPaintProperty("fields-line", "line-color", ["case", ["get", "selected"], hasOverlay ? "#FFFFFF" : "#6FD9A0",
      ["boolean", ["feature-state", "hover"], false], "#FFFFFF", ["get", "bulk"], "#93C5FD", "rgba(255,255,255,0.95)"]);
    m.setPaintProperty("fields-line", "line-width", ["case", ["get", "selected"], 3, ["boolean", ["feature-state", "hover"], false], 2.8, ["get", "bulk"], 2.6, 2.5]);
    m.setPaintProperty("fields-line", "line-opacity", ls.fields.opacity);
    overlayIds.current.forEach((id) => vis(id, ls.imagery.visible && !playing.current));
    farmIds.current.forEach((id) => vis(id, ls.imagery.visible && !playing.current));
    viewIds.current.forEach((id) => vis(id, ls.imagery.visible && !playing.current));
    overlayIds.current.forEach((id) => { if (m.getLayer(id)) m.setPaintProperty(id, "raster-opacity", (p.overlay?.opacity ?? 1) * ls.imagery.opacity); });
    ["zones-fill", "zones-line", "zones-selected"].forEach((id) => vis(id, ls.zones.visible));
    m.setPaintProperty("zones-fill", "fill-opacity", p.zoneFocus != null
      ? ["case", ["==", ["to-number", ["get", "zone"]], p.zoneFocus], ls.zones.opacity, ls.zones.opacity * 0.15] : ls.zones.opacity);
    m.setPaintProperty("zones-line", "line-width", p.zoneFocus != null ? ["case", ["==", ["to-number", ["get", "zone"]], p.zoneFocus], 2.2, 0.6] : 1);
    ["trial-strips-fill", "trial-strips-line"].forEach((id) => vis(id, ls.trial.visible));
    vis("points-circle", ls.samples.visible);
    vis("notes-circle", ls.notes.visible);
    vis("notes-halo", ls.notes.visible);
    const fv = ls.fleet?.visible ?? true;
    ["fleet-coverage", "fleet-quality", "fleet-quality-line", "fleet-track-casing", "fleet-track", "fleet-halo", "fleet-dot", "fleet-arrow", "fleet-play", "fleet-play-arrow"].forEach((id) => vis(id, fv));
  }, [ready, ls, p.overlay?.url, p.overlay?.tiles?.[0], p.farmOverlay?.tiles?.[0], p.overlay?.opacity, p.zoneFocus]);

  // the just-drawn AOI: exactly the drawn geometry, kept on top of every layer added later (imagery, GIS layers, fillings)
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const src = m.getSource("aoi") as GeoJSONSource | undefined;
    src?.setData(p.aoi ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: p.aoi, properties: {} }] } : EMPTY);
    if (p.aoi) ["aoi-fill", "aoi-casing", "aoi-line"].forEach((id) => { if (m.getLayer(id)) m.moveLayer(id); });
  }, [ready, p.aoi]);

  /** Fit only when the requested target changes — not when fields are reloaded (preserves zoom). */
  const lastFit = useRef<string | null>(null);
  const fitKey = p.fitKey ?? p.selectedId ?? null;
  useEffect(() => {
    if (!fitKey) lastFit.current = null;
  }, [fitKey]);
  useEffect(() => {
    if (!ready || !p.fitTo || !fitKey) return;
    if (lastFit.current === fitKey) return;
    lastFit.current = fitKey;
    fitNow(700);
  }, [ready, p.fitTo, fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Fit the target to the map as it is sized now: padding scales with the screen (phone → desktop) and the bottom
   *  UI (date strip, sheet) is kept clear. */
  const fitTarget = useRef<typeof p.fitTo>(undefined);
  const userMoved = useRef(false);
  fitTarget.current = p.fitTo;
  const fitPadBottom = useRef(0);
  fitPadBottom.current = p.fitPaddingBottom ?? 0;
  const fitNow = (duration: number) => {
    const m = map.current, t = fitTarget.current;
    if (!m || !t) return;
    const [a, b, c, d] = t;
    const el2 = m.getContainer();
    const w = el2.clientWidth, h = el2.clientHeight;
    if (w < 40 || h < 40) return;
    // the default view of a field: on a roomy map it is about 44 % of the map's height, a little above the middle, so
    // the date strip and legend under it stay clear and its neighbours show round it; a small map (phone) keeps the tight fit
    userMoved.current = false;
    const extraWide = Math.min(fitPadBottom.current, Math.max(0, h - 200));
    if (w >= 700 && h - extraWide >= 420) {
      const px = Math.round(w * 0.2), top = Math.round(h * 0.224), bottom = Math.max(Math.round(h * 0.336), extraWide + 16);
      m.fitBounds([[a, b], [c, d]] as LngLatBoundsLike, { padding: { top, left: px, right: px, bottom }, duration, maxZoom: 16.5 });
      return;
    }
    const pad = Math.max(16, Math.min(80, Math.round(Math.min(w, h) * 0.08)));
    const extra = Math.min(fitPadBottom.current, Math.max(0, h - 2 * pad - 160));
    m.fitBounds([[a, b], [c, d]] as LngLatBoundsLike, { padding: { top: pad, left: pad, right: pad, bottom: pad + extra }, duration, maxZoom: 16.5 });
  };
  // the map changes size (window resized, split view opened, side panel or sheet moved): keep the field fully in
  // view and balanced — unless the user has panned / zoomed since the last fit
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const moved = (e: { originalEvent?: unknown }) => { if (e.originalEvent) userMoved.current = true; };
    m.on("movestart", moved);
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => { if (!userMoved.current && lastFit.current) fitNow(0); }, 120);
    });
    ro.observe(m.getContainer());
    return () => { ro.disconnect(); window.clearTimeout(t); m.off("movestart", moved); };
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // the date strip / sheet appears after the first fit (its images load later): fit again above it, unless the user moved the map
  useEffect(() => {
    if (!ready || userMoved.current || !lastFit.current) return;
    const t = window.setTimeout(() => fitNow(450), 60);
    return () => window.clearTimeout(t);
  }, [ready, p.fitPaddingBottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- polygon / line drafting
  useEffect(() => {
    if (!drawing) { setDraft([]); setCursor(null); }
    setMode("draw");
    draftRedo.current = [];
    setLimitHit(null);
    if (map.current) map.current.doubleClickZoom[drawing || tool ? "disable" : "enable"]();
  }, [drawing, tool]);
  // Draw mode: the mouse draws and never moves the map; Pan / Select, a finished or cancelled drawing: the map moves again
  useEffect(() => {
    if (!map.current) return; // as soon as the map exists — slow tiles must not leave the map draggable while drawing
    lockRef.current();
    return () => { map.current?.dragPan.enable(); };
  }, [ready, drawing, mode, tool]);
  /** What the drawing would be if clicked now: the corners so far plus the cursor (rubber band), or the rectangle / circle being dragged out. */
  const preview: { ring: LngLat[]; closed: boolean } = (() => {
    const d = draft as LngLat[];
    const c = cursor?.ll;
    if (drawingPolygon && (shape === "rectangle" || shape === "circle")) {
      if (d.length && c && map.current) {
        return { ring: shape === "rectangle" ? rectangle(d[0], c, map.current as unknown as Projector, cursor!.shift) : circle(d[0], distanceM(d[0], c)), closed: true };
      }
      return { ring: d, closed: false };
    }
    if (drawingPolygon && shape === "freehand") return { ring: d, closed: !freehand.current && d.length >= 3 };
    const ring = c && d.length ? [...d, c] : d;
    return { ring, closed: drawingPolygon };
  })();
  const draftAreaHa = drawingPolygon && preview.closed && preview.ring.length >= 3 ? geodesicAreaHa(preview.ring) : 0;
  const draftOver = drawingPolygon && p.remainingHa != null && draftAreaHa > p.remainingHa;
  useEffect(() => {
    if (!ready) return;
    const ring = preview.ring;
    const feats: GeoJSON.Feature[] = (draft as LngLat[]).filter(() => shape === "polygon" || !drawingPolygon)
      .map((c) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { over: draftOver } }));
    if (preview.closed && ring.length >= 3) feats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] }, properties: { over: draftOver } });
    else if (ring.length >= 2) feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: ring }, properties: { over: draftOver } });
    // the live preview is drawn as SVG above the map (see draftSvg): nothing a layer, a filling or a busy tile worker does can hide it
    void feats;
    (map.current!.getSource("draft") as GeoJSONSource).setData(EMPTY);
    if (drawing || tool) keepToolsOnTop(map.current!);
  }, [ready, draft, draftOver, drawingPolygon, cursor, shape]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3D view on / off (also restored on load)
  const firstThreeD = useRef(true);
  const threeDNow = useRef(threeD);
  threeDNow.current = threeD;
  const turnedBy = useRef(false);
  // 2D: the right mouse button turns / tilts the map, and that starts the 3D view (the camera stays where the user takes it)
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const go = (e: { originalEvent?: Event }) => {
      if (!e.originalEvent || threeDNow.current) return;
      turnedBy.current = true;
      setThreeDState(true);
    };
    m.on("rotatestart", go);
    m.on("pitchstart", go);
    return () => { m.off("rotatestart", go); m.off("pitchstart", go); };
  }, [ready]);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    try { localStorage.setItem("ags.map.3d", threeD ? "1" : "0"); } catch { /* storage blocked */ }
    if (firstThreeD.current) { firstThreeD.current = false; if (!threeD) return; } // flat on load: nothing to undo
    const keep = turnedBy.current;
    turnedBy.current = false;
    try { setThreeD(m, threeD, true, keep); } catch { /* elevation unavailable: stays flat */ }
  }, [ready, threeD]);
  // the SVG preview follows the map while it pans / zooms
  useEffect(() => {
    const m = map.current;
    if (!m || !drawing) return;
    let raf = 0;
    const on = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setViewTick((t) => t + 1); }); };
    m.on("move", on);
    return () => { m.off("move", on); if (raf) cancelAnimationFrame(raf); };
  }, [drawing]);
  // the map's cursor says what a click will do
  useEffect(() => {
    const c = map.current?.getCanvas();
    if (!c) return;
    c.classList.toggle("gis-mode-pan", drawing && mode === "pan");
    c.classList.toggle("gis-mode-select", drawing && mode === "select");
    c.classList.toggle("gis-mode-draw", drawing && mode === "draw");
    c.classList.toggle("gis-mode-editpan", tool?.kind === "edit" && editMode === "pan");
  }, [drawing, mode, tool, editMode, ready]);

  // ---- boundary editing
  useEffect(() => {
    if (tool?.kind === "edit") {
      setEdit(tool.geometry.coordinates.map((poly) => poly.map((ring) => ring.slice(0, -1))));
      editHistory.current = [];
      editRedo.current = [];
      setEditMode("vertices");
      setXform(null);
    } else setEdit(null);
  }, [tool]);
  useEffect(() => {
    if (!ready) return;
    const feats: GeoJSON.Feature[] = [];
    if (edit) {
      feats.push({ type: "Feature", geometry: { type: "MultiPolygon", coordinates: edit.map((poly) => poly.map((r) => [...r, r[0]])) }, properties: {} });
      const cc = edit.length === 1 && edit[0].length === 1 ? asCircle(edit[0][0] as LngLat[]) : null;
      if (cc) {
        const hs = circle(cc.c, cc.r, 4); // east, north, west, south
        hs.forEach((h, i) => feats.push({ type: "Feature", geometry: { type: "Point", coordinates: h }, properties: { kind: "chandle", i } }));
        feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: [cc.c, hs[0]] }, properties: { kind: "cline" } });
        feats.push({ type: "Feature", geometry: { type: "Point", coordinates: cc.c }, properties: { kind: "ccenter" } });
      } else edit.forEach((poly, pi) => poly.forEach((ring, r) => ring.forEach((c, i) => {
        feats.push({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { kind: "vertex", p: pi, r, i } });
        const n = ring[(i + 1) % ring.length];
        feats.push({ type: "Feature", geometry: { type: "Point", coordinates: [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2] }, properties: { kind: "mid", p: pi, r, i } });
      })));
    }
    (map.current!.getSource("edit") as GeoJSONSource).setData({ type: "FeatureCollection", features: feats });
    if (edit) keepToolsOnTop(map.current!);
  }, [ready, edit]);
  const editAreaHa = edit ? edit.reduce((s, poly) => s + geodesicAreaHa(poly[0] as [number, number][]) - poly.slice(1).reduce((h, r) => h + geodesicAreaHa(r as [number, number][]), 0), 0) : 0;

  useEffect(() => {
    if (!ready || !map.current) return;
    setBasemapTileError(null);
    applyBasemap(map.current, basemapId);
  }, [ready, basemapId]);

  useEffect(() => {
    if (!layersOpen && !searchOpen) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.("[data-keep-layer-panel]")) return; // a menu or dialog opened from the panel
      if (panelRef.current && !panelRef.current.contains(t as Node)) { setLayersOpen(false); setSearchOpen(false); }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [layersOpen, searchOpen]);

  useEffect(() => { if (!p.weatherField?.id) setWeatherOpen(false); }, [p.weatherField?.id]);

  // keyboard: Esc cancels tools, Enter finishes drawings
  useEffect(() => {
    if (!drawing && !tool) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape") { if (xform) { setXform(null); return; } setDraft([]); if (p.drawing) p.onDrawCancel?.(); else p.onToolCancel?.(); return; }
      if (e.key === "Enter") { e.preventDefault(); finish(); return; }
      if (e.key === "F9") { e.preventDefault(); setSnapOn(!snapOn); return; }
      if (mod && (e.key === "y" || e.key === "Y" || ((e.key === "z" || e.key === "Z") && e.shiftKey))) { e.preventDefault(); redo(); return; }
      if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undo(); return; }
      if (tool?.kind === "edit" && (e.key === "Delete" || e.key === "Backspace") && hoverVertex.current && edit) {
        e.preventDefault();
        const { p: pi, r, i } = hoverVertex.current;
        if (edit[pi]?.[r] && edit[pi][r].length > 3) { const next = structuredClone(edit); next[pi][r].splice(i, 1); pushHist(edit); setEdit(next); hoverVertex.current = null; }
        return;
      }
      if (e.key === "Backspace" && drawing) { e.preventDefault(); undo(); return; }
      if (drawingPolygon && !mod && !e.altKey) {
        const k = e.key.toLowerCase();
        const pick: Record<string, DrawShape> = { p: "polygon", r: "rectangle", o: "circle", f: "freehand" };
        if (pick[k]) { if (pick[k] !== shape) setShape(pick[k]); setMode("draw"); }
        if (k === "h") { setMode("pan"); setCursor(null); }
        if (k === "s") { setMode("select"); setCursor(null); }
      }
      if (tool?.kind === "edit" && !mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "v") setEditMode("vertices");
        if (k === "m") setEditMode("move");
        if (k === "h") setEditMode("pan");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // re-bound each render: closes over the current draft

  // ---- HTML labels
  const fieldById = useMemo(() => new Map(p.fields.map((f) => [f.id, f])), [p.fields]);
  const fieldLabelSpecs = useMemo<LabelSpec[]>(() => (p.fieldLabels ?? []).flatMap((l) => {
    const f = fieldById.get(l.id);
    const at = f ? labelPoint(f.geometry) : null;
    return at && l.text ? [{ key: `f:${l.id}`, at, text: l.text, sub: l.sub, cls: l.id === p.selectedId ? "map-label--field is-selected" : "map-label--field" }] : [];
  }), [p.fieldLabels, fieldById, p.selectedId]);
  useHtmlLabels(mapObj, fieldLabelSpecs, ls.labels.visible && ls.fields.visible && zoom >= 11 && !tool);

  const zoneLabelSpecs = useMemo<LabelSpec[]>(() => (p.zones?.fc.features ?? []).flatMap((f, i) => {
    const pr = f.properties ?? {};
    const text = (pr.label as string) ?? (pr.name as string) ?? (pr.homogeneity_pct != null ? `${Math.round(pr.homogeneity_pct)}%` : "");
    const sub = (pr.sublabel as string) ?? (pr.pct != null ? `${fmtHa(pr.area_ha)} · ${pr.pct}%` : undefined);
    const at = labelPoint(f.geometry);
    return at && text ? [{ key: `z:${pr.zone_id ?? i}`, at, text, sub, cls: "map-label--zone" }] : [];
  }), [p.zones]);
  useHtmlLabels(mapObj, zoneLabelSpecs, ls.zones.visible && zoom >= 13.5 && zoneLabelSpecs.length <= 60);

  const fleetLabelSpecs = useMemo<LabelSpec[]>(() => (p.fleet?.assets ?? []).map((a) => ({
    key: `a:${a.id}`, at: [a.lon, a.lat] as [number, number], text: a.name, sub: a.sub, cls: `map-label--fleet${a.id === p.fleet?.selectedId ? " is-selected" : ""}` })), [p.fleet?.assets, p.fleet?.selectedId]);
  useHtmlLabels(mapObj, fleetLabelSpecs, (ls.fleet?.visible ?? true) && zoom >= 11 && fleetLabelSpecs.length <= 150);
  const fleetIcons = useMemo<[number, number][]>(() => ((ls.fleet?.visible ?? true) ? (p.fleet?.assets ?? []).map((a) => [a.lon, a.lat] as [number, number]) : []),
    [p.fleet?.assets, ls.fleet?.visible]);
  useLabelDeclutter(mapObj, fleetIcons);

  const pickBasemap = (id: string) => {
    const preset = ALL_BASEMAPS.find((b) => b.id === id);
    if (!preset || !isBasemapAvailable(preset)) return;
    setBasemapId(id);
    pickBasemapId(id);
  };

  function undo() {
    if (tool?.kind === "edit") {
      const prev = editHistory.current.pop();
      if (prev) { if (edit) editRedo.current.push(edit); setEdit(prev); }
    } else if (draft.length) {
      draftRedo.current.push(draft[draft.length - 1] as LngLat);
      setDraft((d) => d.slice(0, -1));
    }
  }
  function redo() {
    if (tool?.kind === "edit") {
      const next = editRedo.current.pop();
      if (next) { if (edit) editHistory.current.push(edit); setEdit(next); }
    } else {
      const v = draftRedo.current.pop();
      if (v) setDraft((d) => [...d, v]);
    }
  }
  function finish(ring?: LngLat[] | null) {
    if (drawingPolygon) {
      const pts = dedupe(ring ?? (draft as LngLat[]));
      if (pts.length < 3) return;
      const a = geodesicAreaHa(pts);
      if (p.remainingHa != null && a > p.remainingHa) {
        setLimitHit(`${a.toFixed(1)} ha is over your plan's limit (${p.remainingHa.toFixed(1)} ha left)`);
        setDraft([]);
        return;
      }
      setLimitHit(null);
      p.onDrawComplete?.({ type: "Polygon", coordinates: [[...pts, pts[0]]] });
      setDraft([]);
      setCursor(null);
    } else if (tool?.kind === "line") {
      const pts = dedupe(draft as LngLat[]);
      if (pts.length >= 2) { tool.onLine({ type: "LineString", coordinates: pts }); setDraft([]); setCursor(null); }
    } else if (tool?.kind === "edit" && edit) {
      tool.onSave({ type: "MultiPolygon", coordinates: edit.map((poly) => poly.map((r) => [...r, r[0]])) });
    }
  }
  finishRef.current = finish;
  /** Rotate (degrees, clockwise) or scale (factor) the boundary around its centre: one undo step. */
  function applyXform() {
    const v = Number(xval.replace(",", "."));
    if (!edit || !xform || !Number.isFinite(v) || (xform === "scale" && v <= 0)) return;
    pushHist(edit);
    const c = centroidOf(edit);
    setEdit(xform === "rotate" ? rotate(edit, v, c) : scale(edit, v, c));
    setXform(null);
    setXval("");
  }
  const cancel = () => { setDraft([]); if (p.drawing) p.onDrawCancel?.(); else p.onToolCancel?.(); };

  const fitAll = () => {
    if (!p.fields.length || !map.current) return;
    const b = p.fields.reduce((acc, f) => [Math.min(acc[0], f.bbox[0]), Math.min(acc[1], f.bbox[1]), Math.max(acc[2], f.bbox[2]), Math.max(acc[3], f.bbox[3])], [180, 90, -180, -90]);
    map.current.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, duration: 600 });
  };
  /** A place from the search: fly to it and leave a pin there until the next search. */
  const goToPlace = (pl: Place) => {
    const m = map.current; if (!m) return;
    const [w, s0, e, n] = pl.bbox;
    m.fitBounds([[w, s0], [e, n]], { padding: 48, maxZoom: 16, duration: 1200 });
    searchPin.current?.remove();
    searchPin.current = new maplibregl.Marker({ color: "#167046", className: "gis-search-pin" }).setLngLat([(w + e) / 2, (s0 + n) / 2]).addTo(m);
    setSearchOpen(false);
  };
  useEffect(() => () => { searchPin.current?.remove(); }, []);
  const locate = () => navigator.geolocation?.getCurrentPosition((pos) => map.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14 }));
  const setLayer = (k: LayerKey, patch: Partial<{ visible: boolean; opacity: number }>) =>
    p.onLayerStateChange?.({ ...ls, [k]: { ...ls[k], ...patch } });

  const hoverField = hover ? fieldById.get(hover.id) : null;
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const toolHint = drawingPolygon
    ? (mode === "pan" ? "Pan: drag to move the map — your drawing is kept. Pick a shape to keep drawing"
      : mode === "select" ? "Select: click a field to move or reshape it"
      : draft.length === 0 && zoom < MIN_DRAW_ZOOM ? "Zoom in to your farm first: click near it, or use your location"
      : limitHit && !draft.length ? limitHit
      : draftOver ? `${draftAreaHa.toFixed(1)} ha — over your plan's limit (${p.remainingHa!.toFixed(1)} ha left)`
      : shape === "rectangle" ? (draft.length ? "Click the opposite corner · Shift for a square" : "Click the first corner")
      : shape === "circle" ? (draft.length ? "Click to set the radius" : "Click the centre")
      : shape === "freehand" ? "Press and drag around the field; release to finish"
      : draft.length < 3
      ? `${coarse ? "Tap" : "Click"} on the map to add boundary points${draft.length ? ` · ${draft.length} points` : ""}`
        : `${draftAreaHa.toFixed(1)} ha${p.remainingHa != null ? ` of ${p.remainingHa.toFixed(1)} ha left` : ""} · ${coarse ? "tap Finish when done" : "Enter or double-click to finish"}`)
    : tool?.kind === "line" ? `${tool.label} · ${draft.length < 2 ? "click to add points (start and end outside the shape)" : `${draft.length} points · Enter to finish`}`
      : tool?.kind === "point" ? tool.label
        : tool?.kind === "edit" ? (editMode === "move" ? `${tool.label} · ${editAreaHa.toFixed(2)} ha · drag the shape to move it` : "")
          : "";
  const canFinish = drawingPolygon ? shape === "polygon" && draft.length >= 3 && !draftOver : tool?.kind === "line" ? draft.length >= 2 : tool?.kind === "edit";

  return (
    <div className="gis-map">
      <div ref={el} className="gis-canvas" />
      {hoverField && !tool && !drawing && (
        <div className="gis-hover" style={{ left: hover!.x + 14, top: hover!.y + 14 }}>
          <strong>{hoverField.name}</strong>
          <span>{fmtHa(hoverField.area_ha)}{hoverField.crops[0] ? ` · ${hoverField.crops[0].crop}` : ""}{hoverField.latest_ndvi != null ? ` · NDVI ${hoverField.latest_ndvi.toFixed(2)}` : ""}</span>
        </div>
      )}
      {p.indexLegend && <IndexMapLegend title={p.indexLegend.title} ramp={p.indexLegend.ramp} labels={p.indexLegend.labels} className="gis-map-legend" />}
      {weatherOpen && p.weatherField && (
        <div className="gis-weather-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setWeatherOpen(false); }}>
          <WeatherMapPanel fieldName={p.weatherField.name} data={wx.data} loading={wx.loading} error={wx.error?.message ?? null} onClose={() => setWeatherOpen(false)} />
        </div>
      )}
      {p.showControls !== false && (
        <div className="gis-map-tools">
          <div className="gis-tools-col" ref={panelRef}>
            {searchOpen && <MapSearch onPick={goToPlace} onClose={() => setSearchOpen(false)} near={searchNear} />}
            {layersOpen && (
              <div className="gis-layer-panel" role="dialog" aria-label="Layers">
                {/* what is on the map first, the organisation's own data next, the basemap last */}
                {p.onLayerStateChange && (
                  <>
                    <p className="gis-basemap-heading">Layers</p>
                    <ul className="gis-layer-list">
                      {(Object.keys(LAYER_LABELS) as LayerKey[]).map((k) => (
                        <li key={k} className={ls[k].visible ? undefined : "is-off"}>
                          <button type="button" className="gis-layer-eye" aria-pressed={ls[k].visible} aria-label={`${ls[k].visible ? "Hide" : "Show"} ${LAYER_LABELS[k]}`}
                            onClick={() => setLayer(k, { visible: !ls[k].visible })}>
                            {ls[k].visible ? <Eye size={15} /> : <EyeOff size={15} />}
                          </button>
                          <span className="gis-layer-name">{LAYER_LABELS[k]}</span>
                          {k !== "labels" && ls[k].visible && (
                            <input type="range" min={0.1} max={1} step={0.05} value={ls[k].opacity}
                              aria-label={`${LAYER_LABELS[k]} opacity`} onChange={(e) => setLayer(k, { opacity: Number(e.target.value) })} />
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {p.layersPanelTop}
                <p className="gis-basemap-heading">Basemap</p>
                {basemapTileError && <p className="gis-basemap-hint gis-basemap-hint-error">{basemapTileError}</p>}
                <ul className="gis-basemap-grid">
                  {[...MAPBOX_BASEMAPS.filter(isBasemapAvailable), ...ESRI_BASEMAPS].map((b) => {
                    const thumb = basemapThumb(b);
                    return (
                      <li key={b.id}>
                        <button type="button" aria-pressed={basemapId === b.id} className={basemapId === b.id ? "selected" : undefined}
                          title={b.group === "mapbox" ? `${b.label} · Mapbox` : `${b.label} · Esri`} onClick={() => pickBasemap(b.id)}>
                          <span className="gis-bm-thumb">{thumb && <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={(e) => e.currentTarget.classList.add("is-broken")} />}</span>
                          <span className="gis-bm-name">{b.short ?? b.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <div className="gis-controls">
              <button type="button" onClick={() => { const c = map.current?.getCenter(); setSearchNear(c ? [c.lng, c.lat] : null); setLayersOpen(false); setSearchOpen((o) => !o); }} aria-label="Search a place" title="Search a place"
                aria-expanded={searchOpen} className={`gis-ctl-search${searchOpen ? " active" : ""}`}><Search size={16} /></button>
              <button className="gis-ctl-zoom" onClick={() => map.current?.zoomIn()} aria-label="Zoom in" title="Zoom in"><Plus size={16} /></button>
              <button className="gis-ctl-zoom" onClick={() => map.current?.zoomOut()} aria-label="Zoom out" title="Zoom out"><Minus size={16} /></button>
              <button type="button" onClick={() => setThreeDState((v) => !v)} aria-pressed={threeD} className={`gis-ctl-3d${threeD ? " active" : ""}`}
                aria-label={threeD ? "2D view" : "3D view"} title={threeD ? "Back to 2D (flat)" : "3D globe: the Earth, terrain and tilt — right-drag to turn"}><Box size={16} /></button>
              {p.onSplitView && (
                <button type="button" onClick={p.onSplitView} aria-label="Split view" title="Split view: compare two dates side by side"><Columns2 size={16} /></button>
              )}
              <button className="gis-ctl-fit" onClick={fitAll} aria-label="Show all fields" title="Show all fields"><Scan size={16} /></button>
              <button className="gis-ctl-locate" onClick={locate} aria-label="My location" title="My location"><Crosshair size={16} /></button>
              <button type="button" aria-label="Layers and basemap" title="Layers and basemap" aria-expanded={layersOpen} className={`gis-ctl-layers${layersOpen ? " active" : ""}`}
                onClick={() => { setWeatherOpen(false); setSearchOpen(false); setLayersOpen((o) => !o); }}>
                <Layers size={16} />
              </button>
              {p.extraControls}
            </div>
          </div>
        </div>
      )}
      {p.showControls !== false && p.weatherField && (
        <div className="gis-weather-anchor">
          <button type="button" className="gis-weather-chip" aria-label="Field weather" aria-expanded={weatherOpen} disabled={wx.loading && !wx.data}
            onClick={() => { setLayersOpen(false); setWeatherOpen((o) => !o); }}>
            <CloudSun size={14} />
            <span>{wx.data?.current ? formatTemp(wx.data.current.temperature_2m) : "…"}</span>
            {wx.data?.current && <span className="gis-weather-chip-wind">{windArrow(wx.data.current.wind_direction_10m)} {formatWindMs(wx.data.current.wind_speed_10m)}</span>}
          </button>
        </div>
      )}
      {drawing && map.current && (() => { /* drawn as soon as the map exists — not held back until every tile has loaded */
        const m = map.current;
        const ring = preview.ring;
        const pts = (draft as LngLat[]).filter(() => shape === "polygon" || !drawingPolygon);
        if (!ring.length && !pts.length) return null;
        const xy = (c: LngLat) => { const q = m.project(c); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; };
        const col = draftOver ? "#F04438" : "#6FD9A0";
        const d = ring.length ? ring.map(xy).join(" ") : "";
        return (
          <svg className="gis-draft-svg" aria-hidden data-testid="draft-preview">
            {preview.closed && ring.length >= 3 ? (
              <polygon points={d} fill={col} fillOpacity={0.28} stroke="#0E1210" strokeOpacity={0.55} strokeWidth={4} strokeLinejoin="round" />
            ) : ring.length >= 2 ? <polyline points={d} fill="none" stroke="#0E1210" strokeOpacity={0.55} strokeWidth={4} strokeLinejoin="round" /> : null}
            {preview.closed && ring.length >= 3 ? <polygon points={d} fill="none" stroke={col} strokeWidth={2.5} strokeDasharray="7 4" strokeLinejoin="round" />
              : ring.length >= 2 ? <polyline points={d} fill="none" stroke={col} strokeWidth={2.5} strokeDasharray="7 4" strokeLinejoin="round" /> : null}
            {pts.map((c, i) => { const q = m.project(c); return <circle key={i} cx={q.x} cy={q.y} r={i === 0 ? 5.5 : 4.5} fill={col} stroke="#0E1210" strokeWidth={1.5} />; })}
            {drawingPolygon && (shape === "circle" || shape === "rectangle") && pts.length === 0 && (draft as LngLat[]).length > 0 && (() => {
              const q = m.project((draft as LngLat[])[0]); return <circle cx={q.x} cy={q.y} r={5} fill={col} stroke="#0E1210" strokeWidth={1.5} />; })()}
          </svg>
        );
      })()}
      {cursor && (drawing || dragging.current || circDrag.current) && (() => {
        const d = draft as LngLat[];
        const ring = preview.ring;
        const read = drawingPolygon && shape === "circle" && d.length ? `r ${fmtLen(distanceM(d[0], cursor.ll))} · ${draftAreaHa.toFixed(2)} ha`
          : drawingPolygon && shape === "rectangle" && d.length && ring.length === 4 ? `${fmtLen(distanceM(ring[0], ring[1]))} × ${fmtLen(distanceM(ring[1], ring[2]))} · ${draftAreaHa.toFixed(2)} ha`
          : drawingPolygon && shape === "polygon" && d.length ? `${d.length} pts · ${fmtLen(distanceM(d[d.length - 1], cursor.ll))}${ring.length >= 3 ? ` · ${draftAreaHa.toFixed(2)} ha · ${fmtLen(pathLengthM(ring, true))}` : ""}`
          : tool?.kind === "line" && d.length ? fmtLen(pathLengthM([...d, cursor.ll]))
          : circDrag.current && edit ? (() => { const cc = asCircle(edit[0][0] as LngLat[]); return cc ? `r ${fmtLen(cc.r)} · ${editAreaHa.toFixed(2)} ha` : ""; })() : "";
        return (
          <>
            {cursor.snap && <span className={`gis-snap gis-snap--${cursor.snap}`} style={{ left: cursor.px.x, top: cursor.px.y }} aria-hidden />}
            {(read || cursor.snap) && (
              <div className="gis-readout" style={{ left: cursor.px.x + 16, top: cursor.px.y + 16 }} dir="ltr" data-no-i18n>
                {cursor.snap && <b>{(currentLang() === "ar" ? { close: "إغلاق", vertex: "رأس", edge: "حافة" } : { close: "Close", vertex: "Vertex", edge: "Edge" })[cursor.snap]}</b>}
                {read && <span className="num">{read}</span>}
              </div>
            )}
          </>
        );
      })()}
      {(drawing || tool) && (
        <div className="gis-drawbar" role="toolbar" aria-label="Map tool" data-editing={tool?.kind === "edit" ? tool.label : undefined} data-area={tool?.kind === "edit" ? editAreaHa.toFixed(2) : undefined}>
          {drawingPolygon && (
            <div className="gis-seg" role="radiogroup" aria-label="Map mode">
              <button type="button" role="radio" aria-checked={mode === "select"} aria-label="Select (S)" title="Select (S): click a field to move or reshape it"
                onClick={() => { setMode("select"); setCursor(null); }}><MousePointer2 size={15} /></button>
              <button type="button" role="radio" aria-checked={mode === "pan"} aria-label="Pan (H)" title="Pan (H): move the map without drawing"
                onClick={() => { setMode("pan"); setCursor(null); }}><Hand size={15} /></button>
            </div>
          )}
          {drawingPolygon && (
            <div className="gis-seg" role="radiogroup" aria-label="Shape">
              {([["polygon", Pentagon, "Polygon (P)"], ["rectangle", Square, "Rectangle (R)"], ["circle", Circle, "Circle (O)"], ["freehand", PenLine, "Freehand (F)"]] as const).map(([k, Icon, label]) => (
                <button key={k} type="button" role="radio" aria-checked={mode === "draw" && shape === k} aria-label={label} title={label}
                  onClick={() => { if (k !== shape) setShape(k); setMode("draw"); }}><Icon size={15} /></button>
              ))}
            </div>
          )}
          {tool?.kind === "edit" && (
            <div className="gis-seg" role="radiogroup" aria-label="Edit mode">
              <button type="button" role="radio" aria-checked={editMode === "vertices"} aria-label="Edit vertices (V)" title="Edit vertices (V)" onClick={() => setEditMode("vertices")}><MousePointer2 size={15} /></button>
              <button type="button" role="radio" aria-checked={editMode === "move"} aria-label="Move (M)" title="Move (M)" onClick={() => setEditMode("move")}><Move size={15} /></button>
              <button type="button" role="radio" aria-checked={editMode === "pan"} aria-label="Pan (H)" title="Pan (H): move the map without changing the boundary" onClick={() => setEditMode("pan")}><Hand size={15} /></button>
              <button type="button" aria-pressed={xform === "rotate"} aria-label="Rotate" title="Rotate" onClick={() => { setXform(xform === "rotate" ? null : "rotate"); setXval(""); }}><RotateCw size={15} /></button>
              <button type="button" aria-pressed={xform === "scale"} aria-label="Scale" title="Scale" onClick={() => { setXform(xform === "scale" ? null : "scale"); setXval(""); }}><Scaling size={15} /></button>
            </div>
          )}
          {(drawing || tool?.kind === "edit") && (
            <button type="button" className="gis-icon-btn" aria-pressed={snapOn} aria-label="Snapping (F9)" title="Snapping to field corners and edges (F9)" onClick={() => setSnapOn(!snapOn)}><Magnet size={15} /></button>
          )}
          {xform && tool?.kind === "edit" ? (
            <form className="gis-xform" onSubmit={(e) => { e.preventDefault(); applyXform(); }}>
              <input autoFocus inputMode="decimal" value={xval} onChange={(e) => setXval(e.target.value)} dir="ltr"
                aria-label={xform === "rotate" ? "Angle in degrees" : "Scale factor"} placeholder={xform === "rotate" ? "° e.g. 15" : "× e.g. 1.1"} />
              <button type="submit" disabled={!xval.trim()}>{xform === "rotate" ? "Rotate" : "Scale"}</button>
            </form>
          ) : (
            // drawing shows its tools only; text appears there just for what blocks saving (the plan's area limit)
            (!drawingPolygon || draftOver || (limitHit && !draft.length)) && toolHint
              ? <span className={draftOver || (limitHit && !draft.length) ? "gis-drawbar-warn" : undefined}>{toolHint}</span> : null
          )}
          {drawingPolygon && draft.length === 0 && zoom < MIN_DRAW_ZOOM && "geolocation" in navigator && <button className="gis-loc" onClick={locate}><LocateFixed size={15} /> My location</button>}
          {tool?.kind !== "point" && (
            <>
              <button type="button" className="gis-icon-btn" onClick={undo} aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)"
                disabled={tool?.kind === "edit" ? !editHistory.current.length : !draft.length}><Undo2 size={15} /></button>
              <button type="button" className="gis-icon-btn" onClick={redo} aria-label="Redo (Ctrl+Y)" title="Redo (Ctrl+Y)"
                disabled={tool?.kind === "edit" ? !editRedo.current.length : !draftRedo.current.length}><Redo2 size={15} /></button>
            </>
          )}
          {tool?.kind !== "point" && !(drawingPolygon && shape !== "polygon") && (
            <button className="primary" onClick={() => finish()} disabled={!canFinish}
              aria-label={tool?.kind === "edit" ? "Save boundary" : tool?.kind === "line" ? "Apply" : "Finish"} title={tool?.kind === "edit" ? "Save boundary" : tool?.kind === "line" ? "Apply" : "Finish"}>
              <Check size={16} /><span className="gis-lbl">{tool?.kind === "edit" ? "Save boundary" : tool?.kind === "line" ? "Apply" : "Finish"}</span>
            </button>
          )}
          <button onClick={cancel} aria-label="Cancel" title="Cancel"><X size={16} /><span className="gis-lbl">Cancel</span></button>
        </div>
      )}
    </div>
  );
}
