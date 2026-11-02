import maplibregl, { type LngLatBoundsLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./gis.css";
import { ChevronLeft, ChevronRight, ImageOff, Maximize2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Corners, FieldT } from "@/lib/api";
import { followBasemap, satelliteStyle } from "./mapStyle";

const FIT = { padding: { top: 52, bottom: 68, left: 58, right: 48 }, maxZoom: 16.5, duration: 0 };

type Props = {
  field: FieldT;
  label: string;
  overlayUrl: string | null;
  corners: Corners | null;
  ramp?: string;
  rampLabels?: [string, string];
  /** Legend title (e.g. NDMI · Oct 10, 2026) — matches main map gis-legend. */
  legendTitle?: string;
  showLegend?: boolean;
  overlayOpacity?: number;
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
};

export function FieldScenePreview({
  field,
  label,
  overlayUrl,
  corners,
  ramp,
  rampLabels = ["0.0", "0.9"],
  legendTitle,
  showLegend = false,
  overlayOpacity = 0.82,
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
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [baseOff, setBaseOff] = useState(false); // basemap tiles unreachable (offline, blocked network)

  useEffect(() => {
    if (!el.current) return;
    const [w, s, e, n] = field.bbox;
    const m = new maplibregl.Map({
      container: el.current,
      style: satelliteStyle(),
      bounds: [[w, s], [e, n]] as LngLatBoundsLike,
      fitBoundsOptions: FIT,
      attributionControl: false,
      interactive: !expanded,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      scrollZoom: expanded,
    });
    mapRef.current = m;
    const unfollow = followBasemap(m);
    // when the basemap can't load, show a calm neutral ground and a lightly filled field rather than a black void
    m.on("error", (e: { sourceId?: string }) => {
      if (e.sourceId !== "sat") return;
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

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    if (m.getLayer("overlay")) m.removeLayer("overlay");
    if (m.getSource("overlay")) m.removeSource("overlay");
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
            "raster-resampling": "linear",
          },
        },
        "field-line",
      );
    }
  }, [ready, overlayUrl, corners, overlayOpacity]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.resize();
    const [w, s, e, n] = field.bbox;
    mapRef.current.fitBounds([[w, s], [e, n]], FIT);
  }, [ready, field.bbox, expanded]);

  const shell = (
    <div className={`fd-preview ${expanded ? "fd-preview--expanded" : ""}`}>
      <div ref={el} className="fd-preview-map" aria-hidden />
      {!ready && placeholder && <div className="fd-preview-placeholder fd-preview-placeholder--overlay">{placeholder}</div>}
      {ready && !overlayUrl && !placeholder && (emptyText || baseOff) && (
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
        {onExpand && (
          <button type="button" className="fd-preview-expand" aria-label={expanded ? "Close expanded preview" : "Expand preview"} onClick={expanded ? onCloseExpand : onExpand}>
            <Maximize2 size={15} strokeWidth={2} />
          </button>
        )}
      </div>
      {showLegend && ramp && overlayUrl && (
        <div className="fd-preview-legend" title={legendTitle ?? label}>
          <span className="num">{rampLabels[0]}</span><i style={{ background: ramp }} /><span className="num">{rampLabels[1]}</span>
        </div>
      )}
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
