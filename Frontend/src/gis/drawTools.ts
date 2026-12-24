/** Geometry helpers for drawing and editing on the map: snapping, constraints, shapes, transforms, readouts.
 *  Pure functions over lng/lat with a map-like projector, so they are easy to reason about and test. */
export type LngLat = [number, number];
export type Px = { x: number; y: number };
export type Projector = { project: (ll: LngLat) => Px; unproject: (p: [number, number]) => { lng: number; lat: number } };
export type DrawShape = "polygon" | "rectangle" | "circle" | "freehand";
export type SnapKind = "vertex" | "edge" | "close";
export type Snap = { ll: LngLat; kind: SnapKind };

const SNAP_TOL_PX = 10;
const R = 6378137;

const ll = (p: { lng: number; lat: number }): LngLat => [p.lng, p.lat];

export function distanceM(a: LngLat, b: LngLat): number {
  const toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthM(pts: LngLat[], closed = false): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += distanceM(pts[i - 1], pts[i]);
  if (closed && pts.length > 2) s += distanceM(pts[pts.length - 1], pts[0]);
  return s;
}

export function fmtLen(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
}

/** Rings of a field geometry (Polygon or MultiPolygon), closing vertex included. */
function ringsOf(g: GeoJSON.Geometry): number[][][] {
  if (g.type === "Polygon") return g.coordinates;
  if (g.type === "MultiPolygon") return g.coordinates.flat();
  return [];
}

/** Nearest snap target within `tol` pixels: the drawing's first vertex (closes it), then any vertex, then any edge. */
export function snapPoint(at: Px, proj: Projector, geoms: GeoJSON.Geometry[], opts: { first?: LngLat | null; extra?: LngLat[]; tol?: number } = {}): Snap | null {
  const tol = opts.tol ?? SNAP_TOL_PX;
  const d2 = (p: Px) => (p.x - at.x) ** 2 + (p.y - at.y) ** 2;
  if (opts.first) {
    const f = proj.project(opts.first);
    if (d2(f) <= tol * tol) return { ll: opts.first, kind: "close" };
  }
  let best: { d: number; ll: LngLat } | null = null;
  const tryV = (c: LngLat) => {
    const d = d2(proj.project(c));
    if (d <= tol * tol && (!best || d < best.d)) best = { d, ll: c };
  };
  for (const c of opts.extra ?? []) tryV(c);
  const rings = geoms.flatMap(ringsOf);
  for (const ring of rings) for (const c of ring) tryV(c as LngLat);
  if (best) return { ll: (best as { ll: LngLat }).ll, kind: "vertex" };
  let edge: { d: number; px: Px } | null = null;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const a = proj.project(ring[i - 1] as LngLat), b = proj.project(ring[i] as LngLat);
      const vx = b.x - a.x, vy = b.y - a.y, len2 = vx * vx + vy * vy;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, ((at.x - a.x) * vx + (at.y - a.y) * vy) / len2));
      const p = { x: a.x + t * vx, y: a.y + t * vy };
      const d = d2(p);
      if (d <= tol * tol && (!edge || d < edge.d)) edge = { d, px: p };
    }
  }
  if (edge) { const e = edge as { px: Px }; return { ll: ll(proj.unproject([e.px.x, e.px.y])), kind: "edge" }; }
  return null;
}

/** Shift: the segment from `from` keeps its length but turns to the nearest 45° step (screen space). */
export function constrain45(from: LngLat, to: Px, proj: Projector): LngLat {
  const a = proj.project(from);
  const dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
  const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return ll(proj.unproject([a.x + Math.cos(ang) * len, a.y + Math.sin(ang) * len]));
}

/** Axis-aligned (screen) rectangle from two corners; `square` with Shift. Returns the 4 corners. */
export function rectangle(a: LngLat, b: LngLat, proj: Projector, square = false): LngLat[] {
  const p = proj.project(a);
  let q = proj.project(b);
  if (square) {
    const s = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y));
    q = { x: p.x + Math.sign(q.x - p.x || 1) * s, y: p.y + Math.sign(q.y - p.y || 1) * s };
  }
  return [[p.x, p.y], [q.x, p.y], [q.x, q.y], [p.x, q.y]].map(([x, y]) => ll(proj.unproject([x, y])));
}

