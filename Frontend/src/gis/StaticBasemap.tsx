import { useEffect, useRef, useState, type ReactNode } from "react";
import { BASEMAP_URL } from "./mapStyle";
import "./gis.css";

/**
 * A small, non-WebGL satellite picture of an area: the few basemap tiles that cover `bbox`, positioned with CSS, and
 * an optional image laid over it by its geographic corners. Dozens fit on one page (galleries), unlike live maps,
 * which browsers limit to a handful of WebGL contexts.
 */
const TILE = 256;
const lonX = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const latY = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

export function StaticBasemap({ bbox, overlay, overlayCorners, outline, outlineFill, pad = 0.18, children, className }: {
  bbox: [number, number, number, number]; overlay?: string | null; overlayCorners?: number[][] | null; outline?: GeoJSON.Geometry | null;
  outlineFill?: string; pad?: number; children?: ReactNode; className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const e = el.current;
    if (!e) return;
    const ro = new ResizeObserver(([r]) => setSize([r.contentRect.width, r.contentRect.height]));
    ro.observe(e);
    return () => ro.disconnect();
  }, []);
  const [w, h] = size;
  let view: { z: number; x0: number; y0: number; scale: number } | null = null;
  if (w > 0 && h > 0) {
    const [a, b, c, d] = bbox;
    // the zoom whose pixels best fit the box (with margin), then a CSS scale for the exact fit
    const fit = (z: number) => Math.max((lonX(c, z) - lonX(a, z)) / (w * (1 - 2 * pad)), (latY(b, z) - latY(d, z)) / (h * (1 - 2 * pad)));
    let z = 18;
    while (z > 1 && fit(z) > 1) z--;
    const scale = 1 / Math.max(fit(z), 1e-6);
    const cx = (lonX(a, z) + lonX(c, z)) / 2, cy = (latY(b, z) + latY(d, z)) / 2;
    view = { z, x0: cx - w / 2 / scale, y0: cy - h / 2 / scale, scale };
  }
  const tiles: { x: number; raw: number; y: number; z: number }[] = [];
  if (view) {
    const n = 2 ** view.z;
    const tx0 = Math.floor(view.x0 / TILE), ty0 = Math.floor(view.y0 / TILE);
    const tx1 = Math.floor((view.x0 + w / view.scale) / TILE), ty1 = Math.floor((view.y0 + h / view.scale) / TILE);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) if (ty >= 0 && ty < n) tiles.push({ x: ((tx % n) + n) % n, raw: tx, y: ty, z: view.z });
  }
  let ov: { left: number; top: number; width: number; height: number } | null = null;
  if (view && overlay && overlayCorners?.length === 4) {
    const xs = overlayCorners.map((p) => (lonX(p[0], view!.z) - view!.x0) * view!.scale);
    const ys = overlayCorners.map((p) => (latY(p[1], view!.z) - view!.y0) * view!.scale);
    ov = { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  return (
    <div ref={el} className={`sbm${className ? ` ${className}` : ""}`}>
      {view && tiles.map((t) => (
        <img key={`${t.z}/${t.raw}/${t.y}`} className="sbm-tile" alt="" draggable={false} loading="lazy" decoding="async" referrerPolicy="no-referrer"
          src={BASEMAP_URL.replace("{z}", String(t.z)).replace("{x}", String(t.x)).replace("{y}", String(t.y))}
          style={{ left: (t.raw * TILE - view!.x0) * view!.scale, top: (t.y * TILE - view!.y0) * view!.scale, width: TILE * view!.scale + 0.5, height: TILE * view!.scale + 0.5 }} />
      ))}
      {view && outline && (
        <svg className="sbm-outline" width={w} height={h} aria-hidden>
          <path d={pathOf(outline, (lon, lat) => [(lonX(lon, view!.z) - view!.x0) * view!.scale, (latY(lat, view!.z) - view!.y0) * view!.scale])}
            fill={ov ? "none" : outlineFill ?? "rgba(255,255,255,.12)"} stroke="rgba(255,255,255,.9)" strokeWidth={1.2} fillRule="evenodd" />
        </svg>
      )}
      {ov && <img className="sbm-overlay" src={overlay!} alt="" draggable={false} decoding="async" style={ov} />}
      {children}
    </div>
  );
}

function pathOf(g: GeoJSON.Geometry, p: (lon: number, lat: number) => [number, number]): string {
  const ring = (r: GeoJSON.Position[]) => r.map(([x, y], i) => { const [a, b] = p(x, y); return `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`; }).join("") + "Z";
  if (g.type === "Polygon") return g.coordinates.map(ring).join("");
  if (g.type === "MultiPolygon") return g.coordinates.flatMap((poly) => poly.map(ring)).join("");
  return "";
}
