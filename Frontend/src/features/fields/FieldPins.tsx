import maplibregl from "@/gis/maplibre";
import type { Map as MlMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { FieldIndex } from "./indices";
import { classOf, INDEX_INFO, indexPosition } from "./indices";
import "./fieldpins.css";

export type FieldPin = { id: string; at: [number, number]; ix: FieldIndex; value: number; title: string };
type Kind = "water" | "growth" | "stress";

const KIND: Record<string, Kind> = { water: "water", openwater: "water", vegetation: "growth", chlorophyll: "growth", stress: "stress", salinity: "stress", soil: "stress" };
const ICON: Record<Kind, string> = {
  water: '<path d="M12 3.5c3.2 4 5.5 7.1 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.6 8.8 7.5 12 3.5z"/><path d="M9.3 14.6a2.8 2.8 0 0 0 2.6 2.3"/>',
  growth: '<path d="M12 20v-8"/><path d="M12 12c0-3.6-2.6-5.8-6.5-5.8 0 3.6 2.6 5.8 6.5 5.8z"/><path d="M12 13.5c0-3.6 2.6-5.8 6.5-5.8 0 3.6-2.6 5.8-6.5 5.8z"/>',
  stress: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
};

const fmt = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));

/** The field's reading of the index on the map as a small glass teardrop above its name: the value on top, inside a
 *  liquid of the class colour filled to where the value sits on the index's scale (water rises and ripples, a crop
 *  grows), never over the field's name. The stem and the ground ring show only on a tilted (3D) map. */
export function FieldPins({ map, pins, visible, onSelect }: { map: MlMap | null; pins: FieldPin[]; visible: boolean; onSelect: (id: string) => void }) {
  const markers = useRef(new Map<string, { m: maplibregl.Marker; el: HTMLDivElement; key: string }>());
  const sel = useRef(onSelect);
  sel.current = onSelect;
  useEffect(() => {
    if (!map) return;
    const keep = new Set<string>();
    for (const p of visible ? pins : []) {
      keep.add(p.id);
      const kind = KIND[INDEX_INFO[p.ix]?.group ?? ""] ?? "growth";
      const lv = indexPosition(p.ix, p.value);
      const color = classOf(p.ix, p.value)?.color ?? "#6FD9A0";
      const key = `${kind}|${p.value}|${color}|${p.title}`;
      const cur = markers.current.get(p.id);
      if (cur && cur.key === key) { cur.m.setLngLat(p.at); continue; }
      cur?.m.remove();
      const el = document.createElement("div");
      el.className = `fpin fpin--${kind}`;
      el.style.setProperty("--c", color);
      el.style.setProperty("--lv", String(Math.max(0.08, Math.min(1, lv))));
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      el.title = p.title;
      el.setAttribute("aria-label", p.title);
      el.innerHTML = `<b class="fpin-v num">${fmt(p.value)}</b>`
        + `<span class="fpin-drop"><span class="fpin-in"><i class="fpin-liquid"><i class="fpin-wave"></i></i>`
        + `<svg class="fpin-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICON[kind]}</svg></span></span>`
        + `<i class="fpin-stem"></i><i class="fpin-ring"></i>`;
      const go = (e: Event) => { e.stopPropagation(); sel.current(p.id); };
      el.addEventListener("click", go);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") go(e); });
      // the pin's tip sits just above the field's name (which is drawn at the centroid)
      const m = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -16] }).setLngLat(p.at).addTo(map);
      markers.current.set(p.id, { m, el, key });
    }
    for (const [k, v] of markers.current) if (!keep.has(k)) { v.m.remove(); markers.current.delete(k); }
  }, [map, pins, visible]);
  // tilted map: stem down to a ring on the ground
  useEffect(() => {
    if (!map) return;
    const set = () => {
      const on = map.getPitch() > 25;
      markers.current.forEach((v) => { v.el.classList.toggle("is-3d", on); v.m.setOffset([0, on ? 4 : -16]); });
    };
    set();
    map.on("pitch", set);
    return () => { map.off("pitch", set); };
  }, [map, pins]);
  useEffect(() => () => { markers.current.forEach((v) => v.m.remove()); markers.current.clear(); }, []);
  return null;
}
