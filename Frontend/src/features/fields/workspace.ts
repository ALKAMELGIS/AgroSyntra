import { createContext, useContext } from "react";
import type { Overlay } from "@/gis/GisMap";
import type { Corners, Observation } from "@/lib/api";
import { INDEX_INFO, type FieldIndex } from "./indices";

export type LegendSpec = {
  title: string;
  subtitle?: string;
  ramp?: string;
  labels?: [string, string];
  /** `zone`: the zone class the row stands for — the row becomes a button that shows only that class on the map. */
  items?: { color: string; label: string; zone?: number }[];
  message?: string;
} | null;

export type ZoneLayer = {
  fc: GeoJSON.FeatureCollection;
  n: number;
  colorBy?: "class" | "productivity" | "rate";
  /** Zone ids drawn with a selection outline (Productivity editing, VRA zone selection). */
  selected?: string[];
  /** When set, clicking a zone on the main map calls this (shift/ctrl = add to selection). */
  onZoneClick?: (zoneId: string, additive: boolean) => void;
} | null;

/** Source data shown next to a prescription (OneSoil's split view): the raster/zones the rates were built from. */
export type SourceSpec = {
  key: string;
  leftTitle: string;
  leftSubtitle: string;
  title: string;
  subtitle: string;
  imagePath: string | null;
  corners: Corners | null;
  /** Colour ramp the image was rendered with (low → high) — used to read values back under the pointer. */
  ramp: string[] | null;
  rampLabels: [string, string];
  /** Zone polygons (outlines on the source map; filled with `color` when there is no image). */
  zones: GeoJSON.FeatureCollection | null;
  valueName: string;
} | null;

/**
 * Everything drawn on the ONE workspace map. Two owners never write the same key:
 *  - imagery (`overlay`, `imageryLegend`, `productivityZones`) is owned by FieldMapLayer (the base-layer picker);
 *  - analysis keys (`zones`, `points`, `notes`, `trialStrips`, `legend`) are owned by the open detail tab.
 */
export type MapLayers = {
  overlay: Overlay;
  /** Raster owned by an analysis tab (e.g. a productivity composite); wins over `overlay` while set. */
  analysisOverlay: Overlay;
  imageryLegend: LegendSpec;
  productivityZones: ZoneLayer;
  zones: ZoneLayer;
  points: GeoJSON.FeatureCollection | null;
  notes: GeoJSON.FeatureCollection | null;
  /** Click on a note pin → owner (notes tool / farm notes). */
  onNoteClick: ((id: string) => void) | null;
  /** GPS navigation to a target (note, weak spot, sample point). */
  nav: { me: [number, number, number] | null; target: [number, number] | null; follow?: boolean } | null;
  /** On-farm strip-trial design overlay for the currently selected prescription, if it has one. */
  trialStrips: GeoJSON.FeatureCollection | null;
  legend: LegendSpec;
  /** Split view: source data beside the main map (owned by the prescription tab). */
  source: SourceSpec;
  /** Field "Machinery" page: worked strips (feature property `color`) and the selected session's track. */
  machinery: { coverage: GeoJSON.FeatureCollection | null; track: GeoJSON.FeatureCollection | null; quality?: GeoJSON.FeatureCollection | null } | null;
};

export const emptyLayers: MapLayers = {
  overlay: null, analysisOverlay: null, imageryLegend: null, productivityZones: null, zones: null, points: null, notes: null, onNoteClick: null, nav: null, trialStrips: null, legend: null,
  source: null, machinery: null,
};

/** Layer-manager groups: visibility + opacity per group (persisted per browser). */
export type LayerKey = "fields" | "labels" | "imagery" | "zones" | "trial" | "samples" | "notes" | "fleet";
export type LayerState = Record<LayerKey, { visible: boolean; opacity: number }>;
export const defaultLayerState: LayerState = {
  fields: { visible: true, opacity: 1 },
  labels: { visible: true, opacity: 1 },
  imagery: { visible: true, opacity: 1 },
  zones: { visible: true, opacity: 0.85 },
  trial: { visible: true, opacity: 1 },
  samples: { visible: true, opacity: 1 },
  notes: { visible: true, opacity: 1 },
  fleet: { visible: true, opacity: 1 },
};

export type FieldPanelMode = "closed" | "open" | "minimized";

/** Main map layer (base imagery for the selected field). */
export type MapLayerSelection =
  | { kind: "crop" }
  | { kind: "productivity" }
  | { kind: "satellite"; composite?: Composite }
  | { kind: "vegetation"; index: FieldIndex }
  | { kind: "moisture"; index: FieldIndex }
  | { kind: "soil"; index: FieldIndex }
  | { kind: "yield" }
  | { kind: "planting" }
  | { kind: "harvest" };

export type FieldMapLabel = "field_name" | "name_area" | "crop" | "area" | "none";

export type IndexLayer = Extract<MapLayerSelection, { index: FieldIndex }>;

export function isIndexLayer(layer: MapLayerSelection): layer is IndexLayer {
  return layer.kind === "vegetation" || layer.kind === "moisture" || layer.kind === "soil";
}

