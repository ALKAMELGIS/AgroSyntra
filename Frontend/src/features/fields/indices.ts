import type { Corners, Observation } from "@/lib/api";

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

const R = {
  ndvi: ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"],
  ndmi: ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
  ndwi: ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
  stress: ["#01665E", "#35978F", "#80CDC1", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A"],
  soil: ["#1A9850", "#A6D96A", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A", "#543005"],
  residue: ["#8C510A", "#D8B365", "#F6E8C3", "#C7EAE5", "#5AB4AC", "#01665E"],
  salinity: ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],
};

type Info = { label: string; desc: string; formula: string; range: [string, string]; colors: string[]; group: IndexGroup; basic?: boolean };
export const INDEX_INFO: Record<FieldIndex, Info> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigour", formula: "(B8 − B4) / (B8 + B4)", range: ["0.0", "0.9"], colors: R.ndvi, group: "vegetation", basic: true },
  savi: { label: "SAVI", desc: "Soil-adjusted vegetation", formula: "1.5 · (B8 − B4) / (B8 + B4 + 0.5)", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  msavi: { label: "MSAVI", desc: "Young crops, bare soil between rows", formula: "(2·B8 + 1 − √((2·B8 + 1)² − 8·(B8 − B4))) / 2", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  evi: { label: "EVI", desc: "Dense canopies", formula: "2.5 · (B8 − B4) / (B8 + 6·B4 − 7.5·B2 + 1)", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  vari: { label: "VARI", desc: "Visible-light vegetation", formula: "(B3 − B4) / (B3 + B4 − B2)", range: ["-0.2", "0.5"], colors: R.ndvi, group: "vegetation" },
  gndvi: { label: "GNDVI", desc: "Chlorophyll", formula: "(B8 − B3) / (B8 + B3)", range: ["0.0", "0.9"], colors: R.ndvi, group: "chlorophyll" },
  ndre: { label: "NDRE", desc: "Nitrogen status", formula: "(B8 − B5) / (B8 + B5)", range: ["0.0", "0.6"], colors: R.ndvi, group: "chlorophyll" },
  reci: { label: "RECI", desc: "Red-edge chlorophyll", formula: "B8 / B5 − 1", range: ["0", "6"], colors: R.ndvi, group: "chlorophyll" },
  cigreen: { label: "CIgreen", desc: "Green chlorophyll", formula: "B8 / B3 − 1", range: ["0", "8"], colors: R.ndvi, group: "chlorophyll" },
  cire: { label: "CIRE", desc: "Red-edge chlorophyll (B6)", formula: "B8 / B6 − 1", range: ["0", "3"], colors: R.ndvi, group: "chlorophyll" },
  psri: { label: "PSRI", desc: "Senescence and ripening", formula: "(B4 − B2) / B6", range: ["-0.1", "0.3"], colors: R.stress, group: "chlorophyll" },
  ndmi: { label: "NDMI", desc: "Canopy moisture", formula: "(B8 − B11) / (B8 + B11)", range: ["-0.2", "0.6"], colors: R.ndmi, group: "water", basic: true },
  lswi: { label: "LSWI", desc: "Land surface water", formula: "(B8 − B11) / (B8 + B11)", range: ["-0.2", "0.6"], colors: R.ndmi, group: "water" },
  ndii: { label: "NDII", desc: "Leaf water (narrow NIR)", formula: "(B8A − B11) / (B8A + B11)", range: ["-0.2", "0.6"], colors: R.ndmi, group: "water" },
  msi: { label: "MSI", desc: "Moisture stress", formula: "B11 / B8", range: ["0.2", "2.0"], colors: R.stress, group: "water" },
  ndwi: { label: "NDWI", desc: "Surface water", formula: "(B3 − B8) / (B3 + B8)", range: ["-0.6", "0.2"], colors: R.ndwi, group: "water", basic: true },
  mndwi: { label: "MNDWI", desc: "Open water, waterlogging", formula: "(B3 − B11) / (B3 + B11)", range: ["-0.6", "0.4"], colors: R.ndwi, group: "water" },
  bsi: { label: "BSI", desc: "Bare soil", formula: "((B11 + B4) − (B8 + B2)) / ((B11 + B4) + (B8 + B2))", range: ["-0.4", "0.4"], colors: R.soil, group: "soil" },
  nbr: { label: "NBR", desc: "Burn and stubble", formula: "(B8 − B12) / (B8 + B12)", range: ["-0.2", "0.8"], colors: R.ndvi, group: "soil" },
  ndti: { label: "NDTI", desc: "Crop residue", formula: "(B11 − B12) / (B11 + B12)", range: ["0.0", "0.3"], colors: R.residue, group: "soil" },
  si: { label: "Salinity", desc: "Salt crusts", formula: "√(B2 · B4)", range: ["0.0", "0.3"], colors: R.salinity, group: "soil" },
  cmr: { label: "Clay", desc: "Clay minerals", formula: "B11 / B12", range: ["1.0", "2.0"], colors: R.soil, group: "soil" },
};

export const ALL_INDICES = Object.keys(INDEX_INFO) as FieldIndex[];
const GROUP_LABEL: Record<IndexGroup, string> = { vegetation: "Vegetation", chlorophyll: "Chlorophyll & nitrogen", water: "Water & moisture", soil: "Soil & burn" };
export const INDEX_GROUPS: { id: IndexGroup; label: string; indices: FieldIndex[] }[] = (Object.keys(GROUP_LABEL) as IndexGroup[])
  .map((id) => ({ id, label: GROUP_LABEL[id], indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === id) }));
/** Indices included in every plan with satellite access. */
export const BASIC_INDICES = ALL_INDICES.filter((k) => INDEX_INFO[k].basic);
/** Kept for older callers: the indices prefetched together. */
export const STATUS_INDICES = ALL_INDICES;

export function indexRampCss(ix: FieldIndex): string {
  return `linear-gradient(90deg, ${INDEX_INFO[ix].colors.join(", ")})`;
}

export function indexColor(ix: FieldIndex, v: number | null | undefined): string {
  if (v == null) return "#C3CAD4";
  const info = INDEX_INFO[ix];
  const lo = Number(info.range[0]), hi = Number(info.range[1]);
  const t = Math.max(0, Math.min(0.999, (v - lo) / (hi - lo || 1)));
  return info.colors[Math.floor(t * info.colors.length)];
}
