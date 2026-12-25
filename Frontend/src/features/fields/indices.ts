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
  | "bsi" | "nbr" | "ndti" | "si" | "cmr" | "fvc" | "lai" | "fpar" | "cvc"
  | "osavi"  | "evi2"  | "dvi"  | "rvi"  | "ipvi"  | "gli"  | "rgbvi"  | "grvi"
  | "nirv"  | "wdrvi"  | "gemi"  | "ndre2"  | "ndre3"  | "mtci"  | "mcari"  | "tcari"
  | "sipi"  | "ari"  | "ari2"  | "srre"  | "msrre"  | "rendvi"  | "nd710"  | "cire2"
  | "nbi"  | "nmdi"  | "gvmi"  | "aweinsh"  | "aweish"  | "wi2015"  | "nddi"  | "dbsi"
  | "bi"  | "sirn"  | "sssi"  | "srsi"  | "ri"  | "cri"  | "ndsis"  | "bi2"
  | "srr"  | "bssr"  | "si2"  | "si4"  | "s1"  | "s3"  | "s5"  | "s6"  | "ndsal"  | "salsev";

export type IndexGroup = "vegetation" | "chlorophyll" | "stress" | "water" | "openwater" | "soil" | "salinity";


/** The index colour standard (mirror of Backend/app/data/index_classes.json, which the server renders with): every index
 *  in classes of exact ColorBrewer colours, one scheme per meaning. n = the palette's colours, equal steps over the
 *  display range [lo, hi]; a value takes palette[min(n − 1, floor(t·n))], t = (v − lo)/(hi − lo) clamped to 0..1.
 *  "Contrast" keeps the same classes over the field's own p2–p98. Named indices (NDVI…) name each class by meaning. */

export type IndexClass = { en: string; ar: string; color: string; lo: number | null; hi: number | null };
type Scheme = { family: string; familyEn: string; familyAr: string; palette: string; flip: boolean; smooth: string[]; classes: IndexClass[]; range: [number, number]; stops: [number, string][] | null };
type Std = { families: Record<string, { en: string; ar: string; classes: { en: string; ar: string; color: string }[] }>;
  palettes: Record<string, { en: string; ar: string; colors: string[] }>;
  indices: Record<string, { family: string; palette: string; flip?: boolean; range: [number, number]; breaks?: number[]; reverse?: boolean }> };

const num = (v: number) => (Math.abs(v) < 10 ? v.toFixed(3) : v.toFixed(1)).replace(/\.?0+$/, "");
const SCHEMES: Record<string, Scheme> = Object.fromEntries(Object.entries((STANDARD as unknown as Std).indices).map(([k, spec]) => {
  const std = STANDARD as unknown as Std;
  const fam = std.families[spec.family];
  const pal = std.palettes[spec.palette].colors;
  const colors = spec.flip ? [...pal].reverse() : pal;
  const n = colors.length, [lo, hi] = spec.range;
  const e = Array.from({ length: n + 1 }, (_, i) => +(lo + ((hi - lo) * i) / n).toFixed(6));
  const named = spec.breaks?.length ? { cl: spec.reverse ? [...fam.classes].reverse() : fam.classes, b: spec.breaks } : null;
  const classes = colors.map((color, i) => {
    let en: string, ar: string;
    if (named) { const mid = (e[i] + e[i + 1]) / 2; const c = named.cl[named.b.filter((x) => mid >= x).length]; en = c.en; ar = c.ar; }
    else en = ar = `${num(e[i])} – ${num(e[i + 1])}`;
    return { en, ar, color, lo: i === 0 ? null : e[i], hi: i === n - 1 ? null : e[i + 1] };
  });
  return [k, { family: spec.family, familyEn: fam.en, familyAr: fam.ar, palette: spec.palette, flip: !!spec.flip, smooth: colors, classes, range: [lo, hi], stops: null }];
}));

/** The palette as a legend's tooltip names it: "ColorBrewer BrBG · 10 classes". */
export function indexPaletteLabel(ix: FieldIndex): string {
  const sc = SCHEMES[ix];
  return sc ? `ColorBrewer ${sc.palette}${sc.flip ? " (reversed)" : ""} · ${sc.smooth.length} classes` : "";
}

