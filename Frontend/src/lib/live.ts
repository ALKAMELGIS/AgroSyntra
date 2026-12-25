import { useEffect, useState } from "react";
import type { ClassDetail } from "@/features/fields/indices";
import { API_BASE, api } from "./api";
import { COLOUR_STANDARD, INDEX_INFO, indexStops, type FieldIndex } from "@/features/fields/indices";
import type { Composite } from "@/features/fields/workspace";

/**
 * Live Sentinel-2 on the map — tiles streamed for the visible area instead of a downloaded image.
 *  - Sentinel Hub WMS (when an Instance ID is configured): rendered by Sentinel Hub, any index via an evalscript;
 *  - otherwise this API's XYZ tiles, read on the fly from the AWS Cloud-Optimized GeoTIFFs.
 * Both are clipped to the field (AOI) and colour clouds grey.
 */
export type LiveConfig = { provider: "sentinel-hub-wms" | "tiles"; wms_url: string | null; wms_alt?: string | null };

let cfg: Promise<LiveConfig> | null = null;
let wmsPick: Promise<{ url: string; layer: string } | null> | null = null;
let wmsLayer: Promise<string | null> | null = null;

export function useLiveConfig(): LiveConfig | null {
  const [c, setC] = useState<LiveConfig | null>(null);
  useEffect(() => {
    cfg ??= api<LiveConfig>("/imagery/live-config").catch(() => ({ provider: "tiles", wms_url: null }) as LiveConfig);
    let live = true;
    void cfg.then(async (x) => {
      if (x.provider === "sentinel-hub-wms" && x.wms_url) {
        wmsPick ??= pickWms([x.wms_url, x.wms_alt ?? ""].filter(Boolean));
        const pick = await wmsPick;
        // instance unreachable, or none of its layers renders Sentinel-2 L2A → our own tiles
        x = pick ? { ...x, wms_url: pick.url } : { provider: "tiles", wms_url: null };
      }
      if (live) setC(x);
    });
    return () => { live = false; };
  }, []);
  return c;
}

/**
 * WMS needs an existing layer id even when the rendering comes from EVALSCRIPT, and that layer decides the data source:
 * an instance made from "Public Data (featured collections)" lists Landsat, DEM or Sentinel-1 layers too, and an
 * S2 evalscript on those fails (black tiles). So each candidate is tried with a tiny real GetMap and the first that
 * returns an image is used, Sentinel-2 L2A-looking names first. Both hosts are tried (Sentinel Hub / Copernicus).
 */
async function pickWms(urls: string[]): Promise<{ url: string; layer: string } | null> {
  for (const url of urls) {
    const names = await wmsLayers(url);
    if (!names.length) continue;
    const s2 = /L2A|TRUE.?COLOU?R|NATURAL|NDVI|S2|SENTINEL.?2|AGRICULTURE|FALSE.?COLOU?R|MOISTURE/i;
    const order = [...names.filter((n) => s2.test(n)), ...names.filter((n) => !s2.test(n))].slice(0, 8);
    for (const layer of order) if (await rendersS2(url, layer)) { wmsLayer = Promise.resolve(layer); return { url, layer }; }
  }
  wmsLayer = Promise.resolve(null);
  return null;
}

async function wmsLayers(wms: string): Promise<string[]> {
  try {
    const r = await fetch(`${wms}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0`);
    if (!r.ok) return [];
    const xml = new DOMParser().parseFromString(await r.text(), "text/xml");
    return [...xml.querySelectorAll("Layer > Layer > Name")].map((n) => n.textContent?.trim()).filter(Boolean) as string[];
  } catch { return []; }
}

