import { useEffect, useState } from "react";
import { liveTiles, resolveLive, useLiveConfig } from "@/lib/live";
import type { FieldT } from "@/lib/api";
import type { FieldIndex } from "../indices";

/** The live index layer of one date, clipped to the field (AOI) — the same tiles the main map streams. */
export function useLiveLayer(field: FieldT, sceneId: string, sceneDate: string, index: FieldIndex, on: boolean) {
  const cfg = useLiveConfig();
  const [layer, setLayer] = useState<{ url: string; tileSize: number; bounds: [number, number, number, number] } | null>(null);
  useEffect(() => {
    if (!on || !cfg) { setLayer(null); return; }
    let live = true;
    const t = liveTiles(cfg, field, sceneId, sceneDate, index);
    void resolveLive(t).then((tiles) => { if (live) setLayer({ url: tiles[0], tileSize: t.tileSize, bounds: t.bounds }); });
    return () => { live = false; };
  }, [on, cfg, field, sceneId, sceneDate, index]);
  return layer;
}
