import maplibregl from "@/gis/maplibre";
import { type Map as MlMap } from "maplibre-gl";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SourceSpec } from "@/features/fields/workspace";
import { imageUrl, releaseImageUrl } from "@/lib/api";
import { num } from "@/lib/format";
import { followBasemap, satelliteStyle } from "./mapStyle";

type Cursor = { lng: number; lat: number; from: "main" | "src" } | null;
type ZoneTip = { title: string; rows: [string, string][] } | null;

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Position (0–1) of an RGB colour along a multi-stop ramp — reads a rendered raster back into a relative value. */
function rampPosition(rgb: number[], ramp: number[][]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < ramp.length - 1; i++) {
    const a = ramp[i], b = ramp[i + 1];
    const ab = b.map((v, k) => v - a[k]);
    const len = ab.reduce((s, v) => s + v * v, 0) || 1;
    const t = Math.max(0, Math.min(1, rgb.reduce((s, v, k) => s + (v - a[k]) * ab[k], 0) / len));
    const d = rgb.reduce((s, v, k) => s + (v - (a[k] + ab[k] * t)) ** 2, 0);
    if (d < bestD) { bestD = d; best = (i + t) / (ramp.length - 1); }
  }
  return best;
}

/** Image pixel under a lon/lat, from the image's 4 corners (tl, tr, br, bl) treated as a parallelogram. */
function pixelAt(lng: number, lat: number, c: number[][], w: number, h: number): [number, number] | null {
  const [tl, tr, , bl] = c;
  const ax = tr[0] - tl[0], ay = tr[1] - tl[1], bx = bl[0] - tl[0], by = bl[1] - tl[1];
  const dx = lng - tl[0], dy = lat - tl[1];
  const det = ax * by - ay * bx;
  if (!det) return null;
  const u = (dx * by - dy * bx) / det, v = (ax * dy - ay * dx) / det;
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
  return [Math.floor(u * w), Math.floor(v * h)];
}

/**
 * OneSoil-style split view: the source data (productivity / NDVI / soil zones) on a second map beside the main one.
 * Both cameras move together; pointing at either map shows a marker on the other, the zone tooltip (name, area,
 * rate) on the prescription side and the value under the pointer on the source side.
 */
