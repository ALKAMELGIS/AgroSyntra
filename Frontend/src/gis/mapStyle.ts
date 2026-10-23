import type { StyleSpecification } from "maplibre-gl";

export const BASEMAP_URL = (import.meta.env.VITE_BASEMAP_URL as string | undefined)
  || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const BASEMAP_ATTRIBUTION = (import.meta.env.VITE_BASEMAP_ATTRIBUTION as string | undefined)
  || "Imagery © Esri, Maxar, Earthstar Geographics";

export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
    sources: { sat: { type: "raster", tiles: [BASEMAP_URL], tileSize: 256, maxzoom: 19, attribution: BASEMAP_ATTRIBUTION } },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#0A1628" } },
      { id: "sat", type: "raster", source: "sat", paint: { "raster-saturation": -0.15, "raster-brightness-max": 0.9 } },
    ],
  };
}

export const ZONE_COLORS = ["#E9D8A6", "#C9D77E", "#8CC46B", "#4FA65F", "#1F7A4D", "#0B4F35", "#06331F"];

export function zoneColorExpr(n: number): any {
  const colors = n <= 3 ? [ZONE_COLORS[0], ZONE_COLORS[3], ZONE_COLORS[5]] : ZONE_COLORS.slice(0, n);
  const expr: any[] = ["match", ["get", "zone"]];
  colors.forEach((c, i) => expr.push(i + 1, c));
  expr.push("#888");
  return expr;
}

export function zoneColor(cls: number, n: number) {
  const colors = n <= 3 ? [ZONE_COLORS[0], ZONE_COLORS[3], ZONE_COLORS[5]] : ZONE_COLORS.slice(0, n);
  return colors[cls - 1] ?? "#888";
}
