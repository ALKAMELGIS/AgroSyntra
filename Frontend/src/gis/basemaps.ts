import type { RasterLayerSpecification, RasterSourceSpecification } from "maplibre-gl";
import { BASEMAP_ATTRIBUTION, BASEMAP_URL } from "./mapStyle";

export type BasemapGroup = "esri" | "mapbox";

export type BasemapPreset = {
  id: string;
  label: string;
  /** the short name under its preview in the basemap gallery */
  short?: string;
  group: BasemapGroup;
  tiles: string[];
  attribution: string;
  maxzoom?: number;
  /** Mapbox raster style id (mapbox.satellite, …) — requires VITE_MAPBOX_ACCESS_TOKEN */
  mapboxStyle?: string;
};

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

export const ESRI_BASEMAPS: BasemapPreset[] = [
  {
    id: "esri-imagery",
    label: "World Imagery",
    short: "Imagery",
    group: "esri",
    tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
  },
  {
    id: "esri-streets",
    label: "World Street Map",
    short: "Street map",
    group: "esri",
    tiles: [`${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri",
  },
  {
    id: "esri-topo",
    label: "World Topo Map",
    short: "Topo",
    group: "esri",
    tiles: [`${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri, USGS, NOAA",
  },
  {
    id: "esri-gray",
    label: "Light Gray Canvas",
    short: "Gray",
    group: "esri",
    tiles: [`${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri",
  },
  {
    id: "esri-dark-gray",
    label: "Dark Gray Canvas",
    short: "Dark gray",
    group: "esri",
    tiles: [`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri",
  },
  {
    id: "esri-ocean",
    label: "Ocean Basemap",
    short: "Ocean",
    group: "esri",
    tiles: [`${ESRI}/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri, GEBCO, NOAA",
  },
  {
    id: "esri-natgeo",
    label: "NatGeo World Map",
    short: "NatGeo",
    group: "esri",
    tiles: [`${ESRI}/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}`],
    attribution: "Tiles © Esri, NatGeo",
  },
];

/** Mapbox GL style ids for vector-style rasterized tiles (Styles API, 256px). */
const MAPBOX_STYLE_SLUG: Record<string, string> = {
  streets: "streets-v12",
  outdoors: "outdoors-v12",
  light: "light-v11",
  dark: "dark-v11",
};

/** Classic Mapbox Raster Tiles API v4 (best MapLibre compatibility for imagery). */
const MAPBOX_V4_TILESET: Partial<Record<string, string>> = {
  satellite: "mapbox.satellite",
};

export const MAPBOX_BASEMAPS: BasemapPreset[] = [
  { id: "mapbox-satellite", label: "Satellite", group: "mapbox", mapboxStyle: "satellite", tiles: [], attribution: "© Mapbox © OpenStreetMap" },
  { id: "mapbox-streets", label: "Streets", group: "mapbox", mapboxStyle: "streets", tiles: [], attribution: "© Mapbox © OpenStreetMap" },
  { id: "mapbox-outdoors", label: "Outdoors", group: "mapbox", mapboxStyle: "outdoors", tiles: [], attribution: "© Mapbox © OpenStreetMap" },
  { id: "mapbox-light", label: "Light", group: "mapbox", mapboxStyle: "light", tiles: [], attribution: "© Mapbox © OpenStreetMap" },
  { id: "mapbox-dark", label: "Dark", group: "mapbox", mapboxStyle: "dark", tiles: [], attribution: "© Mapbox © OpenStreetMap" },
];

export const ALL_BASEMAPS = [...ESRI_BASEMAPS, ...MAPBOX_BASEMAPS];

function mapboxAccessToken(): string {
  const env: Record<string, string | undefined> = { VITE_MAPBOX_ACCESS_TOKEN: process.env.VITE_MAPBOX_ACCESS_TOKEN, MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN, VITE_DEFAULT_BASEMAP: process.env.VITE_DEFAULT_BASEMAP };
  const raw =
    env.VITE_MAPBOX_ACCESS_TOKEN?.trim()
    || env.MAPBOX_ACCESS_TOKEN?.trim()
    || "";
  return raw.replace(/^['"]|['"]$/g, "");
}

export function resolveBasemapTiles(preset: BasemapPreset): { tiles: string[]; attribution: string; maxzoom: number; tileSize: number } {
  const token = mapboxAccessToken();
  if (preset.mapboxStyle) {
    if (!token) return { tiles: [], attribution: preset.attribution, maxzoom: 22, tileSize: 256 };
    const q = encodeURIComponent(token);
    const v4 = MAPBOX_V4_TILESET[preset.mapboxStyle];
    if (v4) {
      const url = `https://api.mapbox.com/v4/${v4}/{z}/{x}/{y}@2x.png?access_token=${q}`;
      return { tiles: [url], attribution: preset.attribution, maxzoom: 22, tileSize: 512 };
    }
    const slug = MAPBOX_STYLE_SLUG[preset.mapboxStyle] ?? preset.mapboxStyle;
    const url = `https://api.mapbox.com/styles/v1/mapbox/${slug}/tiles/256/{z}/{x}/{y}?access_token=${q}`;
    return { tiles: [url], attribution: preset.attribution, maxzoom: 22, tileSize: 256 };
  }
  return { tiles: preset.tiles, attribution: preset.attribution, maxzoom: preset.maxzoom ?? 19, tileSize: 256 };
}

/** A small preview of a basemap for the picker: one tile over farmland near Al Ain (zoom 12), the same for every style
 *  so they compare side by side. */
export function basemapThumb(preset: BasemapPreset): string | null {
  const t = resolveBasemapTiles(preset).tiles[0];
  if (!t) return null;
  const z = 12, x = 2681, y = 1763;
  return t.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)).replace("{s}", "a").replace("{r}", "");
}

