import maplibregl, { type GeoJSONSource, type ImageSource, type LngLatBoundsLike, type Map as MlMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Box, Check, Crosshair, Minus, Plus, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Corners, FieldT } from "@/lib/api";
import { ndviColor } from "@/lib/format";
import { satelliteStyle, zoneColorExpr } from "./mapStyle";
import "./gis.css";

export type Overlay = { url: string; corners: Corners; opacity?: number } | null;

type Props = {
  fields: FieldT[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  overlay?: Overlay;
  zones?: { fc: GeoJSON.FeatureCollection; n: number } | null;
  points?: GeoJSON.FeatureCollection | null;
  notes?: GeoJSON.FeatureCollection | null;
  drawing?: boolean;
  onDrawComplete?: (geom: GeoJSON.Polygon) => void;
  onDrawCancel?: () => void;
  onMapClick?: (lngLat: [number, number]) => void;
  fitTo?: [number, number, number, number] | null;
  showControls?: boolean;
  onReady?: (map: MlMap) => void;
};

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function fieldsFC(fields: FieldT[], selected?: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: fields.map((f) => ({ type: "Feature", id: f.id, geometry: f.geometry, properties: { id: f.id, name: f.name, color: ndviColor(f.latest_ndvi), selected: f.id === selected } })),
  };
}

