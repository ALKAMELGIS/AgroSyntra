import type { Corners, Observation } from "@/lib/api";
import STANDARD from "./index-classes.json";

export type MapReadyObservation = Observation & { image_url: string; corners: Corners };

export function observationMapReady(o: Observation | null | undefined): o is MapReadyObservation {
  return Boolean(o?.image_url && o.corners?.length);
}

/** Image to draw for an observation: the per-field 2–98 % stretch ("Contrasted", OneSoil's default) when stored. */
export function observationImage(o: MapReadyObservation, contrast: boolean): string {
  return (contrast && o.contrast_url) || o.image_url;
}

/** Observation opened by default for an index: the most recent mostly-clear one (OneSoil opens the latest
 *  usable image), preferring dates that already have a map image; else the most recent of all. */
export function pickBestObservation(data: Observation[] | undefined, ix: FieldIndex): Observation | null {
  if (!data?.length) return null;
  const forIndex = data.filter((o) => !o.index || o.index === ix).sort((a, b) => a.date.localeCompare(b.date));
  if (!forIndex.length) return null;
  const clear = forIndex.filter((o) => o.valid_fraction >= 0.55);
  const latestClear = clear[clear.length - 1];
  const latestClearMapped = clear.filter(observationMapReady).pop();
  // a mapped image no more than ~3 weeks older than the newest clear date wins (no extra analysis needed)
  if (latestClearMapped && latestClear && (Date.parse(latestClear.date) - Date.parse(latestClearMapped.date)) <= 21 * 864e5) return latestClearMapped;
  return latestClear ?? forIndex[forIndex.length - 1];
}

/** Every index the backend computes from Sentinel-2 L2A (mirror of Backend/app/services/indices.py). */
export type FieldIndex =
  | "ndvi" | "savi" | "msavi" | "evi" | "vari"
  | "gndvi" | "ndre" | "reci" | "cigreen" | "cire" | "psri"
  | "ndmi" | "lswi" | "ndii" | "msi" | "ndwi" | "mndwi"
  | "bsi" | "nbr" | "ndti" | "si" | "cmr";

export type IndexGroup = "vegetation" | "chlorophyll" | "water" | "soil";


/** The index colour standard (mirror of Backend/app/data/index_classes.json, which the server renders with): four
 *  families of named classes. "Classes" (absolute) colours each pixel by its class; "Contrast" stretches the family's
 *  colours over the field. Indices without published breaks use their family's smooth ramp in both. */

export type IndexClass = { en: string; ar: string; color: string; lo: number | null; hi: number | null };
type Scheme = { family: string; familyEn: string; familyAr: string; smooth: string[]; classes: IndexClass[] | null; range: [number, number] | null; stops: [number, string][] | null };
type Std = { families: Record<string, { en: string; ar: string; classes: { en: string; ar: string; color: string }[]; smooth: string[] }>;
  indices: Record<string, { family: string; breaks?: number[]; reverse?: boolean; stops?: [number, string][] }> };

const SCHEMES: Record<string, Scheme> = Object.fromEntries(Object.entries((STANDARD as unknown as Std).indices).map(([k, spec]) => {
  const fam = (STANDARD as unknown as Std).families[spec.family];
  const smooth = spec.reverse ? [...fam.smooth].reverse() : fam.smooth;
  let classes: IndexClass[] | null = null, range: [number, number] | null = null;
  const b = spec.breaks;
  if (b?.length) {
    const cl = spec.reverse ? [...fam.classes].reverse() : fam.classes;
    const edges = [null, ...b, null];
    classes = cl.map((c, i) => ({ ...c, lo: edges[i], hi: edges[i + 1] }));
    range = [+(b[0] - (b[1] - b[0])).toFixed(4), +(b[b.length - 1] + (b[b.length - 1] - b[b.length - 2])).toFixed(4)];
  }
  // published colour stops (NDMI, NDWI: Sentinel Hub's scripts) set the range and are drawn as that continuous ramp
  const stops = spec.stops?.length ? spec.stops : null;
  if (stops) range = [stops[0][0], stops[stops.length - 1][0]];
  return [k, { family: spec.family, familyEn: fam.en, familyAr: fam.ar, smooth, classes, range, stops }];
}));

const IX: Record<string, string[]> = Object.fromEntries(Object.entries(SCHEMES).map(([k, v]) => [k, v.smooth]));

