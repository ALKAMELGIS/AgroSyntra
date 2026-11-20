import maplibregl from "@/gis/maplibre";
import { useEffect, useRef } from "react";
import { belowTools } from "@/gis/mapStyle";
import { API_BASE } from "@/lib/api";
import { type GisLayer, type GisSymbol, loadData, useGisLayers } from "./store";

/**
 * Draws the organisation's GIS layers on a MapLibre map, each with its own style, order, visibility and filter:
 * polygons as fill + outline, lines, points as the chosen symbol, optional labels, and service maps (WMS / WMTS /
 * ArcGIS map image) as raster tiles through the API. Clicking a feature shows its attributes.
 */
const ids = (id: string) => ({ src: `gis-${id}`, fill: `gis-${id}-fill`, line: `gis-${id}-line`, pt: `gis-${id}-pt`, label: `gis-${id}-label`, raster: `gis-${id}-raster` });
const all = (id: string) => Object.values(ids(id)).filter((x) => x !== `gis-${id}`);

export function GisLayersOnMap({ map }: { map: maplibregl.Map | null }) {
  const { layers, data } = useGisLayers();
  const known = useRef(new Set<string>());
  const clickBound = useRef(new Set<string>());
  const schemaRef = useRef<Record<string, GisLayer>>({});
  schemaRef.current = Object.fromEntries((layers ?? []).map((l) => [l.id, l]));

  // symbols are drawn on demand: "gis-sym-<shape>-<hex>"
  useEffect(() => {
    if (!map) return;
    const onMissing = (e: { id: string }) => {
      const m = /^gis-sym-(\w+)-([0-9a-fA-F]{6})$/.exec(e.id);
      if (!m || map.hasImage(e.id)) return;
      map.addImage(e.id, symbolImage(m[1] as GisSymbol, `#${m[2]}`), { pixelRatio: 2 });
    };
    map.on("styleimagemissing", onMissing);
    return () => { map.off("styleimagemissing", onMissing); };
  }, [map]);

  useEffect(() => {
    if (!map || !layers) return;
    const apply = () => {
      if (!map.isStyleLoaded() && !map.getStyle()) return;
      const want = new Set(layers.filter((l) => l.kind !== "table").map((l) => l.id));
      for (const id of [...known.current]) {
        if (want.has(id)) continue;
        for (const lid of all(id)) if (map.getLayer(lid)) map.removeLayer(lid);
        if (map.getSource(`gis-${id}`)) map.removeSource(`gis-${id}`);
        known.current.delete(id);
      }
      // bottom of the list first, each moved to the top: the panel's order is the map's order
      for (const l of [...layers].reverse()) {
        if (l.kind === "table") continue;
        if (l.visible) void loadData(l);
        draw(map, l, data[l.id]);
        known.current.add(l.id);
        if (l.kind === "vector" && !clickBound.current.has(l.id)) {
          clickBound.current.add(l.id);
          for (const lid of [ids(l.id).fill, ids(l.id).line, ids(l.id).pt]) {
            map.on("click", lid, (e) => {
              const f = e.features?.[0];
              const ly = schemaRef.current[l.id];
              if (!f || !ly) return;
              new maplibregl.Popup({ closeButton: true, maxWidth: "320px", className: "gis-popup" }).setLngLat(e.lngLat).setHTML(popupHtml(ly, f.properties ?? {})).addTo(map);
            });
            map.on("mouseenter", lid, () => { map.getCanvas().style.cursor = "pointer"; });
            map.on("mouseleave", lid, () => { map.getCanvas().style.cursor = ""; });
          }
        }
      }
    };
    apply();
    map.on("style.load", apply); // a new basemap style drops every layer: draw them again
    return () => { map.off("style.load", apply); };
  }, [map, layers, data]);

  return null;
}

