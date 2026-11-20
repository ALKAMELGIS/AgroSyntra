import maplibregl, { ATTRIBUTION, foldAttribution } from "@/gis/maplibre";
import { type Map as MlMap } from "maplibre-gl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Corners } from "@/lib/api";
import { liveMaxZoom } from "@/lib/live";
import { satelliteStyle } from "./mapStyle";

/** What one side shows: a live tile layer (any index, any date) or a single image (a computed map), plus the label at
 *  its top corner and its legend at its bottom corner. */
export type SwipeSide = {
  tiles?: { tiles: string[]; tileSize: number; bounds: [number, number, number, number] };
  image?: { url: string; corners: Corners };
  label?: ReactNode;
  legend?: ReactNode;
} | null;
export type SwipeMode = "swipe" | "side" | "single";

/** Two synchronized maps of the same field: revealed by a divider ("swipe"), next to each other ("side"), or only the
 *  first one ("single"). Panning either map moves the other. */
export function MapSwipe({ left, right, bbox, outline, mode = "swipe" }: {
  left: SwipeSide; right: SwipeSide; bbox: [number, number, number, number]; outline: GeoJSON.MultiPolygon; mode?: SwipeMode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const aEl = useRef<HTMLDivElement>(null);
  const bEl = useRef<HTMLDivElement>(null);
  const maps = useRef<[MlMap, MlMap] | null>(null);
  const [pos, setPos] = useState(0.5);
  const [loaded, setLoaded] = useState(0);

  useEffect(() => {
    const opts = { style: satelliteStyle(), bounds: [[bbox[0], bbox[1]], [bbox[2], bbox[3]]] as [[number, number], [number, number]], fitBoundsOptions: { padding: 40 }, attributionControl: ATTRIBUTION, dragRotate: false, pitchWithRotate: false };
    const a = new maplibregl.Map({ container: aEl.current!, ...opts });
    const b = new maplibregl.Map({ container: bEl.current!, ...opts });
    foldAttribution(a); foldAttribution(b);
    a.on("error", () => undefined); b.on("error", () => undefined); // offline basemap tiles: keep the comparison usable
    maps.current = [a, b];
    let busy = false;
    const sync = (from: MlMap, to: MlMap) => () => {
      if (busy) return;
      busy = true;
      to.jumpTo({ center: from.getCenter(), zoom: from.getZoom(), bearing: from.getBearing(), pitch: from.getPitch() });
      busy = false;
    };
    a.on("move", sync(a, b));
    b.on("move", sync(b, a));
    for (const m of [a, b]) {
      m.on("load", () => {
        m.addSource("outline", { type: "geojson", data: { type: "Feature", geometry: outline, properties: {} } });
        m.addLayer({ id: "outline", type: "line", source: "outline", paint: { "line-color": "#fff", "line-width": 1.5 } });
        setLoaded((n) => n + 1);
      });
    }
    return () => { a.remove(); b.remove(); maps.current = null; setLoaded(0); };
  }, [bbox, outline]);

  // the panes change size with the layout: let both maps measure again once it has settled
  useEffect(() => {
    const ms = maps.current;
    if (!ms) return;
    const fit = () => ms.forEach((m) => m.resize());
    const r = requestAnimationFrame(fit);
    const t = window.setTimeout(fit, 300);
    // and whenever the box itself changes size (a window that grows, a rotated phone)
    const ro = wrap.current ? new ResizeObserver(() => fit()) : null;
    if (wrap.current) ro?.observe(wrap.current);
    return () => { cancelAnimationFrame(r); window.clearTimeout(t); ro?.disconnect(); };
  }, [mode, loaded]);

  const keyOf = (s: SwipeSide) => (s?.tiles ? s.tiles.tiles[0] : s?.image?.url ?? "");
  const ka = keyOf(left), kb = keyOf(right);
  useEffect(() => {
    if (!maps.current || loaded < 2) return;
    ([[0, left], [1, right]] as const).forEach(([i, side]) => {
      const m = maps.current![i];
      if (m.getLayer("img")) m.removeLayer("img");
      if (m.getSource("img")) m.removeSource("img");
      if (side?.tiles) {
        const t = side.tiles;
        m.addSource("img", { type: "raster", tiles: t.tiles, tileSize: t.tileSize, bounds: t.bounds, maxzoom: liveMaxZoom(t.tileSize) });
      } else if (side?.image) {
        m.addSource("img", { type: "image", url: side.image.url, coordinates: side.image.corners });
      } else return;
      m.addLayer({ id: "img", type: "raster", source: "img", paint: { "raster-resampling": "nearest", "raster-fade-duration": 0 } }, "outline");
    });
  }, [ka, kb, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => setPos(Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  };

  const bStyle: React.CSSProperties = mode === "swipe" ? { clipPath: `inset(0 0 0 ${pos * 100}%)`, pointerEvents: "none" }
    : mode === "single" ? { visibility: "hidden" } : {};
  return (
    <div ref={wrap} className={`swipe swipe--${mode}`} dir="ltr">
      <div className="swipe-pane swipe-pane--a">
        <div ref={aEl} className="swipe-map" />
        {left?.label && <div className="swipe-label swipe-label--a">{left.label}</div>}
        {left?.legend && <div className="swipe-legend swipe-legend--a">{left.legend}</div>}
      </div>
      <div className="swipe-pane swipe-pane--b" style={bStyle}>
        <div ref={bEl} className="swipe-map" />
        {right?.label && <div className="swipe-label swipe-label--b">{right.label}</div>}
        {right?.legend && <div className="swipe-legend swipe-legend--b">{right.legend}</div>}
      </div>
      {mode === "swipe" && (
        <div className="swipe-divider" style={{ left: `${pos * 100}%` }} onPointerDown={drag} role="slider" aria-valuenow={Math.round(pos * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Swipe position" tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowLeft") setPos((p) => Math.max(0.02, p - 0.05)); if (e.key === "ArrowRight") setPos((p) => Math.min(0.98, p + 0.05)); }}>
          <span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6-6 6 6 6M15 6l6 6-6 6" /></svg></span>
        </div>
      )}
    </div>
  );
}
