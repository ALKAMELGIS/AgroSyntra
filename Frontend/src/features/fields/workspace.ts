import { createContext, useContext } from "react";
import type { Overlay } from "@/gis/GisMap";

export type MapLayers = {
  overlay: Overlay;
  zones: { fc: GeoJSON.FeatureCollection; n: number } | null;
  points: GeoJSON.FeatureCollection | null;
  notes: GeoJSON.FeatureCollection | null;
  legend: { title: string; ramp?: string; labels?: [string, string]; items?: { color: string; label: string }[] } | null;
};

export const emptyLayers: MapLayers = { overlay: null, zones: null, points: null, notes: null, legend: null };

export type WorkspaceCtx = {
  layers: MapLayers;
  setLayers: (patch: Partial<MapLayers>) => void;
  pickPoint: ((cb: (lngLat: [number, number]) => void) => void) | null;
  refreshFields: () => void;
};

export const Workspace = createContext<WorkspaceCtx>({ layers: emptyLayers, setLayers: () => {}, pickPoint: null, refreshFields: () => {} });
export const useWorkspace = () => useContext(Workspace);
