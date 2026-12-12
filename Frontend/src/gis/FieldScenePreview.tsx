import { liveMaxZoom } from "@/lib/live";
import maplibregl, { ATTRIBUTION, foldAttribution } from "@/gis/maplibre";
import { type LngLatBoundsLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./gis.css";
import { ChevronLeft, ChevronRight, Eye, EyeOff, ImageOff, Maximize2, Minus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { authHeaders, type Corners, type FieldT } from "@/lib/api";
import { followBasemap, satelliteStyle } from "./mapStyle";
import { currentLang } from "@/lib/i18n";


const FIT = { padding: { top: 52, bottom: 68, left: 58, right: 48 }, maxZoom: 16.5, duration: 0 };

type Props = {
  field: FieldT;
  label: string;
  overlayUrl: string | null;
  corners: Corners | null;
  ramp?: string;
  rampLabels?: [string, string];
  /** Keys that replace the ramp in the legend (e.g. clickable zone chips with their share of the field). */
  legendKeys?: ReactNode;
  /** Legend title (e.g. NDMI · Oct 10, 2026) — matches main map gis-legend. */
  legendTitle?: string;
  showLegend?: boolean;
  overlayOpacity?: number;
  /** "nearest" for a class map (one image pixel per cell: blending would blur the cells and mix their colours). */
  overlayResampling?: "linear" | "nearest";
  showNav?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  expanded?: boolean;
  onExpand?: () => void;
  onCloseExpand?: () => void;
  placeholder?: ReactNode;
  /** Replaces the caption (top-left), e.g. an index picker chip. */
  topLeft?: ReactNode;
  /** Other fields drawn as thin outlines for context (OneSoil look). */
  neighbours?: GeoJSON.FeatureCollection;
  /** Shown over the field when there is no image to show (instead of an empty dark square). */
  emptyText?: string;
  /** XYZ raster tiles drawn under the field outline (e.g. Sentinel-2 true colour of one date around the field). */
  tiles?: string[] | null;
  /** Size of those tiles (512 for Sentinel Hub WMS, as the main map asks for them) and where they exist. */
  tileSize?: number;
  tileBounds?: [number, number, number, number];
  /** The overlay picture could not be drawn (a broken or missing image): the owner can fall back to live tiles. */
  onOverlayError?: () => void;
  /** Vector zones drawn over the field: each feature carries its own `color` property. */
  zones?: GeoJSON.FeatureCollection | null;
  /** Zone boundaries from the API: per-zone outlines (`zone` property) are drawn just inside each zone in its colour. */
  edges?: GeoJSON.FeatureCollection | null;
  /** Colour of each zone class (index 0 = class 1), for the outlines. */
  zoneColors?: string[];
  /** The zone (by `zone_id`) drawn selected; a click on a zone reports its id (null = outside any zone). */
  selectedZone?: string | null;
  onZoneClick?: (zoneId: string | null) => void;
  /** Number each zone at its centre (feature property `label`). */
  zoneLabels?: boolean;
  /** Sampling points: numbered markers (property `label`, optional `done` = collected). */
  points?: GeoJSON.FeatureCollection | null;
  /** A single pin (e.g. a new scouting note); a click anywhere on the map reports the spot through `onMapClick`. */
  pin?: [number, number] | null;
  onMapClick?: (lngLat: [number, number]) => void;
};

export function FieldScenePreview({
  field,
  label,
  overlayUrl,
  corners,
  ramp,
  rampLabels = ["0.0", "0.9"],
  legendKeys,
  legendTitle,
  showLegend = false,
  overlayOpacity = 0.82,
  overlayResampling = "linear",
  showNav = false,
  canPrev,
  canNext,
  onPrev,
  onNext,
  expanded,
  onExpand,
  onCloseExpand,
  placeholder,
  topLeft,
  neighbours,
  emptyText,
  zones,
  edges,
  zoneColors,
  selectedZone,
  onZoneClick,
  zoneLabels,
  points,
  pin,
  onMapClick,
  tiles,
  tileSize = 256,
  tileBounds,
  onOverlayError,
}: Props) {
  const overlayErr = useRef(onOverlayError);
  overlayErr.current = onOverlayError;
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [baseOff, setBaseOff] = useState(false); // basemap tiles unreachable (offline, blocked network)
  const [edgesOn, setEdgesOn] = useState(true);
  const [focusZone, setFocusZone] = useState<number | null>(null); // a zone picked in the legend: only its outline, drawn bolder
  const ar = currentLang() === "ar";

  useEffect(() => {
    if (!el.current) return;
    const [w, s, e, n] = field.bbox;
    const m = new maplibregl.Map({
      container: el.current,
      style: satelliteStyle(),
      bounds: [[w, s], [e, n]] as LngLatBoundsLike,
      fitBoundsOptions: FIT,
      attributionControl: ATTRIBUTION,
      interactive: !expanded,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      scrollZoom: expanded,
      // our own tile endpoints need the session headers
      transformRequest: (url) => (url.includes("/api/v1/") ? { url, headers: authHeaders() } : { url }),
    });
    mapRef.current = m;
    foldAttribution(m);
    const unfollow = followBasemap(m);
    // when the basemap can't load, show a calm neutral ground and a lightly filled field rather than a black void
    m.on("error", (e) => {
      if ((e as { sourceId?: string }).sourceId === "overlay") { overlayErr.current?.(); return; }
      if ((e as { sourceId?: string }).sourceId !== "sat") return;
      setBaseOff(true);
      const light = document.documentElement.dataset.theme !== "dark";
      try { m.setPaintProperty("bg", "background-color", light ? "#E7EAE5" : "#1A1E1B"); } catch { /* style not ready */ }
      try { if (m.getLayer("field-fill")) m.setPaintProperty("field-fill", "fill-color", light ? "#CFE3D6" : "#22382B"); } catch { /* ignore */ }
    });
    // draw as soon as the style is parsed — don't wait for basemap tiles (slow / blocked tiles must not hide the field)
    let done = false;
    const init = () => {
      if (done) return;
      done = true;
      if (neighbours?.features.length) {
        m.addSource("neighbours", { type: "geojson", data: neighbours });
        m.addLayer({ id: "neighbours-line", type: "line", source: "neighbours", paint: { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.45, "line-dasharray": [2, 2] } });
      }
      m.addSource("field", {
        type: "geojson",
        data: { type: "Feature", geometry: field.geometry, properties: {} },
      });
      m.addLayer({ id: "field-fill", type: "fill", source: "field", paint: { "fill-color": "#ffffff", "fill-opacity": 0.08 } });
      m.addLayer({
        id: "field-line",
        type: "line",
        source: "field",
        paint: { "line-color": "#ffffff", "line-width": 2.5, "line-opacity": 0.95 },
      });
      setReady(true);
    };
    if (m.isStyleLoaded()) init();
    else { m.once("style.load", init); m.once("load", init); }
    return () => {
      unfollow();
      m.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [field.id, expanded]);

  const tilesKey = `${tiles?.join("|") ?? ""}#${tileSize}`;
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    if (m.getLayer("scene-tiles")) m.removeLayer("scene-tiles");
    if (m.getSource("scene-tiles")) m.removeSource("scene-tiles");
    if (!tiles?.length) return;
    m.addSource("scene-tiles", { type: "raster", tiles, tileSize, ...(tileBounds ? { bounds: tileBounds } : {}), minzoom: 10, maxzoom: liveMaxZoom(tileSize) });
    m.addLayer({ id: "scene-tiles", type: "raster", source: "scene-tiles", paint: { "raster-fade-duration": 150 } },
      m.getLayer("neighbours-line") ? "neighbours-line" : "field-fill");
  }, [ready, tilesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const cur = m.getSource("overlay") as maplibregl.ImageSource | undefined;
    if (overlayUrl && corners?.length === 4 && cur && m.getLayer("overlay")) {
      // a new picture of the same place: swap it in place (no flash of an empty map between two views)
      cur.updateImage({ url: overlayUrl, coordinates: corners as maplibregl.Coordinates });
      m.setPaintProperty("overlay", "raster-opacity", overlayOpacity);
      m.setPaintProperty("overlay", "raster-resampling", overlayResampling);
      return;
    }
    if (m.getLayer("overlay")) m.removeLayer("overlay");
    if (cur) m.removeSource("overlay");
    if (overlayUrl && corners?.length === 4) {
      m.addSource("overlay", { type: "image", url: overlayUrl, coordinates: corners });
      m.addLayer(
        {
          id: "overlay",
          type: "raster",
          source: "overlay",
          paint: {
            "raster-opacity": overlayOpacity,
            "raster-fade-duration": 0,
            "raster-resampling": overlayResampling,
          },
        },
        "field-line",
      );
    }
  }, [ready, overlayUrl, corners, overlayOpacity, overlayResampling]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const src = m.getSource("zones") as maplibregl.GeoJSONSource | undefined;
    if (!zones) {
      for (const id of ["zones-line", "zones-fill"]) if (m.getLayer(id)) m.removeLayer(id);
      if (src) m.removeSource("zones");
      return;
    }
    if (src) { src.setData(zones); return; }
    m.addSource("zones", { type: "geojson", data: zones });
    m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.92 } }, "field-line");
    m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#ffffff", "line-width": 1.2, "line-opacity": 0.9 } }, "field-line");
    m.addLayer({ id: "zones-sel", type: "line", source: "zones", filter: ["==", ["get", "zone_id"], ""], paint: { "line-color": "#ffffff", "line-width": 3.5 } });
  }, [ready, zones]);

  // the selected zone: a bold white outline, the others dimmed a little
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !m.getLayer("zones-sel")) return;
    m.setFilter("zones-sel", ["==", ["get", "zone_id"], selectedZone ?? ""]);
    m.setPaintProperty("zones-fill", "fill-opacity", selectedZone ? ["case", ["==", ["get", "zone_id"], selectedZone], 0.95, 0.5] : 0.92);
  }, [ready, zones, selectedZone]);

  const clickRef = useRef(onZoneClick);
  clickRef.current = onZoneClick;
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !onZoneClick) return;
    const click = (e: maplibregl.MapMouseEvent) => {
      const hit = m.getLayer("zones-fill") ? m.queryRenderedFeatures(e.point, { layers: ["zones-fill"] })[0] : undefined;
      clickRef.current?.((hit?.properties?.zone_id as string | undefined) ?? null);
    };
    const enter = () => { m.getCanvas().style.cursor = "pointer"; };
    const leave = () => { m.getCanvas().style.cursor = ""; };
    m.on("click", click);
    m.on("mouseenter", "zones-fill", enter);
    m.on("mouseleave", "zones-fill", leave);
    return () => { m.off("click", click); m.off("mouseenter", "zones-fill", enter); m.off("mouseleave", "zones-fill", leave); };
  }, [ready, !!onZoneClick]); // eslint-disable-line react-hooks/exhaustive-deps

  // a single pin, and clicks anywhere reported as a spot
  const mapClickRef = useRef(onMapClick);
  mapClickRef.current = onMapClick;
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !onMapClick) return;
    const click = (e: maplibregl.MapMouseEvent) => mapClickRef.current?.([e.lngLat.lng, e.lngLat.lat]);
    m.on("click", click);
    m.getCanvas().style.cursor = "crosshair";
    return () => { m.off("click", click); m.getCanvas().style.cursor = ""; };
  }, [ready, !!onMapClick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !pin) return;
    const d = document.createElement("span");
    d.className = "fd-pin";
    const mk = new maplibregl.Marker({ element: d, anchor: "bottom" }).setLngLat(pin).addTo(m);
    return () => { mk.remove(); };
  }, [ready, pin?.[0], pin?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  // zone numbers and sampling points as HTML markers (the preview style carries no fonts)
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const made: maplibregl.Marker[] = [];
    if (zoneLabels) for (const f of zones?.features ?? []) {
      const c = f.properties?.center as [number, number] | undefined;
      if (!c) continue;
      const d = document.createElement("span");
      d.className = "fd-zone-no";
      d.textContent = String(f.properties?.label ?? "");
      made.push(new maplibregl.Marker({ element: d }).setLngLat(c).addTo(m));
    }
    for (const f of points?.features ?? []) {
      if (f.geometry.type !== "Point") continue;
      const d = document.createElement("span");
      d.className = `fd-sample-pt${f.properties?.done ? " is-done" : ""}`;
      d.textContent = String(f.properties?.label ?? "");
      made.push(new maplibregl.Marker({ element: d }).setLngLat(f.geometry.coordinates as [number, number]).addTo(m));
    }
    return () => made.forEach((x) => x.remove());
  }, [ready, zones, zoneLabels, points]);

  const hasEdges = !!edges?.features.length;
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    if (m.getLayer("zones-line")) m.setLayoutProperty("zones-line", "visibility", hasEdges ? "none" : "visible"); // the graded lines replace the white ones
    const src = m.getSource("edges") as maplibregl.GeoJSONSource | undefined;
    if (!edges) {
      if (m.getLayer("zone-edges")) m.removeLayer("zone-edges");
      if (src) m.removeSource("edges");
      return;
    }
    if (src) src.setData(edges);
    else {
      m.addSource("edges", { type: "geojson", data: edges });
      // each zone outlined in its own colour, the line set just inside the zone (outlines run with the zone on their left)
      const cols = zoneColors?.length ? zoneColors : ["#ffffff"];
      const color = ["match", ["get", "zone"], ...cols.flatMap((c, i) => [i + 1, c]), "#ffffff"];
      m.addLayer({ id: "zone-edges", type: "line", source: "edges", filter: ["has", "zone"], layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": color as never, "line-width": 1.6, "line-offset": -0.8, "line-opacity": 1 } }, "field-line");
    }
    m.setLayoutProperty("zone-edges", "visibility", edgesOn ? "visible" : "none");
    m.setFilter("zone-edges", focusZone ? ["==", ["get", "zone"], focusZone] : ["has", "zone"]);
    m.setPaintProperty("zone-edges", "line-width", focusZone ? 2.6 : 1.6);
    m.setPaintProperty("zone-edges", "line-offset", focusZone ? -1.3 : -0.8);
  }, [ready, edges, edgesOn, hasEdges, zones, zoneColors, focusZone]);

  useEffect(() => {
    if (!ready || !mapRef.current || !el.current) return;
    const m = mapRef.current;
    const fit = () => { m.resize(); const [w, s, e, n] = field.bbox; m.fitBounds([[w, s], [e, n]], FIT); };
    fit();
    // the card's layout settles after the map is made (grid columns, fonts): re-fit whenever the box changes size
    let last = `${el.current.clientWidth}x${el.current.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${el.current?.clientWidth}x${el.current?.clientHeight}`;
      if (now !== last) { last = now; fit(); }
    });
    ro.observe(el.current);
    return () => ro.disconnect();
  }, [ready, field.bbox, expanded]);

  const hasLegend = !!(showLegend && ramp && (overlayUrl || tiles?.length || zones?.features.length));
  // the zone borders' toggle lives in the layer's own legend; without a legend it stands alone
  const edgesToggle = hasEdges ? (
    <button type="button" className="fd-edges-toggle" onClick={() => { setEdgesOn((v) => !v); setFocusZone(null); }} aria-pressed={edgesOn}
      aria-label={edgesOn ? (ar ? "إخفاء حدود المناطق" : "Hide zone borders") : (ar ? "إظهار حدود المناطق" : "Show zone borders")}
      title={edgesOn ? (ar ? "إخفاء حدود المناطق" : "Hide zone borders") : (ar ? "إظهار حدود المناطق" : "Show zone borders")}>
      {edgesOn ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}
    </button>
  ) : null;
  const shell = (
    <div className={`fd-preview ${expanded ? "fd-preview--expanded" : ""}`}>
      <div ref={el} className="fd-preview-map" aria-hidden />
      {!ready && placeholder && <div className="fd-preview-placeholder fd-preview-placeholder--overlay">{placeholder}</div>}
      {ready && !overlayUrl && !tiles?.length && !zones?.features.length && !placeholder && (emptyText || baseOff) && (
        <div className="fd-preview-empty"><ImageOff size={16} aria-hidden /><span>{emptyText ?? "Map imagery is offline"}</span></div>
      )}
      {topLeft ? <div className="fd-preview-tl">{topLeft}</div> : <span className="fd-preview-cap">{label}</span>}
      <div className="fd-preview-tools">
        {showNav && (
          <div className="fd-preview-nav">
            <button type="button" aria-label="Previous scene" disabled={!canPrev} onClick={onPrev}>
              <ChevronLeft size={16} strokeWidth={2.5} />
            </button>
            <button type="button" aria-label="Next scene" disabled={!canNext} onClick={onNext}>
              <ChevronRight size={16} strokeWidth={2.5} />
            </button>
          </div>
        )}
        {onExpand && !expanded && (
          <button type="button" className="fd-preview-expand" aria-label="Expand preview" onClick={onExpand}>
            <Maximize2 size={15} strokeWidth={2} />
          </button>
        )}
        {expanded && onCloseExpand && (
          <button type="button" className="fd-preview-expand" aria-label="Close" title="Close (Esc)" onClick={onCloseExpand}>
            <X size={16} strokeWidth={2.2} />
          </button>
        )}
      </div>
      {ready && (
        <div className="fd-preview-zoom" role="group" aria-label={ar ? "التكبير" : "Zoom"}>
          <button type="button" onClick={() => mapRef.current?.zoomIn({ duration: 250 })} aria-label={ar ? "تكبير" : "Zoom in"} title={ar ? "تكبير" : "Zoom in"}>
            <Plus size={15} strokeWidth={2.2} aria-hidden />
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomOut({ duration: 250 })} aria-label={ar ? "تصغير" : "Zoom out"} title={ar ? "تصغير" : "Zoom out"}>
            <Minus size={15} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}
      {hasLegend ? (
        legendKeys ? <div className="fd-preview-legend fd-preview-legend--keys">{legendKeys}{edgesToggle}</div> :
        <div className="fd-preview-legend" title={legendTitle ?? label}>
          <span className="num">{rampLabels[0]}</span>
          {hasEdges && zoneColors?.length ? (
            <span className="fd-zone-keys" role="group" aria-label={ar ? "المناطق" : "Zones"}>
              {zoneColors.map((c, i) => {
                const z = i + 1, on = focusZone === z;
                const name = ar ? `المنطقة ${z}` : `Zone ${z}`;
                return (
                  <button key={z} type="button" className={on ? "is-on" : focusZone ? "is-dim" : undefined} style={{ background: c }}
                    aria-pressed={on} aria-label={name} title={on ? (ar ? "إظهار كل المناطق" : "Show all zones") : name}
                    onClick={() => { setFocusZone(on ? null : z); setEdgesOn(true); }} />
                );
              })}
            </span>
          ) : <i style={{ background: ramp }} />}
          <span className="num">{rampLabels[1]}</span>
          {edgesToggle}
        </div>
      ) : hasEdges && <div className="fd-edges-key">{edgesToggle}</div>}
    </div>
  );

  if (expanded) {
    return (
      <div className="fd-preview-fs" role="dialog" aria-modal="true" aria-label={label}>
        <div className="fd-preview-fs-backdrop" onMouseDown={onCloseExpand} role="presentation" />
        <div className="fd-preview-fs-inner">{shell}</div>
      </div>
    );
  }
  return shell;
}
