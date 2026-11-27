import { currentLang } from "./i18n";

// one Intl formatter per option set: building one per call was a tenth of a second on a two-year chart
const nf = new Map<string, Intl.NumberFormat>(), df = new Map<string, Intl.DateTimeFormat>();
const nfmt = (d: number) => { let f = nf.get(String(d)); if (!f) nf.set(String(d), (f = new Intl.NumberFormat(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }))); return f; };
// dates follow the app's language (not the browser's): Arabic month names with Latin digits, like the rest of the app
const dfmt = (o: Intl.DateTimeFormatOptions) => { const loc = currentLang() === "ar" ? "ar-u-nu-latn" : undefined; const k = `${loc}|${JSON.stringify(o)}`; let f = df.get(k); if (!f) df.set(k, (f = new Intl.DateTimeFormat(loc, o))); return f; };
export const ha = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${nfmt(d).format(v)} ${currentLang() === "ar" ? "هكتار" : "ha"}`);
export const num = (v: number | null | undefined, d = 2) => (v == null ? "—" : nfmt(d).format(v));
export const money = (cents: number, currency = "USD") => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
export const date = (s: string | null | undefined) => (s ? dfmt({ day: "numeric", month: "short", year: "numeric" }).format(new Date(s.length === 10 ? `${s}T00:00:00` : s)) : "—");
export const dateShort = (s: string) => dfmt({ day: "numeric", month: "short" }).format(new Date(`${s}T00:00:00`));
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86400000));
export const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** SVG path for a field thumbnail, normalized into a size×size box. */
export function thumbPath(geom: GeoJSON.MultiPolygon, size = 44, pad = 4): string {
  const pts = geom.coordinates.flat(2) as number[][];
  const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * k), ys = pts.map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const s = (size - pad * 2) / Math.max(maxx - minx, maxy - miny, 1e-9);
  const ox = pad + (size - pad * 2 - (maxx - minx) * s) / 2, oy = pad + (size - pad * 2 - (maxy - miny) * s) / 2;
  return geom.coordinates.map((poly) => poly.map((ring) => "M" + ring.map((p) => `${(ox + (p[0] * k - minx) * s).toFixed(1)},${(oy + (maxy - p[1]) * s).toFixed(1)}`).join("L") + "Z").join("")).join("");
}

export function ndviColor(v: number | null | undefined): string {
  if (v == null) return "#C3CAD4";
  const stops = ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"];
  const t = Math.max(0, Math.min(0.999, v / 0.9));
  return stops[Math.floor(t * stops.length)];
}
/** Text colour that stays readable on ndviColor(v): white on the deep reds and greens, ink elsewhere. */
export function ndviInk(v: number | null | undefined): string {
  if (v == null) return "#0E1210";
  const i = Math.floor(Math.max(0, Math.min(0.999, v / 0.9)) * 10);
  return i <= 1 || i >= 8 ? "#FFFFFF" : "#0E1210";
}
export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
/** "5 min ago", "3 h ago", "2 days ago" (Arabic through the translator patterns) */
export const relTime = (s: string | null | undefined) => {
  if (!s) return "—";
  const m = Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};
