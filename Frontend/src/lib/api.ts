// Typed REST client with token refresh, tenant header and platform tagging.
// `let`: a live binding — when the computer's tunnel address changes mid-session the app finds the new one and every
// importer sees it (see rediscover below)
export let API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || (typeof window !== "undefined" ? (window as { __AGS_API__?: string }).__AGS_API__ : undefined) || "").replace(/\/$/, "");
const KEY = "ags.session";

export type Session = { access_token: string; refresh_token: string; org_id?: string };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body?: unknown) {
    super(message);
  }
}

// "Remember me": the session is kept in localStorage (survives closing the browser) or, unticked, in sessionStorage
// (gone when the browser closes). Token refreshes stay in whichever store the sign-in chose.
let remember = true;
let session: Session | null = (() => {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept) return JSON.parse(kept);
    const tab = sessionStorage.getItem(KEY);
    if (tab) { remember = false; return JSON.parse(tab); }
  } catch { /* storage unavailable */ }
  return null;
})();
const listeners = new Set<() => void>();

export function getSession() { return session; }
export function setSession(s: Session | null, keep?: boolean) {
  session = s;
  if (keep !== undefined) remember = keep;
  try {
    localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
    if (s) (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s));
  } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}
export function onSession(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function setOrg(orgId: string) { if (session) setSession({ ...session, org_id: orgId }); }

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  if (!session?.refresh_token) return false;
  refreshing ??= (async () => {
    try {
      const r = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Client-Platform": "web" },
        body: JSON.stringify({ refresh_token: session!.refresh_token }),
      });
      if (!r.ok) { setSession(null); return false; }
      const t = await r.json();
      setSession({ ...session!, access_token: t.access_token, refresh_token: t.refresh_token });
      return true;
    } finally { setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}

export function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { "X-Client-Platform": "web" };
  if (session?.access_token) h.Authorization = `Bearer ${session.access_token}`;
  if (session?.org_id) h["X-Org-Id"] = session.org_id;
  return h;
}

type Opts = { method?: string; body?: unknown; form?: FormData; raw?: boolean; signal?: AbortSignal };

/** Identical GETs in flight at the same moment (several panels opening one field) share one request. */
const inflight = new Map<string, Promise<unknown>>();

export function api<T = unknown>(path: string, opts: Opts = {}, retry = true): Promise<T> {
  const plainGet = !opts.method && opts.body === undefined && !opts.form && !opts.raw && !opts.signal;
  if (!plainGet) {
    // a change (create / save / delete): reads already in flight describe the old state — never hand them out again
    inflight.clear();
    return request<T>(path, opts, retry).finally(() => inflight.clear());
  }
  const key = `${session?.org_id ?? ""}|${path}`;
  const hit = inflight.get(key);
  if (hit) return hit.then((v) => (v && typeof v === "object" && !(v instanceof Blob) ? structuredClone(v) : v)) as Promise<T>; // own copy: callers may sort / edit
  const p = request<T>(path, opts, retry).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

let finding: Promise<boolean> | null = null;
/** Only where the app found its server by announcement (GitHub Pages): look again; true when the address changed. */
function rediscover(): Promise<boolean> {
  if (import.meta.env.VITE_API_URL || typeof window === "undefined" || !(window as { __AGS_API__?: string }).__AGS_API__) return Promise.resolve(false);
  finding ??= import("./discover").then(async (d) => {
    const before = API_BASE;
    if (!(await d.discoverApi())) return false;
    API_BASE = ((window as { __AGS_API__?: string }).__AGS_API__ ?? "").replace(/\/$/, "");
    return API_BASE !== before;
  }).catch(() => false).finally(() => { setTimeout(() => { finding = null; }, 5_000); });
  return finding;
}

async function request<T = unknown>(path: string, opts: Opts = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = authHeaders();
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.body); }
  const signal = opts.signal ?? AbortSignal.timeout(25_000);
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(`${API_BASE}/api/v1${path}`, { method: opts.method ?? (body ? "POST" : "GET"), headers, body, signal });
    } catch (e) {
      // the server moved (a new tunnel address on the computer): find where it is now and send the request once more
      if (attempt === 0 && !(e instanceof DOMException && e.name === "TimeoutError") && await rediscover()) continue;
      const msg = e instanceof DOMException && e.name === "TimeoutError"
        ? "The server is not responding. Open AgroSyntra again, then try again."
        : "Cannot reach the AgroSyntra server. Open AgroSyntra again, then try again.";
      throw new ApiError(0, "network_error", msg);
    }
    // the API is still starting (the web app starts it): the request never reached it, so waiting and resending is safe
    if (res.status !== 503 || attempt >= 12 || signal.aborted) break;
    const offline = await res.clone().json().then((p) => p?.detail?.code === "api_offline", () => false);
    if (!offline) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (res.status === 401 && retry && session?.refresh_token && !path.startsWith("/auth/")) {
    if (await refresh()) return request<T>(path, opts, false);
  }
  if (!res.ok) {
    let payload: any = null;
    try { payload = await res.json(); } catch { /* not json */ }
    const d = payload?.detail;
    const msg = typeof d === "string" ? d : d?.message ?? res.statusText;
    throw new ApiError(res.status, d?.code ?? "error", msg, payload);
  }
  if (opts.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get("content-type") ?? "";
  return (ct.includes("json") ? res.json() : res.blob()) as Promise<T>;
}

