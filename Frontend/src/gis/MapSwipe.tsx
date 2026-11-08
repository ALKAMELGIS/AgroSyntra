import maplibregl from "@/gis/maplibre";
import { type Map as MlMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { Corners } from "@/lib/api";
import { satelliteStyle } from "./mapStyle";

type Side = { url: string; corners: Corners; label: string } | null;

/** Two synchronized maps; the right map is revealed by dragging the divider. */
export function MapSwipe({ left, right, bbox, outline }: { left: Side; right: Side; bbox: [number, number, number, number]; outline: GeoJSON.MultiPolygon }) {
  const wrap = useRef<HTMLDivElement>(null);
  const aEl = useRef<HTMLDivElement>(null);
  const bEl = useRef<HTMLDivElement>(null);
  const maps = useRef<[MlMap, MlMap] | null>(null);
  const [pos, setPos] = useState(0.5);
  const [loaded, setLoaded] = useState(0);

  useEffect(() => {
    const opts = { style: satelliteStyle(), bounds: [[bbox[0], bbox[1]], [bbox[2], bbox[3]]] as [[number, number], [number, number]], fitBoundsOptions: { padding: 40 }, attributionControl: false as const, dragRotate: false };
    const a = new maplibregl.Map({ container: aEl.current!, ...opts });
    const b = new maplibregl.Map({ container: bEl.current!, ...opts, interactive: false });
    a.on("error", () => undefined); b.on("error", () => undefined); // offline basemap tiles: keep the swipe usable
    maps.current = [a, b];
    const sync = () => b.jumpTo({ center: a.getCenter(), zoom: a.getZoom(), bearing: a.getBearing(), pitch: a.getPitch() });
    a.on("move", sync);
    for (const m of [a, b]) {
      m.on("load", () => {
        m.addSource("outline", { type: "geojson", data: { type: "Feature", geometry: outline, properties: {} } });
        m.addLayer({ id: "outline", type: "line", source: "outline", paint: { "line-color": "#fff", "line-width": 1.5 } });
        setLoaded((n) => n + 1);
      });
    }
    return () => { a.remove(); b.remove(); maps.current = null; };
  }, [bbox, outline]);

  useEffect(() => {
    if (!maps.current || loaded < 2) return;
    ([[0, left], [1, right]] as const).forEach(([i, side]) => {
      const m = maps.current![i];
      if (m.getLayer("img")) m.removeLayer("img");
      if (m.getSource("img")) m.removeSource("img");
      if (side) {
        m.addSource("img", { type: "image", url: side.url, coordinates: side.corners });
        m.addLayer({ id: "img", type: "raster", source: "img", paint: { "raster-resampling": "nearest" } }, "outline");
      }
    });
  }, [left, right, loaded]);

  const drag = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => setPos(Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  };

  return (
    <div ref={wrap} className="swipe">
      <div ref={aEl} className="swipe-map" />
      <div ref={bEl} className="swipe-map" style={{ clipPath: `inset(0 0 0 ${pos * 100}%)`, pointerEvents: "none" }} />
      <div className="swipe-label" style={{ left: 12 }}>{left?.label ?? "—"}</div>
      <div className="swipe-label" style={{ right: 12 }}>{right?.label ?? "—"}</div>
      <div className="swipe-divider" style={{ left: `${pos * 100}%` }} onPointerDown={drag} role="slider" aria-valuenow={Math.round(pos * 100)} aria-label="Swipe position" tabIndex={0}
        onKeyDown={(e) => { if (e.key === "ArrowLeft") setPos((p) => Math.max(0.02, p - 0.05)); if (e.key === "ArrowRight") setPos((p) => Math.min(0.98, p + 0.05)); }}>
        <span />
      </div>
    </div>
  );
}