/** Hard-stop CSS of n equal classes (class k fills k/n to (k + 1)/n). */
const hardStops = (cols: string[], dir: string) =>
  `linear-gradient(${dir}, ${cols.map((c, k) => `${c} ${Math.round((k / cols.length) * 1000) / 10}% ${Math.round(((k + 1) / cols.length) * 1000) / 10}%`).join(", ")})`;

const IX: Record<string, string[]> = Object.fromEntries(Object.entries(SCHEMES).map(([k, v]) => [k, v.smooth]));

type Info = { label: string; desc: string; formula: string; range: [string, string]; colors: string[]; group: IndexGroup; basic?: boolean };
export const INDEX_INFO: Record<FieldIndex, Info> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigour", formula: "(B8 − B4) / (B8 + B4)", range: ["0.1", "0.85"], colors: IX.ndvi, group: "vegetation", basic: true },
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
  si: { label: "SI · Salinity Index", desc: "Salt crusts", formula: "√(B2 · B4)", range: ["0.0", "0.3"], colors: IX.si, group: "salinity" },
  cmr: { label: "Clay", desc: "Clay minerals", formula: "B11 / B12", range: ["1.0", "2.0"], colors: IX.cmr, group: "soil" },
  fvc: { label: "FVC %", desc: "Vegetation cover", formula: "100 · clamp((NDVI − 0.15) / 0.75, 0, 1)", range: ["0", "100"], colors: IX.fvc, group: "vegetation" },
  lai: { label: "LAI", desc: "Leaf area index (from SAVI)", formula: "−ln((0.69 − SAVI) / 0.59) / 0.91, 0..6", range: ["0", "6"], colors: IX.lai, group: "vegetation" },
  fpar: { label: "FPAR", desc: "Light absorbed by the canopy", formula: "clamp(1.24 · NDVI − 0.168, 0, 0.95)", range: ["0", "0.95"], colors: IX.fpar, group: "vegetation" },
  cvc: { label: "CVC", desc: "Crop vigour composite", formula: "¼ · (NDVI + NDRE/0.7 + GNDVI/0.9 + (NDMI + 0.4)), each 0..1", range: ["0", "1"], colors: IX.cvc, group: "vegetation" },
  osavi: { label: "OSAVI", desc: "Optimised soil-adjusted vegetation", formula: "(B8 − B4) / (B8 + B4 + 0.16)", range: ["0.0", "0.8"], colors: IX.osavi, group: "vegetation" },
  evi2: { label: "EVI2", desc: "Two-band EVI (no blue)", formula: "2.5 · (B8 − B4) / (B8 + 2.4·B4 + 1)", range: ["0.0", "0.8"], colors: IX.evi2, group: "vegetation" },
  dvi: { label: "DVI", desc: "Difference vegetation", formula: "B8 − B4", range: ["0.0", "0.5"], colors: IX.dvi, group: "vegetation" },
  rvi: { label: "RVI", desc: "Ratio vegetation", formula: "B8 / B4", range: ["1.0", "10.0"], colors: IX.rvi, group: "vegetation" },
  ipvi: { label: "IPVI", desc: "Infrared percentage vegetation", formula: "B8 / (B8 + B4)", range: ["0.5", "0.95"], colors: IX.ipvi, group: "vegetation" },
  gli: { label: "GLI", desc: "Green leaf (visible bands)", formula: "(2·B3 − B4 − B2) / (2·B3 + B4 + B2)", range: ["-0.1", "0.3"], colors: IX.gli, group: "vegetation" },
  rgbvi: { label: "RGBVI", desc: "RGB vegetation", formula: "(B3² − B4·B2) / (B3² + B4·B2)", range: ["-0.2", "0.6"], colors: IX.rgbvi, group: "vegetation" },
  grvi: { label: "GRVI", desc: "Green ratio vegetation", formula: "B8 / B3", range: ["1.0", "10.0"], colors: IX.grvi, group: "vegetation" },
  nirv: { label: "NIRv", desc: "Near-infrared reflectance of vegetation", formula: "NDVI · B8", range: ["0.0", "0.4"], colors: IX.nirv, group: "vegetation" },
  wdrvi: { label: "WDRVI", desc: "Wide dynamic range vegetation", formula: "(0.1·B8 − B4) / (0.1·B8 + B4)", range: ["-0.8", "0.4"], colors: IX.wdrvi, group: "vegetation" },
  gemi: { label: "GEMI", desc: "Global environment monitoring", formula: "η·(1 − 0.25·η) − (B4 − 0.125) / (1 − B4)", range: ["0.0", "0.8"], colors: IX.gemi, group: "vegetation" },
  ndre2: { label: "NDRE2", desc: "Red edge 2 (B6)", formula: "(B8 − B6) / (B8 + B6)", range: ["0.0", "0.5"], colors: IX.ndre2, group: "chlorophyll" },
  ndre3: { label: "NDRE3", desc: "Red edge 3 (B7)", formula: "(B8 − B7) / (B8 + B7)", range: ["0.0", "0.3"], colors: IX.ndre3, group: "chlorophyll" },
  mtci: { label: "MTCI", desc: "MERIS terrestrial chlorophyll", formula: "(B6 − B5) / (B5 − B4)", range: ["0.0", "6.0"], colors: IX.mtci, group: "chlorophyll" },
  mcari: { label: "MCARI", desc: "Modified chlorophyll absorption", formula: "((B5 − B4) − 0.2·(B5 − B3)) · (B5 / B4)", range: ["0.0", "0.3"], colors: IX.mcari, group: "chlorophyll" },
  tcari: { label: "TCARI", desc: "Transformed chlorophyll absorption", formula: "3 · ((B5 − B4) − 0.2·(B5 − B3)·(B5 / B4))", range: ["0.0", "0.4"], colors: IX.tcari, group: "chlorophyll" },
  sipi: { label: "SIPI", desc: "Pigment ratio (carotenoids)", formula: "(B8 − B2) / (B8 − B4)", range: ["0.8", "1.4"], colors: IX.sipi, group: "chlorophyll" },
  ari: { label: "ARI", desc: "Anthocyanin (stress)", formula: "1 / B3 − 1 / B5", range: ["0.0", "8.0"], colors: IX.ari, group: "chlorophyll" },
  ari2: { label: "ARI2", desc: "Anthocyanin, NIR-weighted", formula: "B8 · (1 / B3 − 1 / B5)", range: ["0.0", "3.0"], colors: IX.ari2, group: "chlorophyll" },
  srre: { label: "SRRE", desc: "Red-edge simple ratio", formula: "B8 / B5", range: ["1.0", "6.0"], colors: IX.srre, group: "chlorophyll" },
  msrre: { label: "MSRRE", desc: "Modified red-edge ratio", formula: "√(B8 / B5 − 1)", range: ["0.0", "2.5"], colors: IX.msrre, group: "chlorophyll" },
  rendvi: { label: "RENDVI", desc: "Red-edge NDVI (narrow NIR)", formula: "(B8A − B5) / (B8A + B5)", range: ["0.0", "0.6"], colors: IX.rendvi, group: "chlorophyll" },
  nd710: { label: "ND710", desc: "Red edge B7–B5", formula: "(B7 − B5) / (B7 + B5)", range: ["0.0", "0.5"], colors: IX.nd710, group: "chlorophyll" },
  cire2: { label: "CIRE2", desc: "Red-edge chlorophyll (B8A, B6)", formula: "B8A / B6 − 1", range: ["0.0", "2.0"], colors: IX.cire2, group: "chlorophyll" },
  nbi: { label: "NBI", desc: "Nitrogen balance proxy", formula: "B8A / B4", range: ["1.0", "12.0"], colors: IX.nbi, group: "chlorophyll" },
  nmdi: { label: "NMDI", desc: "Soil and leaf moisture", formula: "(B8 − (B11 − B12)) / (B8 + (B11 − B12))", range: ["0.3", "0.9"], colors: IX.nmdi, group: "water" },
  gvmi: { label: "GVMI", desc: "Global vegetation moisture", formula: "((B8 + 0.1) − (B11 + 0.02)) / ((B8 + 0.1) + (B11 + 0.02))", range: ["-0.1", "0.5"], colors: IX.gvmi, group: "water" },
  aweinsh: { label: "AWEInsh", desc: "Water extraction (no shadow)", formula: "4·(B3 − B11) − (0.25·B8 + 2.75·B12)", range: ["-1.5", "0.5"], colors: IX.aweinsh, group: "water" },
  aweish: { label: "AWEIsh", desc: "Water extraction (shadow removed)", formula: "B2 + 2.5·B3 − 1.5·(B8 + B11) − 0.25·B12", range: ["-1.0", "0.4"], colors: IX.aweish, group: "water" },
  wi2015: { label: "WI2015", desc: "Water index 2015", formula: "1.7204 + 171·B3 + 3·B4 − 70·B8 − 45·B11 − 71·B12", range: ["-30.0", "15.0"], colors: IX.wi2015, group: "water" },
  nddi: { label: "NDDI", desc: "Drought (NDVI vs NDWI)", formula: "(NDVI − NDWI) / (NDVI + NDWI)", range: ["0.0", "3.0"], colors: IX.nddi, group: "water" },
  dbsi: { label: "DBSI", desc: "Dry bare soil", formula: "(B11 − B3) / (B11 + B3) − NDVI", range: ["-0.8", "0.4"], colors: IX.dbsi, group: "soil" },
  bi: { label: "BI", desc: "Brightness (red, NIR)", formula: "√(B4² + B8²)", range: ["0.0", "0.6"], colors: IX.bi, group: "soil" },
  sirn: { label: "SI (R+NIR)", desc: "Soil brightness, mean of red and NIR", formula: "(B4 + B8) / 2", range: ["0.0", "0.4"], colors: IX.sirn, group: "soil" },
  sssi: { label: "SSSI", desc: "Soil surface salinity proxy", formula: "B11 · B4 / B8", range: ["0.0", "0.4"], colors: IX.sssi, group: "soil" },
  srsi: { label: "SRSI", desc: "Soil redness ratio", formula: "B4² / (B3 · B2)", range: ["0.5", "3.0"], colors: IX.srsi, group: "soil" },
  ri: { label: "RI", desc: "Redness (red / green)", formula: "B4 / B3", range: ["0.5", "2.0"], colors: IX.ri, group: "soil" },
  cri: { label: "CRI", desc: "Red minus green", formula: "B4 − B3", range: ["-0.1", "0.1"], colors: IX.cri, group: "soil" },
  ndsis: { label: "NDSI soil", desc: "Bare soil (SWIR vs NIR)", formula: "(B11 − B8) / (B11 + B8)", range: ["-0.6", "0.4"], colors: IX.ndsis, group: "soil" },
  bi2: { label: "BI2", desc: "Brightness (green, red)", formula: "√(B3² + B4²)", range: ["0.0", "0.4"], colors: IX.bi2, group: "soil" },
  srr: { label: "SRR", desc: "Soil reflectance ratio", formula: "B11 / B4", range: ["0.5", "5.0"], colors: IX.srr, group: "soil" },
  bssr: { label: "SWIR ratio", desc: "Bare soil SWIR ratio", formula: "B12 / B11", range: ["0.4", "1.0"], colors: IX.bssr, group: "soil" },
  si2: { label: "SI2", desc: "Salinity (green, red, NIR)", formula: "√(B3² + B4² + B8²)", range: ["0.0", "0.6"], colors: IX.si2, group: "salinity" },
  si4: { label: "SI4", desc: "Salinity (blue, red)", formula: "√(B2² + B4²)", range: ["0.0", "0.4"], colors: IX.si4, group: "salinity" },
  s1: { label: "S1", desc: "Salinity ratio red / NIR", formula: "B4 / B8", range: ["0.0", "1.2"], colors: IX.s1, group: "salinity" },
  s3: { label: "S3", desc: "Salinity ratio blue / red", formula: "B2 / B4", range: ["0.3", "1.5"], colors: IX.s3, group: "salinity" },
  s5: { label: "S5", desc: "Salinity (red · NIR / green)", formula: "B4 · B8 / B3", range: ["0.0", "0.6"], colors: IX.s5, group: "salinity" },
  ndsal: { label: "NDSI · Salinity", desc: "Normalized Difference Salinity Index", formula: "(B4 − B8) / (B4 + B8)", range: ["-0.6", "0.2"], colors: IX.ndsal, group: "salinity" },
  salsev: { label: "Salinity severity", desc: "Salinity Index in five severity classes (non-saline … extremely saline)", formula: "√(B2 · B4), classes 0.10 / 0.15 / 0.20 / 0.25", range: ["0.05", "0.30"], colors: IX.salsev, group: "salinity" },
  s6: { label: "S6", desc: "Salinity (red · NIR / blue)", formula: "B4 · B8 / B2", range: ["0.0", "1.0"], colors: IX.s6, group: "salinity" },
};

