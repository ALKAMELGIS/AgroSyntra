export type FleetStatus = "working" | "moving" | "idle" | "off" | "offline" | "no_data";
export type FleetLast = {
  lon?: number; lat?: number; ts?: string; speed_kmh?: number | null; heading?: number | null; fuel_pct?: number | null; engine_hours?: number | null;
  engine_on?: boolean | null; working?: boolean | null; field_id?: string | null; field_name?: string | null; battery?: number | null;
};
export type FleetAssetT = {
  id: string; name: string; kind: string; make: string; model: string; color: string; external_id: string; connection_id: string | null; connection: string;
  implement_width_m: number | null; field_id: string | null; field_name: string | null; active: boolean; geofence: boolean; last: FleetLast; last_at: string | null; status: FleetStatus;
};
export type FleetLive = { assets: FleetAssetT[]; counts: Partial<Record<FleetStatus, number>>; server_time: string };
export type TrackT = {
  asset: FleetAssetT; from: string; to: string;
  points: { t: string; lon: number; lat: number; v: number | null; h: number | null; w: boolean | null }[];
  stats: { points: number; distance_km: number; moving_min: number; idle_min: number; max_kmh: number; avg_moving_kmh: number | null; fuel_used_pct: number | null };
  fields: { field_id: string; name: string; minutes: number; distance_km: number; covered_ha: number | null; covered_pct: number | null }[];
  coverage: GeoJSON.FeatureCollection;
};
export type ProviderT = { provider: string; label: string; kind: "push" | "pull" | "oauth"; description: string;
  fields: { key: string; label: string; secret: boolean; required: boolean; placeholder: string }[] };
export type ConnectionT = {
  id: string; provider: string; provider_label: string; kind: string; name: string; status: "active" | "needs_auth" | "error" | "disabled";
  config: Record<string, string>; secrets_set: string[]; authorized: boolean; last_sync_at: string | null; last_error: string | null; assets: number;
  ingest_url: string | null; osmand_url: string | null; can_import_field_data: boolean; field_data_at: string | null; managed?: boolean;
};

export const STATUS_LABEL: Record<FleetStatus, string> = {
  working: "Working", moving: "Moving", idle: "Idle", off: "Engine off", offline: "Offline", no_data: "No data yet",
};
export const STATUS_COLOR: Record<FleetStatus, string> = {
  working: "#12B76A", moving: "#2E90FA", idle: "#F79009", off: "#98A2B3", offline: "#475467", no_data: "#D0D5DD",
};
export const KINDS: [string, string][] = [["tractor", "Tractor"], ["sprayer", "Sprayer"], ["combine", "Combine"], ["truck", "Truck"], ["pickup", "Pickup"],
  ["drone", "Drone"], ["worker", "Worker (phone)"], ["implement", "Implement"], ["other", "Other"]];

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** Track → line segments carrying speed / working flag for the map colouring. */
export function trackSegments(t: TrackT | null, upto?: number): GeoJSON.FeatureCollection {
  const pts = t?.points ?? [];
  const n = upto == null ? pts.length : Math.min(pts.length, upto + 1);
  const feats: GeoJSON.Feature[] = [];
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1], b = pts[i];
    const dt = (new Date(b.t).getTime() - new Date(a.t).getTime()) / 1000;
    if (dt > 600 || dt <= 0) continue; // gap
    const dy = (b.lat - a.lat) * 111_320, dx = (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    const kmh = (Math.hypot(dx, dy) / dt) * 3.6;
    if (kmh > 160 || (kmh > 60 && kmh > 2.5 * (b.v ?? kmh) + 20)) continue; // GPS jump: don't draw a line across the map
    feats.push({ type: "Feature", properties: { v: b.v, w: b.w }, geometry: { type: "LineString", coordinates: [[a.lon, a.lat], [b.lon, b.lat]] } });
  }
  return { type: "FeatureCollection", features: feats };
}