/** A 16-px GetMap over farmland with the same kind of evalscript the map uses: an image back means the layer works. */
async function rendersS2(wms: string, layer: string): Promise<boolean> {
  const end = new Date(), start = new Date(end.getTime() - 60 * 864e5);
  const q = new URLSearchParams({
    SERVICE: "WMS", REQUEST: "GetMap", VERSION: "1.3.0", FORMAT: "image/png", TRANSPARENT: "true", CRS: "EPSG:4326",
    WIDTH: "16", HEIGHT: "16", BBOX: "30.434,38.118,30.446,38.146", LAYERS: layer, MAXCC: "100", SHOWLOGO: "false",
    TIME: `${start.toISOString().slice(0, 10)}/${end.toISOString().slice(0, 10)}`, EVALSCRIPT: b64(evalscript("ndvi", 0, 1)),
  });
  try {
    const r = await fetch(`${wms}?${q}`);
    return r.ok && (r.headers.get("content-type") ?? "").startsWith("image/");
  } catch { return false; }
}

/** Index formulas in Sentinel Hub band names (same definitions as Backend/app/services/indices.py). */
const SH_EXPR: Record<FieldIndex, string> = {
  ndvi: "(s.B08-s.B04)/(s.B08+s.B04)",
  evi: "2.5*(s.B08-s.B04)/(s.B08+6*s.B04-7.5*s.B02+1)",
  savi: "1.5*(s.B08-s.B04)/(s.B08+s.B04+0.5)",
  msavi: "(2*s.B08+1-Math.sqrt(Math.max((2*s.B08+1)*(2*s.B08+1)-8*(s.B08-s.B04),0)))/2",
  gndvi: "(s.B08-s.B03)/(s.B08+s.B03)",
  ndre: "(s.B08-s.B05)/(s.B08+s.B05)",
  cigreen: "s.B08/s.B03-1",
  cire: "s.B08/s.B06-1",
  psri: "(s.B04-s.B02)/s.B06",
  vari: "(s.B03-s.B04)/(s.B03+s.B04-s.B02)",
  mndwi: "(s.B03-s.B11)/(s.B03+s.B11)",
  lswi: "(s.B08-s.B11)/(s.B08+s.B11)",
  reci: "s.B08/s.B05-1",
  ndmi: "(s.B08-s.B11)/(s.B08+s.B11)",
  ndwi: "(s.B03-s.B08)/(s.B03+s.B08)",
  ndii: "(s.B8A-s.B11)/(s.B8A+s.B11)",
  msi: "s.B11/s.B08",
  bsi: "((s.B11+s.B04)-(s.B08+s.B02))/((s.B11+s.B04)+(s.B08+s.B02))",
  ndti: "(s.B11-s.B12)/(s.B11+s.B12)",
  si: "Math.sqrt(Math.max(s.B02*s.B04,0))",
  cmr: "s.B11/s.B12",
  nbr: "(s.B08-s.B12)/(s.B08+s.B12)",
  fvc: "100*Math.min(Math.max(((s.B08-s.B04)/(s.B08+s.B04)-0.15)/0.75,0),1)",
  lai: "(function(){var v=1.5*(s.B08-s.B04)/(s.B08+s.B04+0.5);return v>=0.687?6:Math.min(Math.max(-Math.log(Math.max((0.69-v)/0.59,1e-9))/0.91,0),6);})()",
  fpar: "Math.min(Math.max(1.24*(s.B08-s.B04)/(s.B08+s.B04)-0.168,0),0.95)",
  cvc: "(function(){var c=function(x){return Math.min(Math.max(x,0),1);},n=s.B08;return 0.25*(c((n-s.B04)/(n+s.B04))+c((n-s.B05)/(n+s.B05)/0.7)+c((n-s.B03)/(n+s.B03)/0.9)+c((n-s.B11)/(n+s.B11)+0.4));})()",
  osavi: "(s.B08-s.B04)/(s.B08+s.B04+0.16)",
  evi2: "2.5*(s.B08-s.B04)/(s.B08+2.4*s.B04+1)",
  dvi: "s.B08-s.B04",
  rvi: "s.B08/s.B04",
  ipvi: "s.B08/(s.B08+s.B04)",
  gli: "(2*s.B03-s.B04-s.B02)/(2*s.B03+s.B04+s.B02)",
  rgbvi: "(s.B03*s.B03-s.B04*s.B02)/(s.B03*s.B03+s.B04*s.B02)",
  grvi: "s.B08/s.B03",
  nirv: "(s.B08-s.B04)/(s.B08+s.B04)*s.B08",
  wdrvi: "(0.1*s.B08-s.B04)/(0.1*s.B08+s.B04)",
  gemi: "(function(){var e=(2*(s.B08*s.B08-s.B04*s.B04)+1.5*s.B08+0.5*s.B04)/(s.B08+s.B04+0.5);return e*(1-0.25*e)-(s.B04-0.125)/(1-s.B04);})()",
  ndre2: "(s.B08-s.B06)/(s.B08+s.B06)",
  ndre3: "(s.B08-s.B07)/(s.B08+s.B07)",
  mtci: "(s.B06-s.B05)/(s.B05-s.B04)",
  mcari: "((s.B05-s.B04)-0.2*(s.B05-s.B03))*(s.B05/s.B04)",
  tcari: "3*((s.B05-s.B04)-0.2*(s.B05-s.B03)*(s.B05/s.B04))",
  sipi: "(s.B08-s.B02)/(s.B08-s.B04)",
  ari: "1/s.B03-1/s.B05",
  ari2: "s.B08*(1/s.B03-1/s.B05)",
  srre: "s.B08/s.B05",
  msrre: "Math.sqrt(Math.max(s.B08/s.B05-1,0))",
  rendvi: "(s.B8A-s.B05)/(s.B8A+s.B05)",
  nd710: "(s.B07-s.B05)/(s.B07+s.B05)",
  cire2: "s.B8A/s.B06-1",
  nbi: "s.B8A/s.B04",
  nmdi: "(s.B08-(s.B11-s.B12))/(s.B08+(s.B11-s.B12))",
  gvmi: "((s.B08+0.1)-(s.B11+0.02))/((s.B08+0.1)+(s.B11+0.02))",
  aweinsh: "4*(s.B03-s.B11)-(0.25*s.B08+2.75*s.B12)",
  aweish: "s.B02+2.5*s.B03-1.5*(s.B08+s.B11)-0.25*s.B12",
  wi2015: "1.7204+171*s.B03+3*s.B04-70*s.B08-45*s.B11-71*s.B12",
  nddi: "(function(){var v=(s.B08-s.B04)/(s.B08+s.B04),w=(s.B03-s.B08)/(s.B03+s.B08);return (v-w)/(v+w);})()",
  dbsi: "(s.B11-s.B03)/(s.B11+s.B03)-(s.B08-s.B04)/(s.B08+s.B04)",
  bi: "Math.sqrt(s.B04*s.B04+s.B08*s.B08)",
  sirn: "(s.B04+s.B08)/2",
  sssi: "s.B11*s.B04/s.B08",
  srsi: "s.B04*s.B04/(s.B03*s.B02)",
  ri: "s.B04/s.B03",
  cri: "s.B04-s.B03",
  ndsis: "(s.B11-s.B08)/(s.B11+s.B08)",
  bi2: "Math.sqrt(s.B03*s.B03+s.B04*s.B04)",
  srr: "s.B11/s.B04",
  bssr: "s.B12/s.B11",
  si2: "Math.sqrt(s.B03*s.B03+s.B04*s.B04+s.B08*s.B08)",
  si4: "Math.sqrt(s.B02*s.B02+s.B04*s.B04)",
  s1: "s.B04/s.B08",
  s3: "s.B02/s.B04",
  s5: "s.B04*s.B08/s.B03",
  s6: "s.B04*s.B08/s.B02",
  ndsal: "(s.B04-s.B08)/(s.B04+s.B08)",
  salsev: "Math.sqrt(Math.max(s.B02*s.B04,0))",
};