function draw(map: maplibregl.Map, l: GisLayer, fc: GeoJSON.FeatureCollection | undefined) {
  const k = ids(l.id);
  const vis = l.visible ? "visible" : "none";
  const s = l.style ?? ({} as GisLayer["style"]);
  const color = s.color || "#2E90FA";
  const op = s.opacity ?? 1;
  if (l.kind === "raster") {
    // a saved Sentinel-2 layer: 10 m data, drawn from z10 to z15 and enlarged by the map beyond (as on the main map)
    const s2 = l.source_type === "sentinel2";
    if (!map.getSource(k.src) && l.tiles) map.addSource(k.src, { type: "raster", tiles: [`${API_BASE}${l.tiles}`], tileSize: 256,
      ...(s2 ? { minzoom: 10, maxzoom: 15, ...(l.bbox ? { bounds: l.bbox as [number, number, number, number] } : {}) } : {}) });
    if (!map.getLayer(k.raster)) map.addLayer({ id: k.raster, type: "raster", source: k.src, paint: { "raster-opacity": op } }, belowTools(map));
    map.setPaintProperty(k.raster, "raster-opacity", op);
    map.setLayoutProperty(k.raster, "visibility", vis);
    map.moveLayer(k.raster, belowTools(map)); // above the fields, below the drawing tools
    return;
  }
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  const src = map.getSource(k.src) as maplibregl.GeoJSONSource | undefined;
  if (!src) map.addSource(k.src, { type: "geojson", data: fc ?? empty });
  else if (fc && (src as unknown as { _agsData?: unknown })._agsData !== fc) src.setData(fc);
  const s2 = map.getSource(k.src) as unknown as { _agsData?: unknown };
  if (fc) s2._agsData = fc;
  const poly: maplibregl.FilterSpecification = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false];
  const lines: maplibregl.FilterSpecification = ["match", ["geometry-type"], ["LineString", "MultiLineString", "Polygon", "MultiPolygon"], true, false];
  const pts: maplibregl.FilterSpecification = ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false];
  if (!map.getLayer(k.fill)) map.addLayer({ id: k.fill, type: "fill", source: k.src, filter: poly, paint: {} }, belowTools(map));
  if (!map.getLayer(k.line)) map.addLayer({ id: k.line, type: "line", source: k.src, filter: lines, layout: { "line-join": "round", "line-cap": "round" }, paint: {} }, belowTools(map));
  if (!map.getLayer(k.pt)) map.addLayer({ id: k.pt, type: "symbol", source: k.src, filter: pts, layout: { "icon-allow-overlap": true, "icon-ignore-placement": true } }, belowTools(map));
  if (!map.getLayer(k.label)) map.addLayer({ id: k.label, type: "symbol", source: k.src, layout: { "text-size": 12, "text-offset": [0, 1.2], "text-anchor": "top", "text-optional": true },
    paint: { "text-color": "#fff", "text-halo-color": "rgba(0,0,0,.75)", "text-halo-width": 1.4 } }, belowTools(map));
  // a feature that carries its own colour (soil sampling zones, prescription zones) keeps it
  map.setPaintProperty(k.fill, "fill-color", ["to-color", ["get", "color"], color]);
  map.setPaintProperty(k.fill, "fill-opacity", (s.fill_opacity ?? 0.28) * op);
  map.setPaintProperty(k.line, "line-color", s.stroke || color);
  map.setPaintProperty(k.line, "line-width", s.width ?? 1.5);
  map.setPaintProperty(k.line, "line-opacity", op);
  map.setLayoutProperty(k.pt, "icon-image", `gis-sym-${s.symbol || "circle"}-${color.replace("#", "").slice(0, 6).padEnd(6, "0")}`);
  map.setLayoutProperty(k.pt, "icon-size", (s.size ?? 9) / 12);
  map.setPaintProperty(k.pt, "icon-opacity", op);
  map.setLayoutProperty(k.label, "text-field", s.label_field ? ["to-string", ["get", s.label_field]] : "");
  for (const lid of [k.fill, k.line, k.pt, k.label]) {
    map.setLayoutProperty(lid, "visibility", lid === k.label && !s.label_field ? "none" : vis);
    map.moveLayer(lid, belowTools(map)); // above the fields, below the drawing tools
  }
}

/** A point symbol, 24 css px drawn at 2× (the map scales it to the layer's size). */
function symbolImage(shape: GisSymbol, color: string): ImageData {
  const n = 48, c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  g.fillStyle = color;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 5;
  g.lineJoin = "round";
  const r = 17, cx = n / 2, cy = n / 2;
  g.beginPath();
  if (shape === "square") g.rect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
  else if (shape === "triangle") { g.moveTo(cx, cy - r); g.lineTo(cx + r, cy + r * 0.8); g.lineTo(cx - r, cy + r * 0.8); g.closePath(); }
  else if (shape === "diamond") { g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath(); }
  else if (shape === "star") {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
      g[i ? "lineTo" : "moveTo"](cx + rr * Math.cos(a), cy + rr * Math.sin(a));
    }
    g.closePath();
  } else if (shape === "cross") {
    const w = r * 0.42;
    g.moveTo(cx - w, cy - r); g.lineTo(cx + w, cy - r); g.lineTo(cx + w, cy - w); g.lineTo(cx + r, cy - w); g.lineTo(cx + r, cy + w);
    g.lineTo(cx + w, cy + w); g.lineTo(cx + w, cy + r); g.lineTo(cx - w, cy + r); g.lineTo(cx - w, cy + w); g.lineTo(cx - r, cy + w);
    g.lineTo(cx - r, cy - w); g.lineTo(cx - w, cy - w); g.closePath();
  } else g.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
  g.stroke();
  g.fill();
  return g.getImageData(0, 0, n, n);
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function popupHtml(l: GisLayer, p: Record<string, unknown>): string {
  const rows = l.schema.map((f) => `<tr><th>${esc(f.alias || f.name)}</th><td>${p[f.name] == null || p[f.name] === "" ? '<span class="gis-popup-null">—</span>' : esc(p[f.name])}</td></tr>`).join("");
  return `<div class="gis-popup-head"><b>${esc(l.name)}</b><span>ID ${esc(p._sid ?? "")}</span></div><div class="gis-popup-body"><table>${rows}</table></div>`;
}