for (const [k, sc] of Object.entries(SCHEMES)) {
  const info = INDEX_INFO[k as FieldIndex];
  if (info) info.range = [String(sc.range[0]), String(sc.range[1])];
}

export const ALL_INDICES = Object.keys(INDEX_INFO) as FieldIndex[];
const GROUP_LABEL: Record<IndexGroup, string> = { vegetation: "Vegetation", chlorophyll: "Chlorophyll & nitrogen", stress: "Stress pigments", water: "Canopy water", openwater: "Open water", soil: "Soil & burn", salinity: "Salinity" };
// each index is listed with the indices drawn in the same colours, so a group reads as one family
const PALETTE_GROUP: Record<string, IndexGroup> = { RdYlGn5: "vegetation", YlGn5: "chlorophyll", RdPu5: "stress", BrBG5: "water", Blues5: "openwater", YlOrBr5: "soil", YlOrRd5: "salinity" };
for (const k of ALL_INDICES) { const g = PALETTE_GROUP[SCHEMES[k]?.palette ?? ""]; if (g) INDEX_INFO[k].group = g; }
export const INDEX_GROUPS: { id: IndexGroup; label: string; indices: FieldIndex[] }[] = (Object.keys(GROUP_LABEL) as IndexGroup[])
  .map((id) => ({ id, label: GROUP_LABEL[id], indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === id) }));