const hexRgb = (h: string) => `[${[1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(",")}]`;

/** Only the bands the layer needs (+ SCL for clouds, dataMask): Sentinel Hub reads and bills per input band, so an
 *  NDVI tile asks for 4 bands instead of 11 — faster tiles, fewer processing units, the same pixels. */
/** R · G · B bands of each band combination (Sentinel Hub names). */
const SH_RGB: Record<Composite, [string, string, string]> = {
  truecolor: ["B04", "B03", "B02"], falsecolor: ["B08", "B04", "B03"], agriculture: ["B11", "B08", "B02"], swir: ["B12", "B8A", "B04"],
};
const isComposite = (l: string): l is Composite => l in SH_RGB;

function inputBands(layer: FieldIndex | Composite): string[] {
  if (isComposite(layer)) return [...SH_RGB[layer], "dataMask"];
  return [...new Set(SH_EXPR[layer].match(/B(?:8A|\d\d)/g) ?? []), "SCL", "dataMask"];
}

function evalscript(layer: FieldIndex | Composite, lo: number, hi: number, contrast = false): string {
  const head = `//VERSION=3
function setup(){return{input:[{bands:${JSON.stringify(inputBands(layer))}}],output:{bands:4}};}
`;
  if (isComposite(layer)) {
    // same display stretch as the API's tiles: natural colour /0.3, the infrared combinations /0.5, gamma 1.6
    const [r, g, b] = SH_RGB[layer], k = layer === "truecolor" ? 0.3 : 0.5;
    return `${head}function evaluatePixel(s){var g=function(v){return Math.pow(Math.min(Math.max(v/${k},0),1),1/1.6);};return[g(s.${r}),g(s.${g}),g(s.${b}),s.dataMask];}`;
  }
  const st = indexStops(layer, lo, hi, contrast);
  return `${head}var S=[${st.map(([v]) => v.toFixed(6)).join(",")}],C=[${st.map(([, c]) => hexRgb(c)).join(",")}];
function evaluatePixel(s){if(!s.dataMask)return[0,0,0,0];
var c=s.SCL;if(c==3||c==8||c==9||c==10||c==11)return[0.816,0.835,0.867,0.92];
var v=${SH_EXPR[layer]};if(!isFinite(v))return[0,0,0,0];var r=colorBlend(v,S,C);return[r[0],r[1],r[2],1];}`;
}

