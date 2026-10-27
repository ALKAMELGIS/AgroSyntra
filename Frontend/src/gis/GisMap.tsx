import maplibregl, { type GeoJSONSource, type LngLatBoundsLike, type Map as MlMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Box, Check, CloudSun, Crosshair, Layers, Minus, Plus, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Corners, FieldT } from "@/lib/api";
import { ndviColor } from "@/lib/format";
import {
  ALL_BASEMAPS,
  defaultBasemapId,
  ESRI_BASEMAPS,
  isBasemapAvailable,
  MAPBOX_BASEMAPS,
  mapboxAccessToken,
} from "./basemaps";
import { applyBasemap, productivityColorExpr, satelliteStyle, zoneColorExpr } from "./mapStyle";
import { useApi } from "@/lib/hooks";
import type { FieldWeather } from "@/lib/weather";
import { formatTemp, formatWindMs, windArrow } from "@/lib/weather";
import { WeatherMapPanel } from "./WeatherMapPanel";
import "./gis.css";

export type Overlay = { url: string; corners: Corners; opacity?: number } | null;

type Props = {
  fields: FieldT[];
  selectedId?: string | null;
  bulkSelectedIds?: string[];
  onSelect?: (id: string) => void;
  overlay?: Overlay;
  zones?: { fc: GeoJSON.FeatureCollection; n: number; colorBy?: "class" | "productivity" } | null;
  points?: GeoJSON.FeatureCollection | null;
  notes?: GeoJSON.FeatureCollection | null;
  drawing?: boolean;
  onDrawComplete?: (geom: GeoJSON.Polygon) => void;
  onDrawCancel?: () => void;
  onMapClick?: (lngLat: [number, number]) => void;
  fitTo?: [number, number, number, number] | null;
  showControls?: boolean;
  onReady?: (map: MlMap) => void;
  /** Hectares still allowed on the current plan (null/undefined = unlimited). Drives live red/normal feedback while drawing. */
  remainingHa?: number | null;
  /** When set, shows field weather chip + panel (centroid forecast). */
  weatherField?: { id: string; name: string } | null;
  /** Centroid labels for each field (empty string = hidden). */
  fieldLabels?: { id: string; text: string }[];
};

const EARTH_R = 6378137;