export function SourcePane({ main, spec, onClose }: { main: MlMap; spec: NonNullable<SourceSpec>; onClose?: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const sm = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [, setTick] = useState(0);
  const pixels = useRef<{ data: Uint8ClampedArray; w: number; h: number } | null>(null);
  const ramp = useMemo(() => spec.ramp?.map(hex) ?? null, [spec.ramp]);

  // second map + camera / pointer sync
  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: satelliteStyle(), center: main.getCenter(), zoom: main.getZoom(), attributionControl: false, dragRotate: false, pitchWithRotate: false }); // the main map next to it carries the imagery credit
    m.on("error", () => undefined); // offline basemap tiles: the pane stays usable
    sm.current = m;
    const unfollow = followBasemap(m);
    let lock = false;
    const fromMain = () => { if (lock) return; lock = true; m.jumpTo({ center: main.getCenter(), zoom: main.getZoom() }); lock = false; setTick((t) => t + 1); };
    const fromSrc = () => { if (lock) return; lock = true; main.jumpTo({ center: m.getCenter(), zoom: m.getZoom() }); lock = false; setTick((t) => t + 1); };
    const mainMove = (e: maplibregl.MapMouseEvent) => setCursor({ lng: e.lngLat.lng, lat: e.lngLat.lat, from: "main" });
    const srcMove = (e: maplibregl.MapMouseEvent) => setCursor({ lng: e.lngLat.lng, lat: e.lngLat.lat, from: "src" });
    const clear = () => setCursor(null);
    main.on("move", fromMain); m.on("move", fromSrc);
    main.on("mousemove", mainMove); m.on("mousemove", srcMove);
    main.on("mouseout", clear); m.on("mouseout", clear);
    let done = false;
    const init = () => {
      if (done) return;
      done = true;
      m.addSource("src-zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "src-zones-fill", type: "fill", source: "src-zones", paint: { "fill-color": ["coalesce", ["get", "color"], "#888"], "fill-opacity": 0 } });
      m.addLayer({ id: "src-zones-line", type: "line", source: "src-zones", paint: { "line-color": "#0E1210", "line-width": 1.1, "line-opacity": 0.75 } });
      setReady(true);
    };
    if (m.isStyleLoaded()) init(); else { m.once("style.load", init); m.once("load", init); }
    const raf = requestAnimationFrame(() => { main.resize(); m.resize(); });
    const settle = window.setTimeout(() => { main.resize(); m.resize(); }, 400); // the pane settles after the panel opens (and in Arabic, after it moves to the left)
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      main.off("move", fromMain); main.off("mousemove", mainMove); main.off("mouseout", clear);
      unfollow(); m.remove(); sm.current = null; setReady(false);
      requestAnimationFrame(() => { try { main.resize(); } catch { /* map gone */ } });
    };
  }, [main]);

  // raster + zones
  useEffect(() => {
    const m = sm.current;
    if (!m || !ready) return;
    (m.getSource("src-zones") as maplibregl.GeoJSONSource).setData(spec.zones ?? { type: "FeatureCollection", features: [] });
    m.setPaintProperty("src-zones-fill", "fill-opacity", spec.imagePath ? 0 : 0.85);
    if (m.getLayer("src-img")) m.removeLayer("src-img");
    if (m.getSource("src-img")) m.removeSource("src-img");
    pixels.current = null;
    const path = spec.imagePath, corners = spec.corners;
    if (!path || !corners) return;
    let live = true;
    imageUrl(path).then((url) => {
      if (!live || !sm.current) return;
      m.addSource("src-img", { type: "image", url, coordinates: corners as [[number, number], [number, number], [number, number], [number, number]] });
      m.addLayer({ id: "src-img", type: "raster", source: "src-img", paint: { "raster-resampling": "linear", "raster-fade-duration": 0 } }, "src-zones-fill");
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        pixels.current = { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
      };
      img.src = url;
    }).catch(() => undefined);
    return () => { live = false; releaseImageUrl(path); };
  }, [ready, spec.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // what is under the pointer
  const zoneTip: ZoneTip = useMemo(() => {
    if (!cursor) return null;
    const pt = main.project([cursor.lng, cursor.lat]);
    const f = main.getLayer("zones-fill") ? main.queryRenderedFeatures(pt, { layers: ["zones-fill"] })[0] : undefined;
    if (!f) return null;
    const pr = f.properties as Record<string, unknown>;
    const rows: [string, string][] = [];
    if (pr.area_ha != null) rows.push(["Area", `${num(Number(pr.area_ha), 2)} ha`]);
    if (pr.label) rows.push([spec.leftSubtitle, String(pr.label)]);
    if (pr.rel_pct != null) rows.push(["vs field mean", `${Number(pr.rel_pct) >= 0 ? "+" : ""}${num(Number(pr.rel_pct), 0)}%`]);
    return { title: String(pr.sublabel ?? pr.name ?? (pr.zone != null ? `Zone ${pr.zone}` : "Zone")), rows };
  }, [cursor, main, spec.leftSubtitle]);
  const value = useMemo(() => {
    const px = pixels.current;
    if (!cursor || !px || !spec.corners || !ramp) return null;
    const at = pixelAt(cursor.lng, cursor.lat, spec.corners as number[][], px.w, px.h);
    if (!at) return null;
    const i = (at[1] * px.w + at[0]) * 4;
    if (px.data[i + 3] < 128) return null;
    return rampPosition([px.data[i], px.data[i + 1], px.data[i + 2]], ramp);
  }, [cursor, spec.corners, ramp]);

  const mainPt = cursor ? main.project([cursor.lng, cursor.lat]) : null;
  const srcPt = cursor && sm.current ? sm.current.project([cursor.lng, cursor.lat]) : null;
  const mainW = main.getContainer().clientWidth;

  return (
    <>
      {/* overlay on the prescription (main) side */}
      <div className="src-main-ov" aria-hidden>
        <div className="src-cap"><small>{spec.leftTitle}</small><b>{spec.leftSubtitle}</b></div>
        {mainPt && cursor?.from === "src" && <span className="src-dot" style={{ left: mainPt.x, top: mainPt.y }} />}
        {mainPt && zoneTip && (
          <div className={`src-tip ${mainPt.x > mainW - 220 ? "is-left" : ""}`} style={{ left: mainPt.x, top: mainPt.y }}>
            <b>{zoneTip.title}</b>
            {zoneTip.rows.map(([k, v]) => <span key={k}><i>{k}</i>{v}</span>)}
          </div>
        )}
      </div>
      <section className="src-pane" aria-label={`Source data: ${spec.subtitle}`}>
        <div ref={el} className="src-map" />
        <div className="src-cap"><small>{spec.title}</small><b>{spec.subtitle}</b></div>
        {onClose && <button type="button" className="src-close" aria-label="Close source view" title="Close source view" onClick={onClose}><X size={16} /></button>}
        {srcPt && cursor?.from === "main" && <span className="src-dot" style={{ left: srcPt.x, top: srcPt.y }} />}
        {srcPt && (value != null || zoneTip) && (
          <span className="src-val num" style={{ left: srcPt.x, top: srcPt.y }}>{value != null ? value.toFixed(2) : zoneTip?.title}</span>
        )}
        {spec.ramp && (
          <div className="src-legend" title={spec.valueName}>
            <span>{spec.rampLabels[0]}</span><i style={{ background: `linear-gradient(90deg, ${spec.ramp.join(",")})` }} /><span>{spec.rampLabels[1]}</span>
          </div>
        )}
      </section>
    </>
  );
}