/** Every field at once over the last weeks: per pixel, the newest acquisition where the field is clear. A cloudy pass
 *  (Sentinel-2's own scene cover can be low while the field itself is under cloud) never greys a field that an earlier
 *  pass saw clearly; grey only where no pass in the window was clear. */
function evalscriptLatestClear(layer: FieldIndex, lo: number, hi: number, contrast = false): string {
  const st = indexStops(layer, lo, hi, contrast);
  return `//VERSION=3
function setup(){return{input:[{bands:${JSON.stringify(inputBands(layer))}}],output:{bands:4},mosaicking:"ORBIT"};}
function preProcessScenes(c){c.scenes.orbits.sort(function(a,b){return new Date(b.dateFrom)-new Date(a.dateFrom);});return c;}
var S=[${st.map(([v]) => v.toFixed(6)).join(",")}],C=[${st.map(([, c]) => hexRgb(c)).join(",")}];
function evaluatePixel(ss){var seen=false;for(var i=0;i<ss.length;i++){var s=ss[i];if(!s.dataMask)continue;seen=true;
var c=s.SCL;if(c==3||c==8||c==9||c==10||c==11)continue;var v=${SH_EXPR[layer]};if(!isFinite(v))continue;
var r=colorBlend(v,S,C);return[r[0],r[1],r[2],1];}return seen?[0.816,0.835,0.867,0.92]:[0,0,0,0];}`;
}

const R = 6378137;
const merc = ([lon, lat]: number[]) => [(lon * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2)) * R];

/** Field outline as WKT in EPSG:3857 (WMS GEOMETRY clip), lightly simplified to keep the URL short. */
function aoiWkt(g: GeoJSON.MultiPolygon): string {
  const ring = (r: number[][]) => {
    const step = Math.max(1, Math.floor(r.length / 160));
    const pts = r.filter((_, i) => i % step === 0 || i === r.length - 1).map(merc);
    return `(${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(",")})`;
  };
  return `MULTIPOLYGON(${g.coordinates.map((poly) => `(${poly.map(ring).join(",")})`).join(",")})`;
}

/** Contrast range of one image from its p10–p90 (±20 %), stretched over the field's own values (like the productivity map), never narrower than 5 % of the index's range — the
 *  same rule as the API (indices.widen_range): a truly uniform field is not blown up into noise. */
