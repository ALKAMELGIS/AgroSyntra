import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_BASE, imageUrl, releaseImageUrl } from "@/lib/api";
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

export function StaticBasemap({ bbox, overlay, overlayCorners, overlayTiles, onOverlayState, outline, outlineFill, pad = 0.18, children, className }: {
  bbox: [number, number, number, number]; overlay?: string | null; overlayCorners?: number[][] | null;
  /** a live XYZ / WMS tile layer drawn over the basemap (e.g. an index clipped to the field), loaded with auth when it is ours */
  overlayTiles?: { url: string; tileSize: number; bounds: [number, number, number, number]; minzoom?: number; maxzoom?: number } | null;
  onOverlayState?: (s: "loading" | "ready" | "error") => void;
  outline?: GeoJSON.Geometry | null; outlineFill?: string; pad?: number; children?: ReactNode; className?: string;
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
  // live overlay tiles on the standard XYZ grid at their own zoom (within the server's range; one lower for 512-px
  // images), only those touching the layer's bounds
  const lt: { key: string; src: string; left: number; top: number; size: number }[] = [];
  if (view && overlayTiles) {
    const oz = Math.max(overlayTiles.minzoom ?? 10, Math.min(overlayTiles.maxzoom ?? 17, view.z - (overlayTiles.tileSize >= 512 ? 1 : 0)));
    const k = 2 ** (oz - view.z), n = 2 ** oz;
    const [ba, bb, bc, bd] = overlayTiles.bounds;
    const x0 = Math.max(view.x0 * k, lonX(ba, oz)), y0 = Math.max(view.y0 * k, latY(bd, oz));
    const x1 = Math.min((view.x0 + w / view.scale) * k, lonX(bc, oz)), y1 = Math.min((view.y0 + h / view.scale) * k, latY(bb, oz));
    const R = 20037508.342789244, span = (2 * R) / n;
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor(y1 / TILE); ty++) for (let tx = Math.floor(x0 / TILE); tx <= Math.floor(x1 / TILE); tx++) {
      if (ty < 0 || ty >= n) continue;
      const x = ((tx % n) + n) % n;
      const src = overlayTiles.url.replace("{z}", String(oz)).replace("{x}", String(x)).replace("{y}", String(ty))
        .replace("{bbox-epsg-3857}", [x * span - R, R - (ty + 1) * span, (x + 1) * span - R, R - ty * span].map((v) => v.toFixed(2)).join(","));
      lt.push({ key: `${oz}/${tx}/${ty}`, src, left: ((tx * TILE) / k - view.x0) * view.scale, top: ((ty * TILE) / k - view.y0) * view.scale, size: (TILE / k) * view.scale });
    }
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
            fill={ov || lt.length ? "none" : outlineFill ?? "rgba(255,255,255,.12)"} stroke="rgba(255,255,255,.9)" strokeWidth={1.2} fillRule="evenodd" />
        </svg>
      )}
      {lt.length > 0 && <LiveTiles tiles={lt} onState={onOverlayState} />}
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

/** Overlay tiles: our API's need the session (fetched as blobs, cached and shared), others load as plain images. */
const ownTile = (u: string) => (API_BASE ? u.startsWith(API_BASE) : u.startsWith("/api/v1"));
function LiveTiles({ tiles, onState }: { tiles: { key: string; src: string; left: number; top: number; size: number }[]; onState?: (s: "loading" | "ready" | "error") => void }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const sig = tiles.map((t) => t.src).join("|");
  useEffect(() => {
    let live = true;
    const own = tiles.filter((t) => ownTile(t.src));
    onState?.("loading");
    let ok = 0, bad = 0;
    const done = () => { if (live && ok + bad === own.length) onState?.(ok ? "ready" : "error"); };
    if (!own.length) onState?.("ready");
    for (const t of own) {
      const path = t.src.slice(API_BASE.length).replace(/^\/api\/v1/, "");
      imageUrl(path).then((u) => { ok++; if (live) setUrls((m) => ({ ...m, [t.src]: u })); done(); }).catch(() => { bad++; done(); });
    }
    return () => { live = false; for (const t of own) releaseImageUrl(t.src.slice(API_BASE.length).replace(/^\/api\/v1/, "")); };
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {tiles.map((t) => {
        const src = ownTile(t.src) ? urls[t.src] : t.src;
        return src ? <img key={t.key} className="sbm-live" src={src} alt="" draggable={false} decoding="async"
          style={{ left: t.left, top: t.top, width: t.size + 0.5, height: t.size + 0.5 }} /> : null;
      })}
    </>
  );
}