type Info = { label: string; desc: string; formula: string; range: [string, string]; colors: string[]; group: IndexGroup; basic?: boolean };
export const INDEX_INFO: Record<FieldIndex, Info> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigour", formula: "(B8 − B4) / (B8 + B4)", range: ["0.0", "0.9"], colors: IX.ndvi, group: "vegetation", basic: true },
  savi: { label: "SAVI", desc: "Soil-adjusted vegetation", formula: "1.5 · (B8 − B4) / (B8 + B4 + 0.5)", range: ["0.0", "0.8"], colors: IX.savi, group: "vegetation" },
  msavi: { label: "MSAVI", desc: "Young crops, bare soil between rows", formula: "(2·B8 + 1 − √((2·B8 + 1)² − 8·(B8 − B4))) / 2", range: ["0.0", "0.8"], colors: IX.msavi, group: "vegetation" },
  evi: { label: "EVI", desc: "Dense canopies", formula: "2.5 · (B8 − B4) / (B8 + 6·B4 − 7.5·B2 + 1)", range: ["0.0", "0.8"], colors: IX.evi, group: "vegetation" },
  vari: { label: "VARI", desc: "Visible-light vegetation", formula: "(B3 − B4) / (B3 + B4 − B2)", range: ["-0.2", "0.5"], colors: IX.vari, group: "vegetation" },
  gndvi: { label: "GNDVI", desc: "Chlorophyll", formula: "(B8 − B3) / (B8 + B3)", range: ["0.0", "0.9"], colors: IX.gndvi, group: "chlorophyll" },
  ndre: { label: "NDRE", desc: "Nitrogen status", formula: "(B8 − B5) / (B8 + B5)", range: ["0.0", "0.6"], colors: IX.ndre, group: "chlorophyll" },
  reci: { label: "RECI", desc: "Red-edge chlorophyll", formula: "B8 / B5 − 1", range: ["0", "6"], colors: IX.reci, group: "chlorophyll" },
  cigreen: { label: "CIgreen", desc: "Green chlorophyll", formula: "B8 / B3 − 1", range: ["0", "8"], colors: IX.cigreen, group: "chlorophyll" },
  cire: { label: "CIRE", desc: "Red-edge chlorophyll (B6)", formula: "B8 / B6 − 1", range: ["0", "3"], colors: IX.cire, group: "chlorophyll" },
  psri: { label: "PSRI", desc: "Senescence and ripening", formula: "(B4 − B2) / B6", range: ["-0.1", "0.3"], colors: IX.psri, group: "chlorophyll" },
  ndmi: { label: "NDMI", desc: "Canopy moisture", formula: "(B8 − B11) / (B8 + B11)", range: ["-0.2", "0.6"], colors: IX.ndmi, group: "water", basic: true },
  lswi: { label: "LSWI", desc: "Land surface water", formula: "(B8 − B11) / (B8 + B11)", range: ["-0.2", "0.6"], colors: IX.lswi, group: "water" },
  ndii: { label: "NDII", desc: "Leaf water (narrow NIR)", formula: "(B8A − B11) / (B8A + B11)", range: ["-0.2", "0.6"], colors: IX.ndii, group: "water" },
  msi: { label: "MSI", desc: "Moisture stress", formula: "B11 / B8", range: ["0.2", "2.0"], colors: IX.msi, group: "water" },
  ndwi: { label: "NDWI", desc: "Surface water", formula: "(B3 − B8) / (B3 + B8)", range: ["-0.6", "0.2"], colors: IX.ndwi, group: "water", basic: true },
  mndwi: { label: "MNDWI", desc: "Open water, waterlogging", formula: "(B3 − B11) / (B3 + B11)", range: ["-0.6", "0.4"], colors: IX.mndwi, group: "water" },
  bsi: { label: "BSI", desc: "Bare soil", formula: "((B11 + B4) − (B8 + B2)) / ((B11 + B4) + (B8 + B2))", range: ["-0.4", "0.4"], colors: IX.bsi, group: "soil" },
  nbr: { label: "NBR", desc: "Burn and stubble", formula: "(B8 − B12) / (B8 + B12)", range: ["-0.2", "0.8"], colors: IX.nbr, group: "soil" },
  ndti: { label: "NDTI", desc: "Crop residue", formula: "(B11 − B12) / (B11 + B12)", range: ["0.0", "0.3"], colors: IX.ndti, group: "soil" },
  si: { label: "Salinity", desc: "Salt crusts", formula: "√(B2 · B4)", range: ["0.0", "0.3"], colors: IX.si, group: "soil" },
  cmr: { label: "Clay", desc: "Clay minerals", formula: "B11 / B12", range: ["1.0", "2.0"], colors: IX.cmr, group: "soil" },
};

for (const [k, sc] of Object.entries(SCHEMES)) {
  const info = INDEX_INFO[k as FieldIndex];
  if (info && sc.range) info.range = [String(sc.range[0]), String(sc.range[1])];
}

export const ALL_INDICES = Object.keys(INDEX_INFO) as FieldIndex[];
const GROUP_LABEL: Record<IndexGroup, string> = { vegetation: "Vegetation", chlorophyll: "Chlorophyll & nitrogen", water: "Water & moisture", soil: "Soil & burn" };
export const INDEX_GROUPS: { id: IndexGroup; label: string; indices: FieldIndex[] }[] = (Object.keys(GROUP_LABEL) as IndexGroup[])
  .map((id) => ({ id, label: GROUP_LABEL[id], indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === id) }));