export function contrastRange(ix: FieldIndex, p10: number, p90: number): [number, number] {
  const [alo, ahi] = INDEX_INFO[ix].range.map(Number) as [number, number];
  const pad = (p90 - p10) * 0.2;
  let lo = p10 - pad, hi = p90 + pad;
  const span = (ahi - alo) * 0.05;
  if (hi - lo >= span) return [lo, hi];
  const mid = (lo + hi) / 2;
  lo = mid - span / 2; hi = mid + span / 2;
  if (lo < alo) return [alo, alo + span];
  if (hi > ahi) return [ahi - span, ahi];
  return [lo, hi];
}

/** Sentinel-2 is 10 m: past z15 (4.8 m per 256-px tile pixel) a tile only adds pixels the map can enlarge itself.
 *  Index sources stop there (512-px WMS tiles one level earlier) — far fewer requests when zoomed in, same image. */
/** Deepest zoom the server draws: deep enough that a field's edge is cut at screen sharpness (a tile pixel ≈ 0.6 m at
 *  z18), so zooming in never shows the boundary as a staircase of stretched pixels. */
export const liveMaxZoom = (tileSize: number) => (tileSize >= 512 ? 17 : 18);

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

/** Tile template for one acquisition + layer, clipped to the field. */
export function liveTiles(c: LiveConfig, field: { id: string; geometry: GeoJSON.MultiPolygon; bbox: [number, number, number, number]; geom_updated_at?: string | null },
  sceneId: string, date: string, layer: FieldIndex | Composite, range?: [number, number] | null, contrast = false, detail: ClassDetail = 5): { tiles: string[]; bounds: [number, number, number, number]; tileSize: number } {
  const [lo, hi] = isComposite(layer) ? [0, 1] : range ?? (INDEX_INFO[layer].range.map(Number) as [number, number]);
  const pad = 0.002;
  const bounds: [number, number, number, number] = [field.bbox[0] - pad, field.bbox[1] - pad, field.bbox[2] + pad, field.bbox[3] + pad];
  if (c.provider === "sentinel-hub-wms" && c.wms_url) {
    const q = new URLSearchParams({
      SERVICE: "WMS", REQUEST: "GetMap", VERSION: "1.3.0", FORMAT: "image/png", TRANSPARENT: "true", CRS: "EPSG:3857",
      WIDTH: "512", HEIGHT: "512", TIME: `${date}/${date}`, MAXCC: "100", PRIORITY: "leastCC", SHOWLOGO: "false",
      LAYERS: "__LAYER__", EVALSCRIPT: b64(evalscript(layer, lo, hi, !isComposite(layer) && !!range)), GEOMETRY: aoiWkt(field.geometry),
    });
    return { tiles: [`${c.wms_url}?${q.toString().replace("__LAYER__", "{layer}")}&BBOX={bbox-epsg-3857}`], bounds, tileSize: 512 };
  }
  // the boundary version: a tile clipped to an old boundary is never reused; contrast: stretched over the field the
  // way the farm map is, so the field's page and the map show the same colours
  const g = `g=${encodeURIComponent(field.geom_updated_at ?? "")}`;
  // Classes in more detail: 10 or 15 equal classes in the same colours (the server's own class table)
  const nq = !contrast && !range && detail !== 5 ? `&n=${detail}` : "";
  const qs = isComposite(layer) ? `?${g}` : range ? `?vmin=${lo}&vmax=${hi}&s=${COLOUR_STANDARD}&${g}` : `?s=${COLOUR_STANDARD}&${g}${contrast ? "&contrast=1" : ""}${nq}`;
  return { tiles: [`${API_BASE}/api/v1/fields/${field.id}/tiles/${encodeURIComponent(sceneId)}/${layer}/{z}/{x}/{y}.png${qs}`], bounds, tileSize: 256 };
}

/** Resolve the WMS layer placeholder once it is known. */
export async function resolveLive(t: { tiles: string[] }): Promise<string[]> {
  if (!t.tiles[0].includes("{layer}")) return t.tiles;
  const layer = (await wmsLayer) ?? "";
  return t.tiles.map((u) => u.replace("{layer}", encodeURIComponent(layer)));
}