/** A circle as a 64-sided polygon around `c` with radius in metres. */
export function circle(c: LngLat, radiusM: number, n = 64): LngLat[] {
  const lat = c[1] * Math.PI / 180;
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    out.push([c[0] + (radiusM * Math.cos(t)) / (R * Math.cos(lat)) * 180 / Math.PI, c[1] + (radiusM * Math.sin(t)) / R * 180 / Math.PI]);
  }
  return out;
}

/** Douglas–Peucker in screen pixels: a freehand trace becomes a clean boundary. */
export function simplify(pts: LngLat[], proj: Projector, tolPx = 2.5): LngLat[] {
  if (pts.length < 4) return pts;
  const px = pts.map((p) => proj.project(p));
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = px[s], b = px[e];
    const vx = b.x - a.x, vy = b.y - a.y, len = Math.hypot(vx, vy);
    let far = -1, fd = 0;
    for (let i = s + 1; i < e; i++) {
      // a loop that ends where it began (a freehand ring) has no chord: measure from the start point instead
      const d = len < 1e-9 ? Math.hypot(px[i].x - a.x, px[i].y - a.y) : Math.abs(vy * (px[i].x - a.x) - vx * (px[i].y - a.y)) / len;
      if (d > fd) { fd = d; far = i; }
    }
    if (far > 0 && fd > tolPx) { keep[far] = 1; stack.push([s, far], [far, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Consecutive duplicates removed (a double-click adds the same corner twice). */
export function dedupe(pts: LngLat[]): LngLat[] {
  return pts.filter((p, i) => i === 0 || Math.abs(p[0] - pts[i - 1][0]) > 1e-10 || Math.abs(p[1] - pts[i - 1][1]) > 1e-10);
}

// ---- whole-shape transforms (local metric frame around a pivot; exact enough at field scale)
type Rings = number[][][][];

export function centroidOf(rings: Rings): LngLat {
  let x = 0, y = 0, n = 0;
  for (const poly of rings) for (const c of poly[0]) { x += c[0]; y += c[1]; n++; }
  return n ? [x / n, y / n] : [0, 0];
}

function mapCoords(rings: Rings, f: (c: number[]) => number[]): Rings {
  return rings.map((poly) => poly.map((ring) => ring.map(f)));
}

export function translate(rings: Rings, dLng: number, dLat: number): Rings {
  return mapCoords(rings, ([x, y]) => [x + dLng, y + dLat]);
}

/** Rotate clockwise by `deg` (as on a compass) around `pivot`. */
export function rotate(rings: Rings, deg: number, pivot: LngLat): Rings {
  const k = Math.cos(pivot[1] * Math.PI / 180), t = -deg * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
  return mapCoords(rings, ([x, y]) => {
    const dx = (x - pivot[0]) * k, dy = y - pivot[1];
    return [pivot[0] + (dx * cs - dy * sn) / k, pivot[1] + dx * sn + dy * cs];
  });
}

export function scale(rings: Rings, factor: number, pivot: LngLat): Rings {
  return mapCoords(rings, ([x, y]) => [pivot[0] + (x - pivot[0]) * factor, pivot[1] + (y - pivot[1]) * factor]);
}

/** A boundary drawn as a circle (a regular ring of 16+ points, all the same distance from their centre), or null. */
export function asCircle(ring: LngLat[]): { c: LngLat; r: number; n: number } | null {
  const n = ring.length;
  if (n < 16) return null;
  const c: LngLat = [ring.reduce((a, p) => a + p[0], 0) / n, ring.reduce((a, p) => a + p[1], 0) / n];
  const d = ring.map((p) => distanceM(c, p));
  const mean = d.reduce((a, b) => a + b, 0) / n;
  if (!(mean > 0) || (Math.max(...d) - Math.min(...d)) / mean > 0.03) return null;
  return { c, r: mean, n };
}

/** Quick equirectangular-projection shoelace estimate — good enough for a live preview (server recomputes the authoritative geodesic area on save). */
export function geodesicAreaHa(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  const lat0 = (ring.reduce((s, c) => s + c[1], 0) / ring.length) * (Math.PI / 180);
  const pts = ring.map(([lon, lat]) => [(lon * Math.PI / 180) * 6378137 * Math.cos(lat0), (lat * Math.PI / 180) * 6378137]);
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2 / 10000;
}

