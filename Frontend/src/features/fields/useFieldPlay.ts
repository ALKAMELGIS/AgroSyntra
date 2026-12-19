import { useMemo, useState } from "react";
import { imageUrl, releaseImageUrl, type FieldT, type Observation } from "@/lib/api";
import type { Overlay } from "@/gis/GisMap";
import type { PlayFrame } from "./IndexPlayer";
import { INDEX_INFO, observationImage, observationMapReady } from "./indices";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import { useWorkspace } from "./workspace";

export type FieldPlay = { key: string; label: string; frames: PlayFrame[]; overlays: Overlay[]; obs: Observation[]; release: () => void };
const CLEAR = 0.3;

/** A field's clear, analysed dates of the index on the map (one per day, oldest first) and how to hand them to the
 *  player: their stored images are fetched first, so playing never waits for one. */
export function useFieldPlay(field: FieldT | null) {
  const { activeIndex: ix, activeObservation, contrast } = useWorkspace();
  const obs = useFieldIndexObservations(field?.id ?? null);
  const data = obs.pick(ix).data;
  const playable = useMemo(() => {
    const day = new Map<string, Observation>();
    for (const o of data ?? []) {
      if (o.valid_fraction < CLEAR || !observationMapReady(o)) continue;
      const cur = day.get(o.date);
      if (!cur || o.valid_fraction > cur.valid_fraction) day.set(o.date, o);
    }
    return [...day.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [data]);
  const [preparing, setPreparing] = useState(false);
  const build = async (): Promise<{ play: FieldPlay; at: number } | null> => {
    if (!field || playable.length < 2 || preparing) return null;
    setPreparing(true);
    const paths = playable.map((o) => observationImage(o as Parameters<typeof observationImage>[0], contrast));
    try {
      const urls = await Promise.all(paths.map((p) => imageUrl(p).catch(() => null)));
      let prev: number | null = null;
      const frames = playable.map((o) => { const ch = o.mean != null && prev != null ? o.mean - prev : null; if (o.mean != null) prev = o.mean; return { date: o.date, mean: o.mean, change: ch }; });
      const at = Math.max(0, playable.findIndex((o) => o.scene_id === activeObservation?.scene_id));
      return { at, play: { key: `field-${field.id}-${ix}-${contrast}-${playable.length}`, label: INDEX_INFO[ix].label, frames, obs: playable,
        overlays: playable.map((o, i) => (urls[i] && o.corners ? { url: urls[i]!, corners: o.corners } : null)),
        release: () => paths.forEach((p, i) => { if (urls[i]) releaseImageUrl(p); }) } };
    } finally { setPreparing(false); }
  };
  return { count: playable.length, preparing, build };
}