export async function download(path: string, filename: string) {
  const blob = await api<Blob>(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ImageCacheEntry = { promise: Promise<string>; refs: number };
const imageUrlCache = new Map<string, ImageCacheEntry>();

/**
 * Fetch an authenticated image and return an object URL (for <img> and MapLibre image sources).
 * The object URL is shared/cached by path: every caller for the same path gets the SAME blob
 * URL. Callers MUST pair this with `releaseImageUrl(path)` in their cleanup instead of calling
 * `URL.revokeObjectURL` themselves — revoking the shared URL directly would break every other
 * consumer still displaying it (this previously caused imagery to randomly go blank when
 * switching tabs/layers while another view held the same observation image).
 */
export async function imageUrl(path: string): Promise<string> {
  const key = path.replace(/^\/api\/v1/, "");
  let entry = imageUrlCache.get(key);
  if (!entry) {
    const promise = api<Blob>(key).then((blob) => URL.createObjectURL(blob));
    entry = { promise, refs: 0 };
    imageUrlCache.set(key, entry);
    promise.catch(() => { imageUrlCache.delete(key); });
  }
  entry.refs += 1;
  return entry.promise;
}

/** Release a reference obtained from `imageUrl(path)`. Revokes the underlying object URL once
 *  no other caller still holds it, so the image stays valid for whoever else is using it. */
export function releaseImageUrl(path: string) {
  const key = path.replace(/^\/api\/v1/, "");
  const entry = imageUrlCache.get(key);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    imageUrlCache.delete(key);
    entry.promise.then((u) => URL.revokeObjectURL(u)).catch(() => { /* never resolved */ });
  }
}

// ---------------------------------------------------------------- types
export type Membership = { org_id: string; org_name: string; role: string; permissions: string[]; /** the plan's code and what it includes ("*": everything) */ plan?: string | null; features?: string[] };
export type Me = { user: { id: string; email: string; full_name: string; locale: string; is_superadmin: boolean; created_at: string; email_verified_at: string | null; platform_role?: string | null; two_factor?: boolean }; memberships: Membership[] };
export type Crop = { id: string; season_id: string; crop: string; variety: string; sowing_date: string | null; harvest_date: string | null; expected_yield_t_ha: number | null; actual_yield_t_ha: number | null; /** later crops of the same season (double cropping) */ extra?: { crop: string; variety?: string; sowing_date?: string | null; harvest_date?: string | null }[] };
export type FieldStatus = "active" | "fallow" | "archived";
export type FieldT = {
  /** permanent Location ID in the organization (LOC-0042): the key linking the map feature to all its records */
  id: string; location_id?: string | null; name: string; farm_id: string | null; group_id: string | null; area_ha: number; notes: string;
  geometry: GeoJSON.MultiPolygon; centroid: [number, number]; bbox: [number, number, number, number]; crops: Crop[];
  latest_ndvi: number | null; latest_ndvi_date: string | null; created_at: string; status: FieldStatus;
  irrigation: string; soil_type: string; is_favorite: boolean; geom_updated_at: string | null;
  /** Map style set from the field's options menu; empty = default look. */
  display?: FieldDisplay;
};
export type FieldDisplay = { color?: string; opacity?: number; outline?: string; width?: number };
export type FieldGroup = { id: string; name: string; color: string };
export type Season = { id: string; name: string; start_date: string; end_date: string };
export type Farm = { id: string; name: string; description: string };
export type Scene = { id: string; date: string; datetime: string; cloud_cover: number | null; mgrs_tile: string; thumbnail: string | null };
export type Corners = [[number, number], [number, number], [number, number], [number, number]];
export type Observation = { id: string; scene_id: string; date: string; index: string; mean: number | null; median: number | null; std: number | null; p10: number | null; p90: number | null; min: number | null; max: number | null; valid_fraction: number; class_shares?: number[] | null; cloud_cover: number | null; corners: Corners | null; image_url: string | null; contrast_url?: string | null; range?: [number, number]; range_contrast?: [number, number] | null };
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type Job = { id: string; kind: string; status: JobStatus; progress: number; params: any; result: any; error: string | null; cancel_requested?: boolean };
export type SceneCandidate = { id: string; date: string; cloud_cover: number | null; thumbnail?: string | null; mean_ndvi?: number; mean_index?: number; status?: "used" | "skipped"; reason?: string; season?: number };
export type ZoneRow = {
  id: string; zone_class: number; area_ha: number; mean_value: number | null; homogeneity_pct: number | null;
  stable_pct: number | null; pct: number | null; rel_pct: number | null; name?: string;
};
export type ZoneMapT = {
  id: string; field_id: string; name: string; source: "productivity" | "vegetation" | "sampling" | "custom" | "manual" | string;
  method: string; n_zones: number; scenes: SceneCandidate[]; corners: Corners | null; image_url: string | null; created_at: string;
  zones: ZoneRow[]; params: Record<string, any>; algorithm_version: string; class_names: string[] | null;
  /** pixel grid of zones, stable parts and seasons (newer, unedited maps) */
  grid_url?: string | null;
  parent_id: string | null; version: number; total_area_ha: number; stale?: boolean;
  stats: {
    count?: number; avg_ha?: number; min_ha?: number; max_ha?: number; field_area_ha?: number; valid_pct?: number;
    stable_pct?: number | null; seasons_used?: number; seasons_available?: number; scenes_used?: number; breaks?: number[];
    candidates?: SceneCandidate[];
  };
  geojson?: GeoJSON.FeatureCollection;
};
export const RATE_UNITS = ["seeds/ha", "kg/ha", "t/ha", "l/ha", "ml/ha", "g/ha", "units/ha", "plants/ha", "mm", "m3/ha"] as const;
export type Product = {
  name: string; unit: string; standard_rate: number; rates: Record<string, number>;
  min_rate?: number | null; max_rate?: number | null; price_per_unit?: number | null; currency?: string; notes?: string;
};
export type TrialConfig = { enabled: boolean; direction_deg: number; orientation: "parallel" | "perpendicular"; n_strips: number; control_width_m: number };
export type RxZoneLine = { zone_class: number; role: "zone" | "control"; area_ha: number; rate: number; quantity: number; cost?: number };
export type RxProductSummary = {
  name: string; unit: string; quantity_unit: string; total: number; flat_rate_total: number; difference: number; difference_pct: number;
  avg_rate: number; per_zone: RxZoneLine[]; price_per_unit?: number; currency?: string; cost?: number; flat_cost?: number; saving?: number;
};
export type RxSummary = {
  area_ha: number; field_area_ha: number | null; coverage_pct: number | null; products: RxProductSummary[];
  errors: string[]; warnings: string[]; valid: boolean; trial: boolean; total_cost?: number; currency?: string;
};
export type Prescription = {
  id: string; field_id: string; zone_map_id: string; name: string; kind: string; products: Product[]; summary: RxSummary;
  application_date: string | null; created_at: string; updated_at?: string | null; geojson?: GeoJSON.FeatureCollection;
  trial?: TrialConfig | null; trial_geojson?: GeoJSON.FeatureCollection | null; zone_notes: Record<string, string>; notes: string;
};
export type SamplePointT = { id: string; number: number; zone_class: number | null; lon: number; lat: number; status: string; results: Record<string, number | string>; depth_cm: number | null };
export type SamplingPlanT = { id: string; field_id: string; zone_map_id: string | null; name: string; strategy: string; params: any; status: string; point_count: number; collected: number; created_at: string; points?: SamplePointT[]; recommendations?: Rec[]; zone_averages?: Record<string, Record<string, number>> };
export type Rec = { severity: "critical" | "warning" | "info"; topic: string; message: string; date?: string };
export type Operation = { id: string; field_id: string; season_id: string | null; prescription_id: string | null; kind: string; status: string; planned_date: string | null; completed_date: string | null; area_ha: number | null; inputs: { product: string; rate: number; unit: string }[]; cost: number | null; currency: string; notes: string; created_at: string };
export type Note = {
  id: string; field_id: string | null; lon: number; lat: number; color: string; category: string; subcategory: string; text: string; photos: string[];
  created_at: string; observed_at?: string | null; status: "open" | "resolved"; resolved_at?: string | null; severity?: number | null; client_id?: string | null;
  author_name?: string; field_name?: string;
  /** Local only: queued on this device, not yet on the server. */
  pending?: boolean;
};
export type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[]; is_public: boolean; is_active: boolean; sort_order: number };
export type Invoice = { id: string; org_id: string; number: string; status: string; kind: string; currency: string; subtotal_cents: number; tax_cents: number; total_cents: number; lines: { description: string; quantity: number; unit_cents: number; amount_cents: number }[]; meta: any; due_at: string | null; paid_at: string | null; created_at: string; org_name?: string };
export type CreditTxn = { id: string; kind: string; amount: number; balance_after: number; action: string | null; reference: string | null; note: string; created_at: string };
export type CreditPack = { id: string; name: string; credits: number; price_cents: number; currency: string; is_active: boolean };
export type Subscription = { id: string; plan_id: string; status: string; interval: string; current_period_start: string; current_period_end: string; auto_renew: boolean; cancel_at_period_end: boolean; pending_plan_id: string | null; payment_method: string };
