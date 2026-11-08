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


/** One colour scale per index (ColorBrewer / viridis), identical to the server's rendering. */
const IX: Record<string, string[]> = {
  ndvi: ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"],
  savi: ["#8C510A", "#C9A35A", "#EAD9A0", "#C8DD8A", "#86C06B", "#3E9B4F", "#0F6B36"],
  msavi: ["#FFFFE5", "#F7FCB9", "#D9F0A3", "#ADDD8E", "#78C679", "#41AB5D", "#238443", "#005A32"],
  evi: ["#440154", "#482878", "#3E4A89", "#31688E", "#26828E", "#1F9E89", "#35B779", "#6DCD59", "#B4DE2C", "#FDE725"],
  vari: ["#9E0142", "#D53E4F", "#F46D43", "#FDAE61", "#FEE08B", "#E6F598", "#ABDDA4", "#66C2A5", "#3288BD", "#5E4FA2"],
  gndvi: ["#FFFFD9", "#EDF8B1", "#C7E9B4", "#7FCDBB", "#41B6C4", "#1D91C0", "#225EA8", "#0C2C84"],
  ndre: ["#8E0152", "#C51B7D", "#DE77AE", "#F1B6DA", "#E6F5D0", "#B8E186", "#7FBC41", "#4D9221", "#276419"],
  reci: ["#0D0887", "#5B02A3", "#9A179B", "#CB4678", "#EB7852", "#FBB32F", "#F0F921"],
  cigreen: ["#F7FCF5", "#E5F5E0", "#C7E9C0", "#A1D99B", "#74C476", "#41AB5D", "#238B45", "#005A32"],
  cire: ["#F7FCFD", "#E0ECF4", "#BFD3E6", "#9EBCDA", "#8C96C6", "#8C6BB1", "#88419D", "#6E016B"],
  psri: ["#01665E", "#35978F", "#80CDC1", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A"],
  ndmi: ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
  lswi: ["#7F3B08", "#B35806", "#E08214", "#FDB863", "#D8DAEB", "#B2ABD2", "#8073AC", "#542788", "#2D004B"],
  ndii: ["#67001F", "#B2182B", "#D6604D", "#F4A582", "#FDDBC7", "#D1E5F0", "#92C5DE", "#4393C3", "#2166AC", "#053061"],
  msi: ["#FFF7EC", "#FEE8C8", "#FDD49E", "#FDBB84", "#FC8D59", "#EF6548", "#D7301F", "#990000"],
  ndwi: ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
  mndwi: ["#F7FCF0", "#E0F3DB", "#CCEBC5", "#A8DDB5", "#7BCCC4", "#4EB3D3", "#2B8CBE", "#0868AC", "#084081"],
  bsi: ["#1A9850", "#A6D96A", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A", "#543005"],
  nbr: ["#7F2704", "#D94801", "#FD8D3C", "#FDD0A2", "#C7E9C0", "#74C476", "#238B45", "#00441B"],
  ndti: ["#8C510A", "#D8B365", "#F6E8C3", "#C7EAE5", "#5AB4AC", "#01665E"],
  si: ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],
  cmr: ["#FDE0DD", "#FCC5C0", "#FA9FB5", "#F768A1", "#DD3497", "#AE017E", "#7A0177"],
};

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

export const ALL_INDICES = Object.keys(INDEX_INFO) as FieldIndex[];
const GROUP_LABEL: Record<IndexGroup, string> = { vegetation: "Vegetation", chlorophyll: "Chlorophyll & nitrogen", water: "Water & moisture", soil: "Soil & burn" };
export const INDEX_GROUPS: { id: IndexGroup; label: string; indices: FieldIndex[] }[] = (Object.keys(GROUP_LABEL) as IndexGroup[])
  .map((id) => ({ id, label: GROUP_LABEL[id], indices: ALL_INDICES.filter((k) => INDEX_INFO[k].group === id) }));
/** Indices included in every plan with satellite access. */
export const BASIC_INDICES = ALL_INDICES.filter((k) => INDEX_INFO[k].basic);
/** The plan feature that unlocks an index (same rule as the API's indices.feature_for). */
export const featureOf = (k: FieldIndex): string => (k === "ndvi" || k === "ndmi" || k === "ndwi" ? k : "advanced_indices");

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