/** Indices included in every plan with satellite access. */
export const BASIC_INDICES = ALL_INDICES.filter((k) => INDEX_INFO[k].basic);
/** The plan feature that unlocks an index (same rule as the API's indices.feature_for). */
export const featureOf = (k: FieldIndex): string => (k === "ndvi" || k === "ndmi" || k === "ndwi" ? k : "advanced_indices");

/** The index's classes, low to high values (lo / hi null at the open ends). */
export function indexClasses(ix: FieldIndex): IndexClass[] | null {
  return SCHEMES[ix]?.classes ?? null;
}

/** The colour family of an index ("Plant vigour"…), in English and Arabic. */
export function indexFamily(ix: FieldIndex): { en: string; ar: string } {
  const sc = SCHEMES[ix];
  return { en: sc?.familyEn ?? "", ar: sc?.familyAr ?? "" };
}

/** Where a value sits on the index's scale, 0 (low end) to 1: the same equal classes the ramp draws. */
export function indexPosition(ix: FieldIndex, v: number): number {
  const [lo, hi] = SCHEMES[ix]?.range ?? INDEX_INFO[ix].range.map(Number);
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1)));
}

/** The class a value falls in: palette[min(n − 1, floor(t·n))]. */
export function classOf(ix: FieldIndex, v: number | null | undefined): IndexClass | null {
  const sc = SCHEMES[ix];
  if (v == null || !sc) return null;
  const [lo, hi] = sc.range, n = sc.classes.length;
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1)));
  return sc.classes[Math.min(n - 1, Math.floor(t * n))];
}