export function isBasemapAvailable(preset: BasemapPreset): boolean {
  if (preset.mapboxStyle) return Boolean(mapboxAccessToken());
  return preset.tiles.length > 0;
}

export const FALLBACK_BASEMAP_ID = "esri-imagery";

/** Default basemap: Esri World Imagery (satellite, no key needed); VITE_DEFAULT_BASEMAP can pin another (e.g. mapbox-satellite). */
export function defaultBasemapId(): string {
  const env: Record<string, string | undefined> = { VITE_MAPBOX_ACCESS_TOKEN: process.env.VITE_MAPBOX_ACCESS_TOKEN, MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN, VITE_DEFAULT_BASEMAP: process.env.VITE_DEFAULT_BASEMAP };
  const pinned = env.VITE_DEFAULT_BASEMAP?.trim();
  if (pinned) {
    const preset = ALL_BASEMAPS.find((b) => b.id === pinned);
    if (preset && isBasemapAvailable(preset)) return preset.id;
  }
  const url = BASEMAP_URL.replace(/\/{z}\/{y}\/{x}$/, "");
  const hit = ESRI_BASEMAPS.find((b) => b.tiles[0]?.startsWith(url));
  if (hit) return hit.id;
  return FALLBACK_BASEMAP_ID;
}

export function basemapRasterSource(preset: BasemapPreset): RasterSourceSpecification {
  const { tiles, attribution, maxzoom, tileSize } = resolveBasemapTiles(preset);
  return {
    type: "raster",
    tiles: tiles.length ? tiles : [BASEMAP_URL],
    tileSize: tiles.length ? tileSize : 256,
    maxzoom,
    attribution: tiles.length ? attribution : BASEMAP_ATTRIBUTION,
  };
}

export function basemapRasterPaint(preset: BasemapPreset): RasterLayerSpecification["paint"] {
  if (preset.mapboxStyle) return { "raster-opacity": 1 };
  return { "raster-saturation": -0.15, "raster-brightness-max": 0.9 };
}

const PICK_KEY = "ags.basemap.pick";

/** Basemap in use: the one the user explicitly picked (if still available), else the default (Esri World Imagery). */
export function currentBasemapId(): string {
  try {
    const id = localStorage.getItem(PICK_KEY);
    const preset = id ? ALL_BASEMAPS.find((b) => b.id === id) : undefined;
    if (preset && isBasemapAvailable(preset)) return preset.id;
  } catch { /* storage blocked */ }
  return defaultBasemapId();
}

/** Remember an explicit pick and tell every map on the page (main map, source pane, previews) to switch. */
export function pickBasemapId(id: string) {
  try { localStorage.setItem(PICK_KEY, id); localStorage.removeItem("ags.basemap"); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent("ags:basemap", { detail: id }));
}
