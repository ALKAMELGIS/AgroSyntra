import { useMemo } from "react";
import { liveTiles } from "@/lib/live";
import type { FieldT } from "@/lib/api";
import type { FieldIndex } from "../indices";

/** The live index layer of one date, clipped to the field (AOI): read by our own server straight from the Sentinel-2
 *  images, the same way as the natural-colour previews (works with or without a Sentinel Hub instance). */
export function useLiveLayer(field: FieldT, sceneId: string, sceneDate: string, index: FieldIndex, on: boolean) {
  return useMemo(() => {
    if (!on || !sceneId) return null;
    const t = liveTiles({ provider: "tiles", wms_url: null }, field, sceneId, sceneDate, index);
    return { url: t.tiles[0], tileSize: t.tileSize, bounds: t.bounds };
  }, [on, field, sceneId, sceneDate, index]);
}