/** Quick equirectangular-projection shoelace estimate — good enough for a live draw preview (server recomputes the authoritative geodesic area on save). */
function geodesicAreaHa(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  const lat0 = (ring.reduce((s, c) => s + c[1], 0) / ring.length) * (Math.PI / 180);
  const pts = ring.map(([lon, lat]) => [
    (lon * Math.PI / 180) * EARTH_R * Math.cos(lat0),
    (lat * Math.PI / 180) * EARTH_R,
  ]);
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2 / 10000;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function fieldsFC(
  fields: FieldT[],
  selected?: string | null,
  bulk?: string[],
  labels?: { id: string; text: string }[],
): GeoJSON.FeatureCollection {
  const bulkSet = new Set(bulk ?? []);
  const labelById = new Map((labels ?? []).map((l) => [l.id, l.text]));
  return {
    type: "FeatureCollection",
    features: fields.map((f) => ({
      type: "Feature",
      id: f.id,
      geometry: f.geometry,
      properties: {
        id: f.id,
        name: f.name,
        color: ndviColor(f.latest_ndvi),
        selected: f.id === selected,
        bulk: bulkSet.has(f.id),
        label: labelById.get(f.id) ?? "",
      },
    })),
  };
}

export function GisMap(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [basemapOpen, setBasemapOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const wxPath = p.weatherField?.id ? `/fields/${p.weatherField.id}/weather` : null;
  const wx = useApi<FieldWeather>(wxPath, [p.weatherField?.id]);
  const [basemapId, setBasemapId] = useState(defaultBasemapId);
  const [basemapTileError, setBasemapTileError] = useState<string | null>(null);
  const cbs = useRef(p);
  cbs.current = p;
  const basemapRef = useRef<HTMLDivElement>(null);
  const overlayBlobRef = useRef<string | null>(null);

  const overlayCoords = (c: Corners): [[number, number], [number, number], [number, number], [number, number]] =>
    c.map(([lng, lat]) => [Number(lng), Number(lat)] as [number, number]) as [[number, number], [number, number], [number, number], [number, number]];

  // init
  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: satelliteStyle(), center: [12, 22], zoom: 1.3, attributionControl: { compact: true }, dragRotate: false });
    map.current = m;
    m.on("load", () => {
      m.addSource("fields", { type: "geojson", data: EMPTY, promoteId: "id" });
      m.addSource("zones", { type: "geojson", data: EMPTY });
      m.addSource("points", { type: "geojson", data: EMPTY });
      m.addSource("notes", { type: "geojson", data: EMPTY });
      m.addSource("draft", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "fields-fill", type: "fill", source: "fields",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["case", ["get", "selected"], 0.05, ["get", "bulk"], 0.18, 0.28],
        },
      });
      m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": "#888", "fill-opacity": 0.85 } });
      m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#0A1628", "line-width": 1, "line-opacity": 0.6 } });
      m.addLayer({
        id: "zones-label", type: "symbol", source: "zones", minzoom: 13,
        layout: {
          "text-field": ["case", ["has", "homogeneity_pct"], ["concat", ["to-string", ["round", ["get", "homogeneity_pct"]]], "%"], ""],
          "text-size": 11, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-allow-overlap": false,
        },
        paint: { "text-color": "#0A1628", "text-halo-color": "rgba(255,255,255,.88)", "text-halo-width": 1.4 },
      });
      m.addLayer({
        id: "fields-line", type: "line", source: "fields",
        paint: {
          "line-color": ["case", ["get", "selected"], "#BEF264", ["get", "bulk"], "#93C5FD", "#ffffff"],
          "line-width": ["case", ["get", "selected"], 2.5, ["get", "bulk"], 2.2, 1.2],
          "line-opacity": 0.95,
        },
      });
      m.addLayer({
        id: "fields-label", type: "symbol", source: "fields", minzoom: 9,
        filter: ["!=", ["get", "label"], ""],
        layout: {
          "text-field": ["get", "label"],
          "text-size": 12,
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-anchor": "center",
          "text-allow-overlap": false,
          "symbol-placement": "point",
        },
        paint: {
          "text-color": "#0f172a",
          "text-halo-color": "rgba(255,255,255,.92)",
          "text-halo-width": 1.5,
        },
      });
      m.addLayer({ id: "points-circle", type: "circle", source: "points", paint: { "circle-radius": 6, "circle-color": ["case", ["==", ["get", "status"], "pending"], "#ffffff", "#16B364"], "circle-stroke-color": "#0A1628", "circle-stroke-width": 2 } });
      m.addLayer({ id: "notes-circle", type: "circle", source: "notes", paint: { "circle-radius": 8, "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
      m.addLayer({ id: "draft-fill", type: "fill", source: "draft", filter: ["==", "$type", "Polygon"], paint: { "fill-color": ["case", ["get", "over"], "#F04438", "#BEF264"], "fill-opacity": 0.28 } });
      m.addLayer({ id: "draft-line", type: "line", source: "draft", paint: { "line-color": ["case", ["get", "over"], "#F04438", "#BEF264"], "line-width": 2, "line-dasharray": [2, 1] } });
      m.addLayer({ id: "draft-pts", type: "circle", source: "draft", filter: ["==", "$type", "Point"], paint: { "circle-radius": 4, "circle-color": ["case", ["get", "over"], "#F04438", "#BEF264"], "circle-stroke-color": "#0A1628", "circle-stroke-width": 1.5 } });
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
    m.on("error", (e) => {
      const msg = String(e.error?.message ?? e.error ?? "");
      if (/401|403|Not Authorized|Invalid Token/i.test(msg)) {
        setBasemapTileError("Mapbox rejected the access token — create a new public token at mapbox.com (Default public scopes) and set VITE_MAPBOX_ACCESS_TOKEN in the project root .env, then restart npm run dev or rebuild the web Docker image.");
      }
    });
    return () => { m.remove(); map.current = null; };
  }, []);

  // data sync
  useEffect(() => {
    if (ready) {
      (map.current!.getSource("fields") as GeoJSONSource).setData(
        fieldsFC(p.fields, p.selectedId, p.bulkSelectedIds, p.fieldLabels),
      );
    }
  }, [ready, p.fields, p.selectedId, p.bulkSelectedIds, p.fieldLabels]);
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    (m.getSource("zones") as GeoJSONSource).setData(p.zones?.fc ?? EMPTY);
    if (p.zones) {
      if (p.zones.colorBy === "productivity") {
        const vals = (p.zones.fc.features.map((f) => f.properties?.mean_value).filter((v) => typeof v === "number") as number[]);
        const min = vals.length ? Math.min(...vals) : 0;
        const max = vals.length ? Math.max(...vals) : 1;
        m.setPaintProperty("zones-fill", "fill-color", productivityColorExpr(min, max));
      } else {
        m.setPaintProperty("zones-fill", "fill-color", zoneColorExpr(p.zones.n));
      }
    }
  }, [ready, p.zones]);
  useEffect(() => { if (ready) (map.current!.getSource("points") as GeoJSONSource).setData(p.points ?? EMPTY); }, [ready, p.points]);
  useEffect(() => { if (ready) (map.current!.getSource("notes") as GeoJSONSource).setData(p.notes ?? EMPTY); }, [ready, p.notes]);

  // Live index / productivity raster — above field fill, under outlines
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    const dropOverlay = () => {
      if (m.getLayer("overlay")) m.removeLayer("overlay");
      if (m.getSource("overlay")) m.removeSource("overlay");
      if (overlayBlobRef.current?.startsWith("blob:")) URL.revokeObjectURL(overlayBlobRef.current);
      overlayBlobRef.current = null;
    };
    if (!p.overlay?.url || !p.overlay.corners) {
      dropOverlay();
      return;
    }
    dropOverlay();
    overlayBlobRef.current = p.overlay.url;
    const coordinates = overlayCoords(p.overlay.corners);
    m.addSource("overlay", { type: "image", url: p.overlay.url, coordinates });
    const before = m.getLayer("fields-line") ? "fields-line" : undefined;
    m.addLayer({
      id: "overlay", type: "raster", source: "overlay",
      paint: { "raster-opacity": p.overlay.opacity ?? 1, "raster-fade-duration": 0, "raster-resampling": "nearest" },
    }, before);
    return dropOverlay;
  }, [ready, p.overlay?.url, p.overlay?.corners ? JSON.stringify(p.overlay.corners) : "", p.overlay?.opacity]);

  useEffect(() => {
    if (!ready || !map.current) return;
    const m = map.current;
    const hasOverlay = Boolean(p.overlay?.url);
    m.setPaintProperty("fields-fill", "fill-opacity", [
      "case",
      ["get", "selected"],
      hasOverlay ? 0 : 0.05,
      ["get", "bulk"],
      hasOverlay ? 0.1 : 0.18,
      hasOverlay ? 0.12 : 0.28,
    ]);
    m.setPaintProperty("fields-line", "line-width", [
      "case",
      ["get", "selected"],
      hasOverlay ? 3 : 2.5,
      ["get", "bulk"],
      hasOverlay ? 2.5 : 2.2,
      hasOverlay ? 2 : 1.2,
    ]);
    m.setPaintProperty("fields-line", "line-opacity", hasOverlay ? 0.95 : 0.95);
  }, [ready, p.overlay?.url, p.selectedId, p.bulkSelectedIds]);

  /** Fit map only when the active field changes — not when fields are deleted/edited (preserves zoom). */
  const lastFitFieldId = useRef<string | null>(null);
  useEffect(() => {
    if (!p.selectedId) lastFitFieldId.current = null;
  }, [p.selectedId]);
  useEffect(() => {
    if (!ready || !p.fitTo || !p.selectedId) return;
    if (lastFitFieldId.current === p.selectedId) return;
    lastFitFieldId.current = p.selectedId;
    const [a, b, c, d] = p.fitTo;
    map.current!.fitBounds([[a, b], [c, d]] as LngLatBoundsLike, {
      padding: { top: 48, bottom: 48, left: 48, right: 48 },
      duration: 700,
      maxZoom: p.fields.length > 1 ? 14 : 16.5,
    });
  }, [ready, p.fitTo, p.selectedId, p.fields.length]);

  // draft drawing
  useEffect(() => { if (!p.drawing) setDraft([]); if (map.current) map.current.doubleClickZoom[p.drawing ? "disable" : "enable"](); }, [p.drawing]);
  const draftAreaHa = draft.length >= 3 ? geodesicAreaHa(draft) : 0;
  const draftOver = p.remainingHa != null && draftAreaHa > p.remainingHa;
  useEffect(() => {
    if (!ready) return;
    const feats: GeoJSON.Feature[] = draft.map((c) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { over: draftOver } }));
    if (draft.length >= 3) feats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...draft, draft[0]]] }, properties: { over: draftOver } });
    else if (draft.length === 2) feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: draft }, properties: { over: draftOver } });
    (map.current!.getSource("draft") as GeoJSONSource).setData({ type: "FeatureCollection", features: feats });
  }, [ready, draft, draftOver]);

  useEffect(() => {
    if (!ready || !map.current) return;
    setBasemapTileError(null);
    applyBasemap(map.current, basemapId);
  }, [ready, basemapId]);

  useEffect(() => {
    if (!basemapOpen) return;
    const close = (e: MouseEvent) => {
      if (basemapRef.current && !basemapRef.current.contains(e.target as Node)) setBasemapOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [basemapOpen]);

  useEffect(() => {
    if (!p.weatherField?.id) setWeatherOpen(false);
  }, [p.weatherField?.id]);

  const pickBasemap = (id: string) => {
    const preset = ALL_BASEMAPS.find((b) => b.id === id);
    if (!preset || !isBasemapAvailable(preset)) return;
    setBasemapId(id);
    setBasemapOpen(false);
  };

  const finish = () => { if (draft.length >= 3 && !draftOver) { p.onDrawComplete?.({ type: "Polygon", coordinates: [[...draft, draft[0]]] }); setDraft([]); } };

  const fitAll = () => {
    if (!p.fields.length || !map.current) return;
    const b = p.fields.reduce((acc, f) => [Math.min(acc[0], f.bbox[0]), Math.min(acc[1], f.bbox[1]), Math.max(acc[2], f.bbox[2]), Math.max(acc[3], f.bbox[3])], [180, 90, -180, -90]);
    map.current.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, duration: 600 });
  };

  const locate = () => navigator.geolocation?.getCurrentPosition((pos) => map.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14 }));

  return (
    <div className="gis-map">
      <div ref={el} className="gis-canvas" />
      {weatherOpen && p.weatherField && (
        <div
          className="gis-weather-overlay"
          role="presentation"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setWeatherOpen(false); }}
        >
          <WeatherMapPanel
            fieldName={p.weatherField.name}
            data={wx.data}
            loading={wx.loading}
            error={wx.error?.message ?? null}
            onClose={() => setWeatherOpen(false)}
          />
        </div>
      )}
      {p.showControls !== false && (
        <div className="gis-map-tools" ref={basemapRef}>
          {basemapOpen && (
            <div className="gis-basemap-panel" role="listbox" aria-label="Basemap">
              <p className="gis-basemap-heading">Esri</p>
              <ul>
                {ESRI_BASEMAPS.map((b) => (
                  <li key={b.id}>
                    <button type="button" role="option" aria-selected={basemapId === b.id} className={basemapId === b.id ? "selected" : undefined} onClick={() => pickBasemap(b.id)}>
                      {b.label}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="gis-basemap-heading">Mapbox</p>
              {!mapboxAccessToken() && (
                <p className="gis-basemap-hint">Add <code>VITE_MAPBOX_ACCESS_TOKEN=pk…</code> to the project root <code>.env</code>, then restart <code>npm run dev</code>.</p>
              )}
              {basemapTileError && <p className="gis-basemap-hint gis-basemap-hint-error">{basemapTileError}</p>}
              <ul>
                {MAPBOX_BASEMAPS.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={basemapId === b.id}
                      className={basemapId === b.id ? "selected" : undefined}
                      disabled={!isBasemapAvailable(b)}
                      onClick={() => pickBasemap(b.id)}
                    >
                      {b.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="gis-tools-col">
            <div className="gis-controls">
              <button onClick={() => map.current?.zoomIn()} aria-label="Zoom in"><Plus size={16} /></button>
              <button onClick={() => map.current?.zoomOut()} aria-label="Zoom out"><Minus size={16} /></button>
              <button onClick={fitAll} aria-label="Show all fields"><Box size={16} /></button>
              <button onClick={locate} aria-label="My location"><Crosshair size={16} /></button>
              <button
                type="button"
                aria-label="Basemap"
                aria-expanded={basemapOpen}
                aria-haspopup="listbox"
                className={basemapOpen ? "active" : undefined}
                onClick={() => { setWeatherOpen(false); setBasemapOpen((o) => !o); }}
              >
                <Layers size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
      {p.showControls !== false && p.weatherField && (
        <div className="gis-weather-anchor">
          <button
            type="button"
            className="gis-weather-chip"
            aria-label="Field weather"
            aria-expanded={weatherOpen}
            disabled={wx.loading && !wx.data}
            onClick={() => { setBasemapOpen(false); setWeatherOpen((o) => !o); }}
          >
            <CloudSun size={14} />
            <span>{wx.data?.current ? formatTemp(wx.data.current.temperature_2m) : "…"}</span>
            {wx.data?.current && (
              <span className="gis-weather-chip-wind">
                {windArrow(wx.data.current.wind_direction_10m)} {formatWindMs(wx.data.current.wind_speed_10m)}
              </span>
            )}
          </button>
        </div>
      )}
      {p.drawing && (
        <div className="gis-drawbar">
          <span style={draftOver ? { color: "#F04438", fontWeight: 600 } : undefined}>
            {draft.length < 3
              ? `Click on the map to add boundary points${draft.length ? ` · ${draft.length} points` : ""}`
              : draftOver
                ? `${draftAreaHa.toFixed(1)} ha — over your plan's limit (${p.remainingHa!.toFixed(1)} ha left)`
                : `${draftAreaHa.toFixed(1)} ha${p.remainingHa != null ? ` of ${p.remainingHa.toFixed(1)} ha left` : ""}`}
          </span>
          <button onClick={() => setDraft((d) => d.slice(0, -1))} disabled={!draft.length}><Undo2 size={15} /> Undo</button>
          <button className="primary" onClick={finish} disabled={draft.length < 3 || draftOver} title={draftOver ? "Reduce the boundary to fit your plan's remaining area" : undefined}><Check size={15} /> Finish</button>
          <button onClick={() => { setDraft([]); p.onDrawCancel?.(); }}><X size={15} /> Cancel</button>
        </div>
      )}
    </div>
  );
}