/** CSS of the scale: the classes as hard-edged equal bands (the same in Contrast, over the field's own range). */
export function indexRampCss(ix: FieldIndex, _contrast = false, dir = "90deg"): string {
  return hardStops(SCHEMES[ix]?.smooth ?? INDEX_INFO[ix].colors, dir);
}

/** A small swatch of an index (menus, the layer button): its classes, low on the left. */
export function indexChipCss(ix: FieldIndex): string {
  return hardStops(SCHEMES[ix]?.smooth ?? INDEX_INFO[ix].colors, "90deg");
}

/** Colour of one value: its class colour. */
export function indexColor(ix: FieldIndex, v: number | null | undefined): string {
  if (v == null) return "#C3CAD4";
  return classOf(ix, v)?.color ?? "#C3CAD4";
}

/** Value → colour stops for a renderer that blends between stops: the classes as flat bands (two stops per class), equal
 *  steps over [lo, hi] — the display range, or the field's p2–p98 in Contrast. */
export function indexStops(ix: FieldIndex, lo: number, hi: number, contrast: boolean): [number, string][] {
  const sc = SCHEMES[ix];
  const cols = sc?.smooth ?? INDEX_INFO[ix].colors;
  const [a, b] = contrast || !sc ? [lo, hi] : sc.range;
  const n = cols.length;
  return cols.flatMap((c, k) => [[a + ((b - a) * k) / n, c], [a + ((b - a) * (k + 1)) / n - 1e-6, c]] as [number, string][]);
}