/** Indices included in every plan with satellite access. */
export const BASIC_INDICES = ALL_INDICES.filter((k) => INDEX_INFO[k].basic);
/** The plan feature that unlocks an index (same rule as the API's indices.feature_for). */
export const featureOf = (k: FieldIndex): string => (k === "ndvi" || k === "ndmi" || k === "ndwi" ? k : "advanced_indices");

/** The index's named classes, low to high values (null: no published breaks, a smooth scale). */
export function indexClasses(ix: FieldIndex): IndexClass[] | null {
  return SCHEMES[ix]?.classes ?? null;
}

/** The colour family of an index ("Plant vigour"…), in English and Arabic. */
export function indexFamily(ix: FieldIndex): { en: string; ar: string } {
  const sc = SCHEMES[ix];
  return { en: sc?.familyEn ?? "", ar: sc?.familyAr ?? "" };
}

/** The class a value falls in. */
export function classOf(ix: FieldIndex, v: number | null | undefined): IndexClass | null {
  const cl = indexClasses(ix);
  if (v == null || !cl) return null;
  return cl.find((c) => c.hi == null || v < c.hi) ?? cl[cl.length - 1];
}

/** CSS gradient of the scale: hard-edged class bands (each as wide as its share of the display range) or, for Contrast
 *  and indices without classes, the family's smooth ramp. */
export function indexRampCss(ix: FieldIndex, contrast = false, dir = "90deg"): string {
  const st = SCHEMES[ix]?.stops;
  if (st && !contrast) {
    const [lo, hi] = [st[0][0], st[st.length - 1][0]];
    return `linear-gradient(${dir}, ${st.map(([v, c]) => `${c} ${Math.round(((v - lo) / (hi - lo)) * 1000) / 10}%`).join(", ")})`;
  }
  const cl = indexClasses(ix);
  if (contrast || !cl) return `linear-gradient(${dir}, ${INDEX_INFO[ix].colors.join(", ")})`;
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const pct = (v: number | null, end: number) => (v == null ? end : Math.round(((v - lo) / (hi - lo)) * 1000) / 10);
  return `linear-gradient(${dir}, ${cl.map((c) => `${c.color} ${pct(c.lo, 0)}% ${pct(c.hi, 100)}%`).join(", ")})`;
}

/** Colour of a value on a ramp of (value, colour) stops, blended between its neighbours. */
function colorAt(stops: [number, string][], v: number): string {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i];
    if (v <= b) {
      const [a, ca] = stops[i - 1];
      const t = b > a ? (v - a) / (b - a) : 0;
      const p = (c: string, k: number) => parseInt(c.slice(1 + 2 * k, 3 + 2 * k), 16);
      return `#${[0, 1, 2].map((k) => Math.round(p(ca, k) + (p(cb, k) - p(ca, k)) * t).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return stops[stops.length - 1][1];
}

/** A small swatch of an index (menus, the layer button): its family's smooth ramp, low on the left. Class bands are
 *  for the map legend, where there is room to read them. */
export function indexChipCss(ix: FieldIndex): string {
  return `linear-gradient(90deg, ${INDEX_INFO[ix].colors.join(", ")})`;
}

/** Colour of one value: its class colour, else its place on the smooth ramp. */
export function indexColor(ix: FieldIndex, v: number | null | undefined): string {
  if (v == null) return "#C3CAD4";
  const st = SCHEMES[ix]?.stops;
  if (st) return colorAt(st, v);
  const c = classOf(ix, v);
  if (c) return c.color;
  const info = INDEX_INFO[ix];
  const lo = Number(info.range[0]), hi = Number(info.range[1]);
  const t = Math.max(0, Math.min(0.999, (v - lo) / (hi - lo || 1)));
  return info.colors[Math.floor(t * info.colors.length)];
}

/** Value → colour stops for a renderer that blends between stops: classes as flat bands (two stops per class),
 *  else the smooth ramp spread over [lo, hi]. */
export function indexStops(ix: FieldIndex, lo: number, hi: number, contrast: boolean): [number, string][] {
  const st = SCHEMES[ix]?.stops;
  if (st && !contrast) return st.map(([v, c]) => [v, c]);
  const cl = indexClasses(ix);
  if (contrast || !cl) {
    const cols = INDEX_INFO[ix].colors;
    return cols.map((c, i) => [lo + ((hi - lo) * i) / (cols.length - 1), c]);
  }
  const [rlo, rhi] = INDEX_INFO[ix].range.map(Number);
  return cl.flatMap((c) => [[c.lo ?? rlo, c.color], [(c.hi ?? rhi) - 1e-6, c.color]] as [number, string][]);
}

/** Part of every index tile address: a new colour standard must never be served from tiles the browser kept. */
export const COLOUR_STANDARD = "c2";