/** A short fingerprint of the field set (ids, boundary edits, newest image): part of every farm-tile address, so a
 *  deleted, added or redrawn field can never be served from a tile the browser cached before. */
export function fieldsVersion(fields: { id?: string; geom_updated_at?: string | null; latest_ndvi_date?: string | null }[]): string {
  let h = 5381;
  const s = fields.map((f) => `${f.id ?? ""}:${f.geom_updated_at ?? ""}:${f.latest_ndvi_date ?? ""}`).sort().join("|");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Every field filled at once (OneSoil "Filling"): our farm tiles (latest clear image per field, contrast per field),
 *  or one Sentinel Hub WMS layer clipped to all fields with the most recent low-cloud pixels. */
export function farmTiles(c: LiveConfig, fields: { id?: string; geometry: GeoJSON.MultiPolygon; bbox: [number, number, number, number]; geom_updated_at?: string | null; latest_ndvi_date?: string | null }[],
  layer: FieldIndex, contrast: boolean, farmId?: string, date?: string | null, detail: ClassDetail = 5, only?: string[]): { tiles: string[]; bounds: [number, number, number, number] | undefined; tileSize: number } | null {
  if (!fields.length) return null;
  const b = fields.reduce<[number, number, number, number]>((a, f) => [Math.min(a[0], f.bbox[0]), Math.min(a[1], f.bbox[1]), Math.max(a[2], f.bbox[2]), Math.max(a[3], f.bbox[3])], [180, 90, -180, -90]);
  const bounds: [number, number, number, number] = [b[0] - 0.01, b[1] - 0.01, b[2] + 0.01, b[3] + 0.01];
  // one Sentinel Hub layer can only stretch every field over the same range; Contrast spreads each field over its own
  // values (as the field's Status card shows it), so it is always drawn by our farm tiles
  if (!contrast && !date && c.provider === "sentinel-hub-wms" && c.wms_url && fields.length <= 60) {
    const today = new Date();
    const from = new Date(today.getTime() - 45 * 864e5);
    const [lo, hi] = INDEX_INFO[layer].range.map(Number);
    const wkt = `MULTIPOLYGON(${fields.flatMap((f) => f.geometry.coordinates.map((poly) => {
      const ring = poly[0];
      const step = Math.max(1, Math.floor(ring.length / 40));
      const pts = ring.filter((_, i) => i % step === 0 || i === ring.length - 1).map(merc);
      return `((${pts.map(([x, y]) => `${x.toFixed(0)} ${y.toFixed(0)}`).join(",")}))`;
    })).join(",")})`;
    const q = new URLSearchParams({
      SERVICE: "WMS", REQUEST: "GetMap", VERSION: "1.3.0", FORMAT: "image/png", TRANSPARENT: "true", CRS: "EPSG:3857", WIDTH: "512", HEIGHT: "512",
      TIME: `${from.toISOString().slice(0, 10)}/${today.toISOString().slice(0, 10)}`, MAXCC: "80", PRIORITY: "mostRecent", SHOWLOGO: "false",
      LAYERS: "__LAYER__", EVALSCRIPT: b64(evalscriptLatestClear(layer, lo, hi, contrast)), GEOMETRY: wkt,
    });
    return { tiles: [`${c.wms_url}?${q.toString().replace("__LAYER__", "{layer}")}&BBOX={bbox-epsg-3857}`], bounds, tileSize: 512 };
  }
  // a date picked from the images strip: every field from its image of that day
  const qs = new URLSearchParams({ mode: contrast ? "contrast" : "absolute", ...(farmId ? { farm_id: farmId } : {}), ...(date ? { date } : {}), ...(!contrast && detail !== 5 ? { n: String(detail) } : {}), ...(only?.length ? { ids: only.join(",") } : {}), v: `${fieldsVersion(fields)}${COLOUR_STANDARD}` });
  return { tiles: [`${API_BASE}/api/v1/farm-tiles/${layer}/{z}/{x}/{y}.png?${qs}`], bounds, tileSize: 256 };
}
