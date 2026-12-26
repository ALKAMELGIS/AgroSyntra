// Files the app loads by URL at run time, copied from node_modules into public/ (not committed):
// MapLibre's worker (served byte for byte: a transformed worker breaks every GeoJSON layer in some browsers) and the
// onnxruntime runtime of the plant-photo models.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = (p) => join(root, "node_modules", p);
const copy = (from, to) => { mkdirSync(dirname(join(root, "public", to)), { recursive: true }); copyFileSync(nm(from), join(root, "public", to)); };
copy("maplibre-gl/dist/maplibre-gl-worker.mjs", "maplibre-gl-worker.js");
for (const f of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) copy(`onnxruntime-web/dist/${f}`, `ort/${f}`);
