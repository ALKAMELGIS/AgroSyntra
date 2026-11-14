import type { Map as MlMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

/** What can be read under the pointer on one field: the date (scene) and the index shown there. */
export type ProbeTarget = { sceneId: string; index: string; label: string } | null;
export type Grid = { w: number; h: number; scale: number; nodata: number; to_px: number[]; values: Int16Array };

const grids = new Map<string, Promise<Grid | null>>();

/** The field's index grid (fetched once per field / date / index, then every pointer move is answered locally). */
export function grid(fieldId: string, sceneId: string, index: string): Promise<Grid | null> {
  const key = `${fieldId}:${sceneId}:${index}`;
  let p = grids.get(key);
  if (!p) {
    p = api<{ w: number; h: number; scale: number; nodata: number; to_px: number[]; values: string }>(
      `/fields/${fieldId}/values/${encodeURIComponent(sceneId)}/${index}`)
      .then((d) => {
        const bin = atob(d.values);
        const buf = new ArrayBuffer(bin.length);
        const u8 = new Uint8Array(buf);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return { ...d, values: new Int16Array(buf) };
      })
      .catch(() => { grids.delete(key); return null; });
    grids.set(key, p);
    if (grids.size > 40) grids.delete(grids.keys().next().value!);
  }
  return p;
}

function read(g: Grid, lon: number, lat: number): number | null {
  const [a, b, c, d, e, f] = g.to_px;
  const col = Math.floor(a * lon + b * lat + c), row = Math.floor(d * lon + e * lat + f);
  if (col < 0 || row < 0 || col >= g.w || row >= g.h) return null;
  const v = g.values[row * g.w + col];
  return v === g.nodata ? null : v * g.scale;
}

/**
 * Index value under the pointer (or where a finger taps): the map's analysis read as numbers, not only as colours.
 * Works on the selected field's date and, with the farm filling on, on every field's latest image.
 */
export function ValueProbe({ map, resolve, disabled }: { map: MlMap | null; resolve: (fieldId: string) => ProbeTarget; disabled?: boolean }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;
  useEffect(() => {
    if (!map || disabled) { setTip(null); return; }
    let frame = 0, seq = 0, last: MapMouseEvent | null = null;
    const run = async (e: MapMouseEvent) => {
      const my = ++seq;
      const f = map.getLayer("fields-fill") ? map.queryRenderedFeatures(e.point, { layers: ["fields-fill"] })[0] : undefined;
      const fid = f?.properties?.id as string | undefined;
      const t = fid ? resolveRef.current(fid) : null;
      if (!fid || !t) { setTip(null); return; }
      const g = await grid(fid, t.sceneId, t.index);
      if (my !== seq) return;
      const v = g ? read(g, e.lngLat.lng, e.lngLat.lat) : null;
      setTip(v == null ? null : { x: e.point.x, y: e.point.y, text: `${t.label} ${v.toFixed(2)}` });
    };
    const move = (e: MapMouseEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (last) void run(last); });
    };
    const leave = () => { seq++; setTip(null); };
    map.on("mousemove", move);
    map.on("click", move); // touch: a tap shows the value there
    map.on("mouseout", leave);
    map.on("movestart", leave);
    return () => { cancelAnimationFrame(frame); map.off("mousemove", move); map.off("click", move); map.off("mouseout", leave); map.off("movestart", leave); };
  }, [map, disabled]);
  if (!tip) return null;
  return <div className="vprobe num" style={{ transform: `translate(${tip.x + 14}px, ${tip.y - 34}px)` }} role="status" aria-live="polite">{tip.text}</div>;
}
