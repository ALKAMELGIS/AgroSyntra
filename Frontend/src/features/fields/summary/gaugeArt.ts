/**
 * Fine-line drawings inside the status gauges (viewBox 0 0 160 100, clipped to the half disc under the arc):
 * a soil profile whose water table follows the soil-water share, plants that grow with NDVI, and the sky now.
 * The VRA gauge shows the field's own zone map instead (StatusGauges).
 */
export type Part = { d: string; fill: string; stroke: string; sw: number; op: number };

const f = (n: number) => n.toFixed(1);
const P = (d: string, fill = "none", stroke = "none", sw = 0, op = 1): Part => ({ d, fill, stroke, sw, op });
export const circ = (x: number, y: number, r: number) => `M${f(x - r)} ${f(y)} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
const mix = (a: string, b: string, t: number) => {
  const h = (s: string) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16));
  const A = h(a), B = h(b);
  return `rgb(${A.map((x, i) => Math.round(x + (B[i] - x) * t)).join(",")})`;
};

const end = (t: number) => { const a = Math.PI * (1 - Math.max(0.02, Math.min(1, t))); return [80 + 66 * Math.cos(a), 90 - 66 * Math.sin(a)]; };
export const arcPath = (t: number) => { const [x, y] = end(t); return `M14 90 A66 66 0 0 1 ${f(x)} ${f(y)}`; };
export const arcDot = (t: number) => { const [x, y] = end(t); return circ(x, y, 4.5); };
export const TRACK = "M14 90 A66 66 0 0 1 146 90";
export const TICKS = "M20 90 H24 M37.6 47.6 L40.4 50.4 M80 30 V34 M122.4 47.6 L119.6 50.4 M140 90 H136";
export const HALF = "M26 90 A54 54 0 0 1 134 90 Z";

const SOIL = "#8C6B47";

/** Soil profile, three horizons, the water table at the share of water; dry soil turns pale and the seedling droops. */
export function soilArt(v: number, dry = v < 0.2): Part[] {
  const wl = 92 - 32 * Math.max(0, Math.min(1, v));
  const out = [P("M0 58 H160 V100 H0 Z", "#E2CFB3"), P("M0 72 H160 V100 H0 Z", "#D3BA97"), P("M0 86 H160 V100 H0 Z", "#C3A47D"),
    P(`M0 ${f(wl)} H160 V100 H0 Z`, "#4A90D9", "none", 0, 0.5), P(`M0 ${f(wl)} H160`, "none", "#3F7FBF", 1, 0.7)];
  if (dry) out.push(P(circ(38, 63, 0.9) + circ(52, 66, 0.8) + circ(66, 62, 0.9) + circ(98, 64, 0.8) + circ(112, 62, 0.9) + circ(124, 67, 0.8), "#A88760"));
  out.push(P("M0 58 H160", "none", SOIL, 1));
  out.push(P("M80 58 V76 M80 63 L73 70 M80 66 L87 73 M80 70 L75 77", "none", SOIL, 0.9, 0.9));
  if (dry) out.push(P("M80 58 V46", "none", "#9C9360", 1.5),
    P("M80 47 C75 48 71 52 70 57 C75 55 79 51 80 48 Z M80 46 C85 47 89 51 90 56 C85 54 81 50 80 47 Z", "#D6CB94", "#9C9360", 0.8));
  else out.push(P("M80 58 V42", "none", "#3F7A34", 1.5),
    P("M80 48 C74 46 70 41 69 35 C75 36 79 41 80 47 Z M80 45 C86 42 90 37 91 31 C85 32 81 37 80 44 Z", "#7DB46A", "#3F7A34", 0.8));
  return out;
}

/** Three plants on a bed: taller, fuller and greener as NDVI rises (0.1 bare … 0.9 dense). */
export function vigourArt(ndvi: number): Part[] {
  const v = Math.max(0, Math.min(1, (ndvi - 0.1) / 0.8));
  const fill = mix("#DCD39A", "#5FA552", v), line = mix("#A39A5A", "#2F6E2B", v), n = 1 + Math.round(3 * v), L = 6 + 5 * v;
  const out = [P("M0 84 H160 V100 H0 Z", "#E2CFB3"), P("M0 84 H160", "none", SOIL, 1)];
  for (const [x, k] of [[56, 0.72], [80, 1], [104, 0.82]]) {
    const h = (14 + 32 * v) * k;
    out.push(P(`M${x} 84 V${f(84 - h)}`, "none", line, 1.4));
    for (let i = 0; i < n; i++) {
      const y = 82 - (h * (i + 1)) / (n + 1), s = i % 2 ? 1 : -1, l = L * k;
      out.push(P(`M${x} ${f(y)} C${f(x + s * l * 0.4)} ${f(y - 5)} ${f(x + s * l)} ${f(y - 5)} ${f(x + s * l * 1.15)} ${f(y - 6)} C${f(x + s * l * 0.9)} ${f(y)} ${f(x + s * l * 0.4)} ${f(y + 1)} ${x} ${f(y)} Z`, fill, line, 0.7));
    }
  }
  return out;
}

export type Sky = "sun" | "cloud" | "rain" | "wind";
/** The sky now in fine line over a horizon. */
export function skyArt(kind: Sky): Part[] {
  const out = [P("M28 86 H132", "none", "#C9CFC9", 1)];
  const cloud = P("M58 66 C56 58 63 52 70 54 C73 46 86 45 90 53 C98 51 104 57 101 64 C101 68 98 70 94 70 H63 C59 70 57 68 58 66 Z", "#E7ECEF", "#8E9BA3", 1);
  if (kind === "rain") return out.concat([cloud, P("M66 75 l-2 6 M76 75 l-2 6 M86 75 l-2 6 M96 75 l-2 6", "none", "#4A90D9", 1.4)]);
  if (kind === "wind") return out.concat([P("M40 52 H94 C102 52 104 44 98 42 M40 64 H110 C118 64 120 72 114 74 M48 76 H86", "none", "#7D8781", 1.6)]);
  let rays = "";
  for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; rays += `M${f(80 + 15 * Math.cos(a))} ${f(62 + 15 * Math.sin(a))} L${f(80 + 20 * Math.cos(a))} ${f(62 + 20 * Math.sin(a))} `; }
  const sun = [P(circ(80, 62, 10.5), "#F5C842", "#D89B0B", 1), P(rays, "none", "#D89B0B", 1.4)];
  if (kind === "cloud") return out.concat([P(circ(92, 56, 9), "#F5C842", "#D89B0B", 1), { ...cloud, d: "M50 72 C48 64 55 58 62 60 C65 52 78 51 82 59 C90 57 96 63 93 70 C93 74 90 76 86 76 H55 C51 76 49 74 50 72 Z" }]);
  return out.concat(sun);
}