/** Part of every index tile address: a new colour standard must never be served from tiles the browser kept. */
export const COLOUR_STANDARD = "c5"; // c4: vigour classes in deeper colours; c5: NDVI classes over 0.1–0.85 (edges 0.25 · 0.4 · 0.55 · 0.7)


/** How finely Classes divides an index: 5 named classes, or 10 / 15 in the same colours for a closer look. */
export type ClassDetail = 5 | 10 | 15;

const hex = (c: string) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
/** The colours of `n` equal classes: class k takes the class colours' blend at k / (n − 1) — the server's own table
 *  (live_tiles._lut_classes), so the legend and the map match. */
export function classColors(ix: FieldIndex, n: number): string[] {
  const base = [...new Set(SCHEMES[ix]?.smooth ?? INDEX_INFO[ix].colors)];
  if (n === base.length) return base;
  return Array.from({ length: n }, (_, k) => {
    const t = (k / Math.max(n - 1, 1)) * (base.length - 1);
    const a = Math.floor(t), f = t - a, A = hex(base[a]), B = hex(base[Math.min(a + 1, base.length - 1)]);
    return `#${A.map((v, i) => Math.round(v + (B[i] - v) * f).toString(16).padStart(2, "0")).join("")}`;
  });
}

/** Plain words for each class, low to high, for people who do not read satellite indices: the class's own name where the
 *  standard names it (NDVI: Bare soil … Dense canopy), else the meaning of the family's five steps. */
const WORDS: Record<string, { en: string[]; ar: string[] }> = {
  moisture: { en: ["Very dry", "Dry", "Moderate", "Moist", "Wet"], ar: ["جاف جداً", "جاف", "متوسط", "رطب", "مبلل"] },
  water: { en: ["Dry", "Damp", "Moist", "Wet", "Water"], ar: ["جاف", "ندي", "رطب", "مبلل", "ماء"] },
  salinity: { en: ["None", "Slight", "Moderate", "High", "Very high"], ar: ["لا ملوحة", "طفيفة", "متوسطة", "عالية", "عالية جداً"] },
};
export function classWords(ix: FieldIndex, ar: boolean): string[] | null {
  const sc = SCHEMES[ix];
  if (!sc) return null;
  if (sc.classes.some((c) => /[a-z]/i.test(c.en))) return sc.classes.map((c) => (ar ? c.ar : c.en));
  const w = WORDS[sc.family];
  return w && !sc.flip && sc.classes.length === 5 ? (ar ? w.ar : w.en) : null;
}

/** One line a farmer reads at a glance: the class most of the field is in, and how much sits in the two lowest. */
export function classSummary(ix: FieldIndex, shares: number[] | null | undefined, ar: boolean, scope: "field" | "farm" = "field"): string | null {
  const w = classWords(ix, ar);
  if (!w || !shares || shares.length !== w.length) return null;
  const top = shares.indexOf(Math.max(...shares));
  const low = (shares[0] ?? 0) + (shares[1] ?? 0);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const what = scope === "farm" ? (ar ? "المزرعة" : "the farm") : (ar ? "الحقل" : "the field");
  const head = ar ? `معظم ${what}: ${w[top]} (${pct(shares[top])})` : `Most of ${what}: ${w[top]} (${pct(shares[top])})`;
  return top > 1 && low >= 0.05 ? `${head} · ${ar ? `${w[0]}/${w[1]}` : `${w[0]} / ${w[1]}`} ${pct(low)}` : head;
}
