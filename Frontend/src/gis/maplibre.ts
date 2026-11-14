/**
 * MapLibre with its web worker served as a plain file of this app (see the maplibre-worker plugin in vite.config.ts):
 * MapLibre 6 loads the worker from a URL, and the file must reach the browser unchanged. Every map in the app imports
 * MapLibre from here.
 */
import * as maplibregl from "maplibre-gl";

maplibregl.setWorkerUrl(new URL(`${import.meta.env.BASE_URL}maplibre-gl-worker.js`, window.location.href).href);

export default maplibregl;
