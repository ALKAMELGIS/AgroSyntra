/**
 * MapLibre with its web worker served as a file of this app (MapLibre 6 loads the worker from a URL; bundlers do
 * not follow that URL on their own). Every map in the app imports MapLibre from here.
 */
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

maplibregl.setWorkerUrl(workerUrl);

export default maplibregl;
