/**
 * Class filter of the index map: a click on a colour class in the legend shows only the pixels of that class (several
 * clicks: several classes; again: all). Every index is drawn in exact ColorBrewer class colours (index-classes.json), so
 * the filter works on the pictures themselves — stored images, our live tiles and Sentinel Hub tiles alike — through a
 * MapLibre protocol: `agsclass://<key>/<original url>` fetches the original once (kept in memory), keeps the pixels
 * whose colour is a chosen class colour and makes the rest transparent. No new analysis, no server round trip.
 */
import { useSyncExternalStore } from "react";
import { authHeaders } from "@/lib/api";
import type * as Maplibre from "maplibre-gl";

/** `palette`: every class colour of the index, so a pixel whose colour drifted (resampled or blended tiles) still
 *  counts for its nearest class. */
type State = { ix: string | null; colors: string[]; palette: string[] };
let state: State = { ix: null, colors: [], palette: [] };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function classFilter(): State { return state; }
export function useClassFilter(): State {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
}
/** Show or hide one class colour of index `ix`; a filter of another index is replaced. */
export function toggleClass(ix: string, color: string, palette: string[] = []) {
  const cur = state.ix === ix ? state.colors : [];
  const colors = cur.includes(color) ? cur.filter((c) => c !== color) : [...cur, color];
  state = { ix: colors.length ? ix : null, colors, palette: colors.length ? palette : [] };
  emit();
}
/** Show exactly these class colours of index `ix` (none: the whole layer). */
export function setClasses(ix: string, colors: string[], palette: string[] = []) {
  state = colors.length ? { ix, colors, palette } : { ix: null, colors: [], palette: [] };
  emit();
}
export function clearClassFilter() {
  if (!state.colors.length) return;
  state = { ix: null, colors: [], palette: [] };
  emit();
}

const PROTO = "agsclass";
/** A short key of the chosen colours, part of the wrapped URL so MapLibre treats each filter as its own tile set. */
const hexes = (colors: string[]) => [...colors].sort().map((c) => c.replace("#", "").toLowerCase()).join("-");
export const filterKey = (colors: string[], palette: string[] = []) => (palette.length ? `${hexes(colors)}~${hexes(palette)}` : hexes(colors));
/** MapLibre fills these in a tile template; they must survive the wrapping, or every tile of a tiled layer is asked
 *  for with a literal "{z}" and the whole layer vanishes. */
const PLACEHOLDER = /%7B(z|x|y|bbox-epsg-3857|quadkey|ratio|prefix)%7D/g;
/** The URL MapLibre should load for `url` under the current filter (the URL itself when nothing is chosen). */
export function filtered(url: string, colors: string[], palette: string[] = []): string {
  return colors.length ? `${PROTO}://${filterKey(colors, palette)}/${encodeURIComponent(url).replace(PLACEHOLDER, "{$1}")}` : url;
}

const rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const TOL = 3; // class colours are exact; a renderer that blends at class edges stays within this

const NEAR = 40 * 40; // a drifted pixel counts for its nearest class only this close (squared RGB distance)

/** Keep only the pixels of the chosen colours (RGBA bytes, in place). With the index's whole `palette`, a pixel that is
 *  not exactly a class colour (resampled, blended or compressed tiles) belongs to its nearest class when that class is
 *  close; clouds and other colours stay hidden. Exported for tests. */
export function keepColors(px: Uint8ClampedArray, colors: string[], palette: string[] = []) {
  const want = colors.map(rgb);
  const all = palette.map((h) => ({ c: rgb(h), on: colors.some((x) => x.toLowerCase() === h.toLowerCase()) }));
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    if (want.some((c) => Math.abs(c[0] - r) <= TOL && Math.abs(c[1] - g) <= TOL && Math.abs(c[2] - b) <= TOL)) continue;
    let best = Infinity, on = false;
    for (const p of all) {
      const d = (p.c[0] - r) ** 2 + (p.c[1] - g) ** 2 + (p.c[2] - b) ** 2;
      if (d < best) { best = d; on = p.on; }
    }
    if (!(on && best <= NEAR)) px[i + 3] = 0;
  }
}

const raw = new Map<string, Promise<Blob>>(); // original pictures, newest last
function original(url: string, signal: AbortSignal): Promise<Blob> {
  let p = raw.get(url);
  if (!p) {
    const api = url.includes("/api/v1/");
    p = fetch(url, api ? { headers: authHeaders(), signal } : { signal }).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.blob();
    });
    raw.set(url, p);
    p.catch(() => raw.delete(url));
    while (raw.size > 400) raw.delete(raw.keys().next().value!);
  }
  return p;
}

let installed = false;
/** Registers the protocol once (every map of the app shares it). */
export function installClassFilterProtocol(maplibregl: typeof Maplibre) {
  if (installed || typeof OffscreenCanvas === "undefined") return;
  installed = true;
  maplibregl.addProtocol(PROTO, async (params, abort) => {
    const rest = params.url.slice(PROTO.length + 3);
    const slash = rest.indexOf("/");
    const [chosen, pal = ""] = rest.slice(0, slash).split("~");
    const hex = (k: string) => k.split("-").filter(Boolean).map((c) => `#${c}`);
    const colors = hex(chosen), palette = hex(pal);
    const url = decodeURIComponent(rest.slice(slash + 1));
    const bmp = await createImageBitmap(await original(url, abort.signal));
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    keepColors(img.data, colors, palette);
    ctx.putImageData(img, 0, 0);
    return { data: await (await cv.convertToBlob({ type: "image/png" })).arrayBuffer() };
  });
}