/** Sentinel-2 band combinations (R · G · B) shown as a picture of the field on a date. */
export type Composite = "truecolor" | "falsecolor" | "agriculture" | "swir";
export const COMPOSITES: { id: Composite; label: string; bands: string; desc: string; swatch: string }[] = [
  { id: "truecolor", label: "Natural colour", bands: "B4 · B3 · B2", desc: "The field as the eye sees it", swatch: "linear-gradient(90deg,#6b5a3e,#8c8a5a,#3f6b3a)" },
  { id: "falsecolor", label: "Colour infrared", bands: "B8 · B4 · B3", desc: "Healthy vegetation bright red", swatch: "linear-gradient(90deg,#3b3f5c,#b0413e,#e8564e)" },
  { id: "agriculture", label: "Agriculture", bands: "B11 · B8 · B2", desc: "Crops bright green, bare soil brown", swatch: "linear-gradient(90deg,#8a5a3c,#6aa84f,#2f9e44)" },
  { id: "swir", label: "Short-wave infrared", bands: "B12 · B8A · B4", desc: "Moisture, bare and burnt ground", swatch: "linear-gradient(90deg,#3a6b8c,#7ab36b,#c9a56b)" },
];
export const compositeOf = (l: MapLayerSelection): Composite | null => (l.kind === "satellite" ? l.composite ?? "truecolor" : null);

export function mapLayerForIndex(ix: FieldIndex): MapLayerSelection {
  const g = INDEX_INFO[ix].group;
  return g === "water" ? { kind: "moisture", index: ix } : g === "soil" ? { kind: "soil", index: ix } : { kind: "vegetation", index: ix };
}

/** Map interaction modes driven from panels (all on the same map). */
export type MapTool =
  | { kind: "none" }
  | { kind: "point"; label: string; onPick: (lngLat: [number, number]) => void }
  | { kind: "line"; label: string; onLine: (line: GeoJSON.LineString) => void }
  | { kind: "edit"; label: string; geometry: GeoJSON.MultiPolygon; onSave: (g: GeoJSON.MultiPolygon) => void; /** the field being edited: not a snap target */ fieldId?: string };

export type WorkspaceCtx = {
  layers: MapLayers;
  setLayers: (patch: Partial<MapLayers>) => void;
  /** Ask the user to click a point on the map (notes, sampling). */
  pickPoint: ((cb: (lngLat: [number, number]) => void) => void) | null;
  /** Start a map tool (draw a line, edit a boundary…); `null` cancels. */
  setTool: (tool: MapTool | null) => void;
  refreshFields: () => void;
  fieldPanel: FieldPanelMode;
  setFieldPanel: (mode: FieldPanelMode) => void;
  activeIndex: FieldIndex;
  setActiveIndex: (ix: FieldIndex) => void;
  activeObservation: Observation | null;
  setActiveObservation: (o: Observation | null | ((cur: Observation | null) => Observation | null)) => void;
  indexLayerVisible: boolean;
  setIndexLayerVisible: (v: boolean) => void;
  mapLayer: MapLayerSelection;
  setMapLayer: (layer: MapLayerSelection) => void;
  fieldMapLabel: FieldMapLabel;
  setFieldMapLabel: (mode: FieldMapLabel) => void;
  /** Zoom the map to a bbox (e.g. a zone). */
  zoomTo: (bbox: [number, number, number, number]) => void;
  /** True while the Satellite (Status) tab is mounted: it then owns the active observation. */
  statusOpen: boolean;
  setStatusOpen: (v: boolean) => void;
  /** Index rasters drawn with the field's own 2–98 % stretch ("Contrasted") instead of the absolute scale. */
  contrast: boolean;
  setContrast: (v: boolean) => void;
  /** Resolution of the index raster: Sentinel-2's own 10 m, or 5 / 2.5 m from the super-resolution models (AI-enhanced;
   *  layers that need red edge or SWIR come at 5 m when 2.5 is chosen). */
  imageRes: ImageRes;
  setImageRes: (v: ImageRes) => void;
  /** Classes in 5 (named), 10 or 15 steps of the same colours. */
  detail: import("./indices").ClassDetail;
  setDetail: (v: import("./indices").ClassDetail) => void;
  /** The date range charts and analyses use, kept while moving between fields and views (null: the view's default). */
  period: { range: [string, string]; label?: string } | null;
  setPeriod: (p: { range: [string, string]; label?: string } | null) => void;
};

export type ImageRes = 10 | 5 | 2.5;

export const Workspace = createContext<WorkspaceCtx>({
  layers: emptyLayers,
  setLayers: () => {},
  pickPoint: null,
  setTool: () => {},
  refreshFields: () => {},
  fieldPanel: "closed",
  setFieldPanel: () => {},
  activeIndex: "ndvi",
  setActiveIndex: () => {},
  activeObservation: null,
  setActiveObservation: () => {},
  period: null,
  setPeriod: () => {},
  indexLayerVisible: true,
  setIndexLayerVisible: () => {},
  mapLayer: { kind: "crop" },
  setMapLayer: () => {},
  fieldMapLabel: "name_area",
  setFieldMapLabel: () => {},
  zoomTo: () => {},
  statusOpen: false,
  setStatusOpen: () => {},
  contrast: true,
  setContrast: () => {}, imageRes: 2.5, setImageRes: () => {}, detail: 5, setDetail: () => {},
});
export const useWorkspace = () => useContext(Workspace);

/** Bounding box of any GeoJSON geometry. */
export function bboxOf(g: GeoJSON.Geometry): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  if ("coordinates" in g) walk(g.coordinates);
  return b;
}