export function GisMap(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const cbs = useRef(p);
  cbs.current = p;

  // init
  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: satelliteStyle(), center: [31.5, 48.6], zoom: 5, attributionControl: { compact: true }, dragRotate: false });
    map.current = m;
    m.on("load", () => {
      m.addSource("fields", { type: "geojson", data: EMPTY, promoteId: "id" });
      m.addSource("zones", { type: "geojson", data: EMPTY });
      m.addSource("points", { type: "geojson", data: EMPTY });
      m.addSource("notes", { type: "geojson", data: EMPTY });
      m.addSource("draft", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "fields-fill", type: "fill", source: "fields", paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["get", "selected"], 0.05, 0.28] } });
      m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": "#888", "fill-opacity": 0.85 } });
      m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#0A1628", "line-width": 1, "line-opacity": 0.6 } });
      m.addLayer({ id: "fields-line", type: "line", source: "fields", paint: { "line-color": ["case", ["get", "selected"], "#BEF264", "#ffffff"], "line-width": ["case", ["get", "selected"], 2.5, 1.2], "line-opacity": 0.95 } });
      m.addLayer({ id: "points-circle", type: "circle", source: "points", paint: { "circle-radius": 6, "circle-color": ["case", ["==", ["get", "status"], "pending"], "#ffffff", "#16B364"], "circle-stroke-color": "#0A1628", "circle-stroke-width": 2 } });
      m.addLayer({ id: "notes-circle", type: "circle", source: "notes", paint: { "circle-radius": 8, "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
      m.addLayer({ id: "draft-fill", type: "fill", source: "draft", filter: ["==", "$type", "Polygon"], paint: { "fill-color": "#BEF264", "fill-opacity": 0.25 } });
      m.addLayer({ id: "draft-line", type: "line", source: "draft", paint: { "line-color": "#BEF264", "line-width": 2, "line-dasharray": [2, 1] } });
      m.addLayer({ id: "draft-pts", type: "circle", source: "draft", filter: ["==", "$type", "Point"], paint: { "circle-radius": 4, "circle-color": "#BEF264", "circle-stroke-color": "#0A1628", "circle-stroke-width": 1.5 } });
      setReady(true);
      cbs.current.onReady?.(m);
    });
    m.on("click", "fields-fill", (e) => {
      if (cbs.current.drawing) return;
      const id = e.features?.[0]?.properties?.id;
      if (id) cbs.current.onSelect?.(id);
    });
    m.on("mouseenter", "fields-fill", () => { if (!cbs.current.drawing) m.getCanvas().style.cursor = "pointer"; });
    m.on("mouseleave", "fields-fill", () => { m.getCanvas().style.cursor = ""; });
    m.on("click", (e) => {
      if (cbs.current.drawing) setDraft((d) => [...d, [e.lngLat.lng, e.lngLat.lat]]);
      else cbs.current.onMapClick?.([e.lngLat.lng, e.lngLat.lat]);
    });
    m.on("dblclick", (e) => { if (cbs.current.drawing) e.preventDefault(); });
    return () => { m.remove(); map.current = null; };
  }, []);

  // data sync
  useEffect(() => { if (ready) (map.current!.getSource("fields") as GeoJSONSource).setData(fieldsFC(p.fields, p.selectedId)); }, [ready, p.fields, p.selectedId]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    (m.getSource("zones") as GeoJSONSource).setData(p.zones?.fc ?? EMPTY);
    if (p.zones) m.setPaintProperty("zones-fill", "fill-color", zoneColorExpr(p.zones.n));
  }, [ready, p.zones]);
  useEffect(() => { if (ready) (map.current!.getSource("points") as GeoJSONSource).setData(p.points ?? EMPTY); }, [ready, p.points]);
  useEffect(() => { if (ready) (map.current!.getSource("notes") as GeoJSONSource).setData(p.notes ?? EMPTY); }, [ready, p.notes]);

  // raster overlay (index image) — inserted below field outlines
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    if (!p.overlay) {
      if (m.getLayer("overlay")) m.removeLayer("overlay");
      if (m.getSource("overlay")) m.removeSource("overlay");
      return;
    }
    const src = m.getSource("overlay") as ImageSource | undefined;
    if (src) src.updateImage({ url: p.overlay.url, coordinates: p.overlay.corners });
    else {
      m.addSource("overlay", { type: "image", url: p.overlay.url, coordinates: p.overlay.corners });
      m.addLayer({ id: "overlay", type: "raster", source: "overlay", paint: { "raster-opacity": p.overlay.opacity ?? 1, "raster-fade-duration": 150, "raster-resampling": "nearest" } }, "zones-fill");
    }
    m.setPaintProperty("overlay", "raster-opacity", p.overlay.opacity ?? 1);
  }, [ready, p.overlay]);

  useEffect(() => {
    if (!ready || !p.fitTo) return;
    const [a, b, c, d] = p.fitTo;
    map.current!.fitBounds([[a, b], [c, d]] as LngLatBoundsLike, { padding: { top: 60, bottom: 60, left: 60, right: 60 }, duration: 700, maxZoom: 16.5 });
  }, [ready, p.fitTo]);

  // draft drawing
  useEffect(() => { if (!p.drawing) setDraft([]); if (map.current) map.current.doubleClickZoom[p.drawing ? "disable" : "enable"](); }, [p.drawing]);
  useEffect(() => {
    if (!ready) return;
    const feats: GeoJSON.Feature[] = draft.map((c) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: {} }));
    if (draft.length >= 3) feats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...draft, draft[0]]] }, properties: {} });
    else if (draft.length === 2) feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: draft }, properties: {} });
    (map.current!.getSource("draft") as GeoJSONSource).setData({ type: "FeatureCollection", features: feats });
  }, [ready, draft]);

  const finish = () => { if (draft.length >= 3) { p.onDrawComplete?.({ type: "Polygon", coordinates: [[...draft, draft[0]]] }); setDraft([]); } };

  const fitAll = () => {
    if (!p.fields.length || !map.current) return;
    const b = p.fields.reduce((acc, f) => [Math.min(acc[0], f.bbox[0]), Math.min(acc[1], f.bbox[1]), Math.max(acc[2], f.bbox[2]), Math.max(acc[3], f.bbox[3])], [180, 90, -180, -90]);
    map.current.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, duration: 600 });
  };

  const locate = () => navigator.geolocation?.getCurrentPosition((pos) => map.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14 }));

  return (
    <div className="gis-map">
      <div ref={el} className="gis-canvas" />
      {p.showControls !== false && (
        <div className="gis-controls">
          <button onClick={() => map.current?.zoomIn()} aria-label="Zoom in"><Plus size={16} /></button>
          <button onClick={() => map.current?.zoomOut()} aria-label="Zoom out"><Minus size={16} /></button>
          <button onClick={fitAll} aria-label="Show all fields"><Box size={16} /></button>
          <button onClick={locate} aria-label="My location"><Crosshair size={16} /></button>
        </div>
      )}
      {p.drawing && (
        <div className="gis-drawbar">
          <span>Click on the map to add boundary points{draft.length ? ` · ${draft.length} points` : ""}</span>
          <button onClick={() => setDraft((d) => d.slice(0, -1))} disabled={!draft.length}><Undo2 size={15} /> Undo</button>
          <button className="primary" onClick={finish} disabled={draft.length < 3}><Check size={15} /> Finish</button>
          <button onClick={() => { setDraft([]); p.onDrawCancel?.(); }}><X size={15} /> Cancel</button>
        </div>
      )}
    </div>
  );
}
