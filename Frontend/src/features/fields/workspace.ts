import { createContext, useContext } from "react";
import type { Overlay } from "@/gis/GisMap";
import type { Observation } from "@/lib/api";
import type { FieldIndex } from "./indices";

export type MapLayers = {
  overlay: Overlay;
  zones: { fc: GeoJSON.FeatureCollection; n: number; colorBy?: "class" | "productivity" } | null;
  points: GeoJSON.FeatureCollection | null;
  notes: GeoJSON.FeatureCollection | null;
  legend: { title: string; ramp?: string; labels?: [string, string]; items?: { color: string; label: string }[] } | null;
};

export const emptyLayers: MapLayers = { overlay: null, zones: null, points: null, notes: null, legend: null };

export type FieldPanelMode = "closed" | "open" | "minimized";

/** Main map layer (reference UI: Crop, productivity, satellite, indices, dates, yield). */
export type MapLayerSelection =
  | { kind: "crop" }
  | { kind: "productivity" }
  | { kind: "satellite" }
  | { kind: "vegetation"; index: FieldIndex }
  | { kind: "moisture"; index: FieldIndex }
  | { kind: "yield" }
  | { kind: "planting" }
  | { kind: "harvest" };

export type FieldMapLabel = "field_name" | "crop" | "area" | "none";

export const VEGETATION_MAP_INDICES: FieldIndex[] = ["ndvi", "savi", "ndre"];
export const MOISTURE_MAP_INDICES: FieldIndex[] = ["ndmi", "ndwi"];

export function mapLayerForIndex(ix: FieldIndex): MapLayerSelection {
  if (MOISTURE_MAP_INDICES.includes(ix)) return { kind: "moisture", index: ix };
  return { kind: "vegetation", index: ix };
}

export function indexFromMapLayer(layer: MapLayerSelection): FieldIndex | null {
  if (layer.kind === "vegetation" || layer.kind === "moisture") return layer.index;
  return null;
}

export type WorkspaceCtx = {
  layers: MapLayers;
  setLayers: (patch: Partial<MapLayers>) => void;
  pickPoint: ((cb: (lngLat: [number, number]) => void) => void) | null;
  refreshFields: () => void;
  fieldPanel: FieldPanelMode;
  setFieldPanel: (mode: FieldPanelMode) => void;
  activeIndex: FieldIndex;
  setActiveIndex: (ix: FieldIndex) => void;
  activeObservation: Observation | null;
  setActiveObservation: (o: Observation | null) => void;
  indexLayerVisible: boolean;
  setIndexLayerVisible: (v: boolean) => void;
  mapLayer: MapLayerSelection;
  setMapLayer: (layer: MapLayerSelection) => void;
  fieldMapLabel: FieldMapLabel;
  setFieldMapLabel: (mode: FieldMapLabel) => void;
};

export const Workspace = createContext<WorkspaceCtx>({
  layers: emptyLayers,
  setLayers: () => {},
  pickPoint: null,
  refreshFields: () => {},
  fieldPanel: "closed",
  setFieldPanel: () => {},
  activeIndex: "ndvi",
  setActiveIndex: () => {},
  activeObservation: null,
  setActiveObservation: () => {},
  indexLayerVisible: true,
  setIndexLayerVisible: () => {},
  mapLayer: { kind: "crop" },
  setMapLayer: () => {},
  fieldMapLabel: "field_name",
  setFieldMapLabel: () => {},
});
export const useWorkspace = () => useContext(Workspace);
