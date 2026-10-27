import { ramps } from "@/design-system/tokens";
import type { Corners, Observation } from "@/lib/api";

export type MapReadyObservation = Observation & { image_url: string; corners: Corners };

export function observationMapReady(o: Observation | null | undefined): o is MapReadyObservation {
  return Boolean(o?.image_url && o.corners?.length);
}

/** Indices shown in Status (and prefetched in parallel for fast switching). */
export type FieldIndex = "ndvi" | "ndmi" | "ndwi" | "savi" | "ndre";

export const STATUS_INDICES: FieldIndex[] = ["ndvi", "ndmi", "ndwi", "savi", "ndre"];

type RampKey = keyof typeof ramps;

export const INDEX_INFO: Record<
  FieldIndex,
  { label: string; desc: string; range: [string, string]; ramp: RampKey }
> = {
  ndvi: { label: "NDVI", desc: "Vegetation vigor (biomass, chlorophyll)", range: ["0.0", "0.9"], ramp: "ndvi" },
  ndmi: { label: "NDMI", desc: "Canopy moisture (water stress)", range: ["-0.2", "0.6"], ramp: "ndmi" },
  ndwi: { label: "NDWI", desc: "Surface water / waterlogging", range: ["-0.6", "0.2"], ramp: "ndwi" },
  savi: { label: "SAVI", desc: "Soil-adjusted vegetation (sparse cover, bright soil)", range: ["0.0", "0.8"], ramp: "ndvi" },
  ndre: { label: "NDRE", desc: "Red edge — chlorophyll and nitrogen stress", range: ["0.0", "0.6"], ramp: "ndvi" },
};

export function indexRampCss(ix: FieldIndex): string {
  const key = INDEX_INFO[ix].ramp;
  return `linear-gradient(90deg, ${ramps[key].join(", ")})`;
}
