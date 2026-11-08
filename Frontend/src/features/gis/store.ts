import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** A GIS data layer (file or service) as the API describes it. */
export type GisField = { name: string; type: "string" | "integer" | "double" | "date" | "boolean"; alias: string; autofill: boolean };
export type GisStyle = { color: string; stroke?: string; fill_opacity: number; width: number; symbol: GisSymbol; size: number; opacity: number; label_field?: string };
export type GisSymbol = "circle" | "square" | "triangle" | "diamond" | "star" | "cross";
export type GisRule = { field: string; op: string; value?: string };
export type GisFilter = { match?: "all" | "any"; rules?: GisRule[] };
export type GisLayer = {
  id: string; name: string; kind: "vector" | "table" | "raster"; source_type: string; source_name: string; source_layer: string;
  geometry_type: string; id_field: string; schema: GisField[]; style: GisStyle; filter: GisFilter; visible: boolean; position: number;
  feature_count: number; bbox: [number, number, number, number] | null; meta: Record<string, unknown>; tiles: string | null;
  data_url: string | null; refreshable: boolean; updated_at: string | null;
};

/**
 * One shared list of the organisation's GIS layers (the layers panel, the map and the dialogs all read it), plus each
 * visible layer's features, fetched once per version and reused. Changes are applied to the list at once and sent to
 * the server in the background (rolled back if it refuses).
 */
type State = { layers: GisLayer[] | null; data: Record<string, GeoJSON.FeatureCollection>; loading: boolean; error: string | null };
let state: State = { layers: null, data: {}, loading: false, error: null };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
const dataKey = (l: GisLayer) => `${l.id}:${l.updated_at}:${JSON.stringify(l.filter ?? {})}`;
const loaded = new Map<string, string>(); // layer id → data key loaded
const inflight = new Map<string, Promise<void>>();

export function useGisLayers() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    if (!state.layers && !state.loading) void reloadGis();
    return () => { subs.delete(f); };
  }, []);
  return state;
}

export async function reloadGis() {
  set({ loading: true });
  try {
    const layers = await api<GisLayer[]>("/gis/layers");
    set({ layers, loading: false, error: null });
    layers.filter((l) => l.visible).forEach((l) => void loadData(l));
  } catch (e) {
    set({ loading: false, error: (e as Error).message });
  }
}

export function loadData(l: GisLayer): Promise<void> {
  if (l.kind !== "vector" || !l.data_url) return Promise.resolve();
  const key = dataKey(l);
  if (loaded.get(l.id) === key) return Promise.resolve();
  const running = inflight.get(key);
  if (running) return running;
  const p = api<GeoJSON.FeatureCollection>(l.data_url.replace(/^\/api\/v1/, ""))
    .then((fc) => { loaded.set(l.id, key); set({ data: { ...state.data, [l.id]: fc } }); })
    .catch(() => undefined)
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function replace(l: GisLayer) {
  set({ layers: (state.layers ?? []).map((x) => (x.id === l.id ? l : x)) });
  if (l.visible) void loadData(l);
}

/** Change a layer: shown at once, saved in the background. */
export async function patchLayer(id: string, change: Partial<Pick<GisLayer, "name" | "visible" | "id_field">> & { style?: Partial<GisStyle>; filter?: GisFilter; schema?: Partial<GisField>[] }) {
  const before = state.layers?.find((l) => l.id === id);
  if (!before) return;
  const optimistic: GisLayer = { ...before, ...change, style: { ...before.style, ...(change.style ?? {}) }, filter: change.filter ?? before.filter } as GisLayer;
  set({ layers: (state.layers ?? []).map((x) => (x.id === id ? optimistic : x)) });
  try {
    replace(await api<GisLayer>(`/gis/layers/${id}`, { method: "PATCH", body: change }));
  } catch (e) {
    replace(before);
    throw e;
  }
}

export async function addLayers(made: GisLayer[]) {
  set({ layers: [...made.slice().reverse(), ...(state.layers ?? [])] });
  made.filter((l) => l.visible).forEach((l) => void loadData(l));
}

export async function duplicateLayer(id: string) {
  const cp = await api<GisLayer>(`/gis/layers/${id}/duplicate`, { method: "POST" });
  set({ layers: [cp, ...(state.layers ?? [])] });
  if (cp.visible) void loadData(cp);
  return cp;
}

export async function deleteLayer(id: string) {
  const before = state.layers;
  set({ layers: (state.layers ?? []).filter((l) => l.id !== id) });
  try { await api(`/gis/layers/${id}`, { method: "DELETE" }); } catch (e) { set({ layers: before }); throw e; }
  const { [id]: _gone, ...rest } = state.data;
  loaded.delete(id);
  set({ data: rest });
}

/** Move a layer one step up (towards the top of the map) or down. */
export async function moveLayer(id: string, dir: -1 | 1) {
  const list = [...(state.layers ?? [])];
  const i = list.findIndex((l) => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  set({ layers: list });
  try { await api("/gis/layers/order", { body: { ids: list.map((l) => l.id) } }); } catch { void reloadGis(); }
}

export async function refreshLayer(id: string) {
  const r = await api<{ layer: GisLayer; added: number; updated: number; removed: number }>(`/gis/layers/${id}/refresh`, { method: "POST" });
  loaded.delete(id);
  replace(r.layer);
  return r;
}

/** After editing features: the map reads the layer again. */
export function touchLayer(id: string) {
  loaded.delete(id);
  const l = state.layers?.find((x) => x.id === id);
  if (l) { const t = { ...l, updated_at: new Date().toISOString() }; replace(t); }
}

export const SYMBOLS: { id: GisSymbol; label: string }[] = [
  { id: "circle", label: "Circle" }, { id: "square", label: "Square" }, { id: "triangle", label: "Triangle" },
  { id: "diamond", label: "Diamond" }, { id: "star", label: "Star" }, { id: "cross", label: "Cross" },
];

export const SWATCHES = ["#2E90FA", "#06AED4", "#12B76A", "#84CC16", "#FAC515", "#F79009", "#F04438", "#EE46BC", "#7A5AF8", "#667085", "#1D2939", "#FFFFFF"];

export const SOURCE_LABEL: Record<string, string> = {
  geojson: "GeoJSON", kml: "KML", kmz: "KMZ", shapefile: "Shapefile", gdb: "File Geodatabase", gpkg: "GeoPackage", xlsx: "Excel",
  csv: "CSV", arcgis: "ArcGIS REST", wfs: "OGC WFS", wms: "OGC WMS", wmts: "OGC WMTS", openlandmap: "OpenLandMap", sentinel2: "Sentinel-2",
};
