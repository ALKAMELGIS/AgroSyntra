/** Client-side preview of an on-farm strip-trial design: alternating control/treatment bands cut
 * across a field at a chosen equipment-pass angle. This mirrors the authoritative server-side
 * generator (`app/services/geo.py::generate_trial_strips`) closely enough for a live editor preview —
 * same rotate -> slice -> clip -> un-rotate approach, but projected with a quick local equirectangular
 * frame (consistent with the existing `geodesicAreaHa` estimate in GisMap.tsx) instead of true UTM, and
 * clipped with a plain Sutherland-Hodgman polygon clip (works for a concave field against our convex,
 * axis-aligned band rectangle) instead of a full geometry library. The backend recomputes the
 * authoritative geometry on save; this is only for immediate visual + area feedback while editing.
 * Holes in the field boundary are ignored here (a field is practically always a simple polygon). */

type Pt = [number, number];
type Role = "control" | "treatment";

const EARTH_R = 6378137;

function exteriorRings(mp: GeoJSON.MultiPolygon): Pt[][] {
  return mp.coordinates.map((poly) => poly[0] as Pt[]);
}

function toLocal(lon: number, lat: number, lat0Rad: number): Pt {
  return [lon * (Math.PI / 180) * EARTH_R * Math.cos(lat0Rad), lat * (Math.PI / 180) * EARTH_R];
}
function toLonLat(x: number, y: number, lat0Rad: number): Pt {
  return [(x / (EARTH_R * Math.cos(lat0Rad))) * (180 / Math.PI), (y / EARTH_R) * (180 / Math.PI)];
}

function rotate([x, y]: Pt, deg: number, [ox, oy]: Pt): Pt {
  const r = (deg * Math.PI) / 180;
  const dx = x - ox, dy = y - oy;
  const c = Math.cos(r), s = Math.sin(r);
  return [ox + dx * c - dy * s, oy + dx * s + dy * c];
}

/** Sutherland-Hodgman clip of `ring` against the half-plane `keep(p)`, cutting new vertices on `intersect`. */
function clipHalfPlane(ring: Pt[], keep: (p: Pt) => boolean, intersect: (a: Pt, b: Pt) => Pt): Pt[] {
  if (ring.length < 3) return [];
  const out: Pt[] = [];
  for (let i = 0; i < ring.length; i++) {
    const cur = ring[i];
    const prev = ring[(i - 1 + ring.length) % ring.length];
    const curIn = keep(cur), prevIn = keep(prev);
    if (curIn) {
      if (!prevIn) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersect(prev, cur));
    }
  }
  return out;
}

function clipToBand(ring: Pt[], x0: number, x1: number, y0: number, y1: number): Pt[] {
  const atX = (c: number) => (a: Pt, b: Pt): Pt => {
    const t = (c - a[0]) / (b[0] - a[0]);
    return [c, a[1] + t * (b[1] - a[1])];
  };
  const atY = (c: number) => (a: Pt, b: Pt): Pt => {
    const t = (c - a[1]) / (b[1] - a[1]);
    return [a[0] + t * (b[0] - a[0]), c];
  };
  let r = ring;
  r = clipHalfPlane(r, (p) => p[0] >= x0, atX(x0));
  r = clipHalfPlane(r, (p) => p[0] <= x1, atX(x1));
  r = clipHalfPlane(r, (p) => p[1] >= y0, atY(y0));
  r = clipHalfPlane(r, (p) => p[1] <= y1, atY(y1));
  return r;
}

function ringAreaM2(ring: Pt[]): number {
  if (ring.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export type TrialPreview = { fc: GeoJSON.FeatureCollection; areaHa: number };

export function previewTrialStrips(
  field: GeoJSON.MultiPolygon,
  directionDeg: number,
  orientation: "parallel" | "perpendicular",
  nStrips: number,
): TrialPreview {
  const empty: TrialPreview = { fc: { type: "FeatureCollection", features: [] }, areaHa: 0 };
  if (nStrips < 2 || !field.coordinates.length) return empty;

  const allLonLat = exteriorRings(field).flat();
  if (allLonLat.length < 3) return empty;
  const lat0Rad = (allLonLat.reduce((s, c) => s + c[1], 0) / allLonLat.length) * (Math.PI / 180);

  const localRings = exteriorRings(field).map((ring) => ring.map(([lon, lat]) => toLocal(lon, lat, lat0Rad)));

  const stripRunDeg = orientation === "parallel" ? directionDeg : (directionDeg + 90) % 360;
  const cutAxisDeg = (stripRunDeg + 90) % 360;
  const rotAngle = cutAxisDeg - 90;

  const allLocal = localRings.flat();
  const ox = allLocal.reduce((s, [x]) => s + x, 0) / allLocal.length;
  const oy = allLocal.reduce((s, [, y]) => s + y, 0) / allLocal.length;
  const origin: Pt = [ox, oy];

  const rotatedRings = localRings.map((ring) => ring.map((p) => rotate(p, rotAngle, origin)));
  const xs = rotatedRings.flat().map((p) => p[0]);
  const ys = rotatedRings.flat().map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs);
  const miny = Math.min(...ys), maxy = Math.max(...ys);
  const width = maxx - minx;
  if (width <= 1e-6) return empty;
  const bandW = width / nStrips;
  const pad = Math.max(maxy - miny, width) * 0.05 + 1;

  const features: GeoJSON.Feature[] = [];
  let totalAreaM2 = 0;
  for (let i = 0; i < nStrips; i++) {
    const x0 = minx + i * bandW;
    const x1 = i === nStrips - 1 ? maxx : minx + (i + 1) * bandW;
    const role: Role = i % 2 === 0 ? "control" : "treatment";
    for (const ring of rotatedRings) {
      const clipped = clipToBand(ring, x0, x1, miny - pad, maxy + pad);
      if (clipped.length < 3) continue;
      totalAreaM2 += ringAreaM2(clipped);
      const unrotated = clipped.map((p) => rotate(p, -rotAngle, origin));
      const lonLat = unrotated.map(([x, y]) => toLonLat(x, y, lat0Rad));
      lonLat.push(lonLat[0]);
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [lonLat] },
        properties: { index: i, role },
      });
    }
  }
  return { fc: { type: "FeatureCollection", features }, areaHa: totalAreaM2 / 10_000 };
}
