/**
 * MapLibre with its web worker served as a plain file of this app (see the maplibre-worker plugin in vite.config.ts):
 * MapLibre 6 loads the worker from a URL, and the file must reach the browser unchanged. Every map in the app imports
 * MapLibre from here.
 */
import * as maplibregl from "maplibre-gl";

maplibregl.setWorkerUrl(new URL(`${import.meta.env.BASE_URL}maplibre-gl-worker.js`, window.location.href).href);

/** The imagery credit (Esri, Mapbox…) folded to a small ⓘ that opens it on click: the providers' terms ask for the credit to be
 *  reachable on the map, not spread across it. MapLibre opens it on load and on resize; this closes it again. */
export function foldAttribution(m: maplibregl.Map) {
  const fold = () => m.getContainer().querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact-show").forEach((n) => n.classList.remove("maplibregl-compact-show"));
  m.on("load", fold);
  m.on("resize", fold);
  m.once("idle", fold);
}

/** Copernicus licence: any product made from Sentinel data must say so ("Contains modified Copernicus Sentinel data [year]"). */
export const SENTINEL_CREDIT = `Contains modified Copernicus Sentinel data ${new Date().getFullYear()}`;
/** The attribution control every map uses: compact (an ⓘ), with the Sentinel credit next to the basemap's. */
export const ATTRIBUTION = { compact: true, customAttribution: SENTINEL_CREDIT } as const;

export default maplibregl;
