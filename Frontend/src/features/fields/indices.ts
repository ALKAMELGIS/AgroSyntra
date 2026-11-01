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
  | "ndvi" | "evi" | "savi" | "msavi" | "gndvi" | "ndre" | "reci"
  | "ndmi" | "ndwi" | "ndii" | "msi"
  | "bsi" | "ndti" | "si" | "cmr" | "nbr";

export type IndexGroup = "vegetation" | "water" | "soil";

const R = {
  ndvi: ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"],
  ndmi: ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
  ndwi: ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
  stress: ["#01665E", "#35978F", "#80CDC1", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A"],
  soil: ["#1A9850", "#A6D96A", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A", "#543005"],
  residue: ["#8C510A", "#D8B365", "#F6E8C3", "#C7EAE5", "#5AB4AC", "#01665E"],
  salinity: ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],
};

export const INDEX_INFO: Record<FieldIndex, { label: string; desc: string; range: [string, string]; colors: string[]; group: IndexGroup; basic?: boolean }> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigour — biomass and greenness", range: ["0.0", "0.9"], colors: R.ndvi, group: "vegetation", basic: true },
  evi: { label: "EVI", desc: "Enhanced vegetation — dense canopies, less saturation", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  savi: { label: "SAVI", desc: "Soil-adjusted vegetation — sparse cover, bright soil", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  msavi: { label: "MSAVI", desc: "Modified SAVI — early season, young crops", range: ["0.0", "0.8"], colors: R.ndvi, group: "vegetation" },
  gndvi: { label: "GNDVI", desc: "Green NDVI — chlorophyll content", range: ["0.0", "0.9"], colors: R.ndvi, group: "vegetation" },
  ndre: { label: "NDRE", desc: "Red edge — chlorophyll and nitrogen status", range: ["0.0", "0.6"], colors: R.ndvi, group: "vegetation" },
  reci: { label: "CIre", desc: "Red-edge chlorophyll index — nitrogen in dense crops", range: ["0", "6"], colors: R.ndvi, group: "vegetation" },
  ndmi: { label: "NDMI", desc: "Canopy moisture — water stress", range: ["-0.2", "0.6"], colors: R.ndmi, group: "water", basic: true },
  ndwi: { label: "NDWI", desc: "Surface water and waterlogging", range: ["-0.6", "0.2"], colors: R.ndwi, group: "water", basic: true },
  ndii: { label: "NDII", desc: "Leaf water content (narrow NIR)", range: ["-0.2", "0.6"], colors: R.ndmi, group: "water" },
  msi: { label: "MSI", desc: "Moisture stress — higher means drier canopy", range: ["0.2", "2.0"], colors: R.stress, group: "water" },
  bsi: { label: "BSI", desc: "Bare soil index — exposed soil vs. cover", range: ["-0.4", "0.4"], colors: R.soil, group: "soil" },
  ndti: { label: "NDTI", desc: "Tillage / crop-residue cover on the soil", range: ["0.0", "0.3"], colors: R.residue, group: "soil" },
  si: { label: "Salinity", desc: "Salinity index √(blue·red) — salt crusts on bare soil", range: ["0.0", "0.3"], colors: R.salinity, group: "soil" },
  cmr: { label: "Clay", desc: "Clay minerals ratio (SWIR1/SWIR2) — soil texture contrast", range: ["1.0", "2.0"], colors: R.soil, group: "soil" },
  nbr: { label: "NBR", desc: "Burn ratio — stubble burning, fire damage", range: ["-0.2", "0.8"], colors: R.ndvi, group: "soil" },
};

export const ALL_INDICES = Object.keys(INDEX_INFO) as FieldIndex[];
export const INDEX_GROUPS: { id: IndexGroup; label: string; indices: FieldIndex[] }[] = [
  { id: "vegetation", label: "Vegetation", indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === "vegetation") },
  { id: "water", label: "Water & moisture", indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === "water") },
  { id: "soil", label: "Soil", indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === "soil") },
];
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
