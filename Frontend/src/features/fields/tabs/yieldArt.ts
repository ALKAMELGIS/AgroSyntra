/**
 * Drawings for the yield card, chosen by the field's crop (the backend's `load`): the plant that stands for a yield
 * class in "Average yield" (wheat ear, Rhodes grass, alfalfa, tomato, date palm) and the load its tonnes travel in
 * under "Total harvest" (burlap sack, golden or green square bale, wooden crate, date carton). Every load is drawn the
 * same size; the class colour fills it as high as its tonnes, so loads are compared by level, not by outline.
 */
export type LoadKind = "grain" | "grass" | "legume" | "veg" | "dates";
export type Part = { d: string; fill: string; stroke: string; sw: number; op: number; tf?: string; dash?: string };

const f = (n: number) => n.toFixed(1);
const P = (d: string, fill: string, stroke = "none", sw = 0, o: Partial<Part> = {}): Part => ({ d, fill, stroke, sw, op: 1, ...o });
const oval = (x: number, y: number, rx: number, ry: number) =>
  `M${f(x - rx)} ${f(y)} a${rx} ${ry} 0 1 0 ${2 * rx} 0 a${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z`;

export const GROUND = 142;

/** The plant of `kind` standing at `cx`, its tip at `t` (SVG y), squeezed by `s` (0–1) when its strip of ground is narrow. */
export function plant(kind: LoadKind, cx: number, t: number, s: number): Part[] {
  const B = GROUND, h = B - t, out: Part[] = [];
  if (kind === "grain") {
    const ly = t + h * 0.55;
    out.push(P(`M${f(cx)} ${B} V${f(t + 8)}`, "none", "#7FB069", 3));
    out.push(P(`M${f(cx)} ${f(ly + 10)} Q${f(cx + 16)} ${f(ly)} ${f(cx + 22)} ${f(ly - 14)} Q${f(cx + 8)} ${f(ly - 2)} ${f(cx)} ${f(ly + 4)} Z`, "#5E9C4E"));
    out.push(P(`M${f(cx - 4.5)} ${f(t + 3)} l-4 -11 M${f(cx + 4.5)} ${f(t + 3)} l4 -11 M${f(cx)} ${f(t - 8)} v-8`, "none", "#E8C766", 0.9));
    for (let k = 0; k < 4; k++) for (const sd of [-1, 1]) {
      const x = cx + sd * 4.5, y = t + 3 + k * 8;
      out.push(P(oval(x, y, 3.6, 6), "#E8C766", "#C9A24A", 0.6, { tf: `rotate(${sd * 22} ${f(x)} ${f(y)})` }));
    }
    out.push(P(oval(cx, t - 3, 3.4, 5.6), "#E8C766", "#C9A24A", 0.6));
  } else if (kind === "grass") {
    const cy = t + 10;
    out.push(P(`M${f(cx)} ${B} Q${f(cx - 10 * s)} ${f(B - h * 0.45)} ${f(cx - 22 * s)} ${f(B - h * 0.6)}`, "none", "#6E9E4A", 2.4));
    out.push(P(`M${f(cx)} ${B} Q${f(cx + 12 * s)} ${f(B - h * 0.4)} ${f(cx + 21 * s)} ${f(B - h * 0.5)}`, "none", "#6E9E4A", 2.4));
    out.push(P(`M${f(cx)} ${B} Q${f(cx - 3)} ${f(B - h * 0.5)} ${f(cx - 12 * s)} ${f(B - h * 0.82)}`, "none", "#5E8F40", 1.8));
    out.push(P(`M${f(cx)} ${B} Q${f(cx + 3)} ${f((B + cy) / 2)} ${f(cx)} ${f(cy)}`, "none", "#8DB060", 2));
    for (const a of [20, 45, 72, 100, 128, 155]) {
      const r = (a * Math.PI) / 180, dx = Math.cos(r) * 16 * Math.max(0.7, s), dy = -Math.sin(r) * 16;
      out.push(P(`M${f(cx)} ${f(cy)} Q${f(cx + dx * 0.6)} ${f(cy + dy * 0.9 - 2)} ${f(cx + dx)} ${f(cy + dy + 5)}`, "none", "#C9A55A", 2.2));
    }
  } else if (kind === "legume") {
    out.push(P(`M${f(cx)} ${B} Q${f(cx - 2)} ${f((B + t) / 2)} ${f(cx)} ${f(t + 6)}`, "none", "#6E9E4A", 1.9));
    out.push(P(`M${f(cx)} ${B} Q${f(cx - 8 * s)} ${f(B - h * 0.5)} ${f(cx - 15 * s)} ${f(t + h * 0.3)}`, "none", "#6E9E4A", 1.7));
    out.push(P(`M${f(cx)} ${B} Q${f(cx + 8 * s)} ${f(B - h * 0.5)} ${f(cx + 15 * s)} ${f(t + h * 0.36)}`, "none", "#6E9E4A", 1.7));
    for (const [x, y] of [[cx, t + h * 0.3], [cx, t + h * 0.62], [cx - 11 * s, t + h * 0.48], [cx + 11 * s, t + h * 0.55], [cx - 7 * s, t + h * 0.74], [cx + 7 * s, t + h * 0.8]]) {
      out.push(P(oval(x, y - 3.5, 2.6, 3.6) + oval(x - 3.6, y + 1, 2.6, 3.6) + oval(x + 3.6, y + 1, 2.6, 3.6), "#5E9C4E", "#3F7A34", 0.5));
    }
    for (const [x, y] of [[cx, t + 2], [cx - 2.6, t + 5.5], [cx + 2.6, t + 5.5], [cx - 15 * s, t + h * 0.3 - 3], [cx + 15 * s, t + h * 0.36 - 3]]) {
      out.push(P(oval(x, y, 2.6, 2.6), "#9B7BD0", "#6E52A0", 0.5));
    }
  } else if (kind === "veg") {
    out.push(P(`M${f(cx)} ${B} L${f(cx - 2)} ${f(B - h * 0.3)} L${f(cx + 2)} ${f(B - h * 0.62)} L${f(cx)} ${f(t + 4)}`, "none", "#5E8C3E", 2.6));
    for (const [k, sd] of [[0.3, 1], [0.5, -1], [0.72, 1], [0.9, -1]]) {
      const y = B - h * k;
      out.push(P(`M${f(cx)} ${f(y)} Q${f(cx + sd * 10 * s)} ${f(y - 7)} ${f(cx + sd * 17 * s)} ${f(y - 2)} Q${f(cx + sd * 9 * s)} ${f(y + 3)} ${f(cx)} ${f(y)} Z`, "#4F8F3E"));
    }
    for (const [x, y] of [[cx + 7 * s, B - h * 0.42], [cx - 8 * s, B - h * 0.62], [cx + 5 * s, B - h * 0.84]]) {
      out.push(P(oval(x, y, 5, 5), "#D9473B", "#9E2B22", 0.8));
      out.push(P(oval(x - 1.6, y - 1.8, 1.2, 1.2), "#FFFFFF", "none", 0, { op: 0.55 }));
      out.push(P(`M${f(x - 2.4)} ${f(y - 4.4)} L${f(x)} ${f(y - 6)} L${f(x + 2.4)} ${f(y - 4.4)}`, "none", "#3E7A2E", 1.3));
    }
  } else {
    const cy = t + 12;
    out.push(P(`M${f(cx - 3.2)} ${B} L${f(cx - 2)} ${f(cy)} L${f(cx + 2)} ${f(cy)} L${f(cx + 3.2)} ${B} Z`, "#8A6A44", "#6B4F30", 0.6));
    let rings = "";
    for (let y = B - 6; y > cy + 4; y -= 7) rings += `M${f(cx - 3)} ${f(y)} L${f(cx + 3)} ${f(y - 2)} `;
    if (rings) out.push(P(rings, "none", "#5A4028", 1));
    for (const d of [-26, -16, -7, 7, 16, 26]) {
      const dx = d * Math.max(0.65, s), up = Math.abs(d) > 20 ? 7 : Math.abs(d) > 10 ? -1 : -9;
      out.push(P(`M${f(cx)} ${f(cy)} Q${f(cx + dx * 0.5)} ${f(cy - 13)} ${f(cx + dx)} ${f(cy + up)}`, "none", "#4F8F3E", 2.6));
    }
    out.push(P(`M${f(cx)} ${f(cy)} Q${f(cx + 1)} ${f(cy - 10)} ${f(cx + 2)} ${f(cy - 18)}`, "none", "#5E9C4E", 2.4));
    out.push(P(`M${f(cx + 1)} ${f(cy + 1)} Q${f(cx + 6)} ${f(cy + 4)} ${f(cx + 7)} ${f(cy + 10)}`, "none", "#B8862E", 1.2));
    for (const [dx, dy] of [[6, 10], [9, 12], [6, 14], [9, 16], [7, 19]]) out.push(P(oval(cx + dx, cy + dy, 2, 2.8), "#C2702E", "#7A3E1D", 0.6));
  }
  return out;
}

/* ------------------------------------------------------------------ loads (56 × 70 box, drawn at translate(left 26)) */

export type Load = {
  /** first drawn row in the card's 104-high box (the load stands at translate(left 26)), so nothing empty sits above it */
  vTop: number;
  unitKg: number; base: string; texture: string; outline: string; top: number; body: string; decor: Part[];
  unit: { en: (kg: number) => string; ar: (kg: number) => string };
};

const bale = (top: string, side: string, twine: string, seam: string): Part[] => [
  P("M3 33 L10 25 L56 25 L50 33 Z", top, twine, 0.9),
  P("M50 33 L56 25 L56 63 L53 71 Z", side, twine, 0.9),
  P("M12 34 V70 M27 34 V70 M42 34 V70", "none", seam, 1, { op: 0.45 }),
  P("M18 33 L25 25 M38 33 L45 25", "none", twine, 1.6),
  P("M18 33 V71 M38 33 V71", "none", twine, 1.8),
  P("M4 40 l-3 -1 M4 52 l-3 1 M4 63 l-3 -1 M15 25 l-1 -3 M31 25 l1 -3 M48 25 l-1 -3", "none", seam, 1),
];

export const LOADS: Record<LoadKind, Load> = {
  grain: {
    vTop: 26, unitKg: 50, base: "g-burlap", texture: "t-weave", outline: "#7A5A34", top: 21,
    unit: { en: (kg) => `sacks of ${kg} kg`, ar: (kg) => `كيس ${kg} كغ` },
    body: "M8 70 Q2 46 10 28 Q14 22 20 21 L36 21 Q42 22 46 28 Q54 46 48 70 Q28 73 8 70 Z",
    decor: [
      P("M19 21 Q18 13 21 8 Q28 4 35 8 Q38 13 37 21 Z", "#C9A26B", "#7A5A34", 1.2),
      P("M24 8 L25 20 M31 8 L30 20 M27.5 6 L27.5 20", "none", "#9C7848", 0.9),
      P("M18 17.5 Q28 22 38 17.5", "none", "#4E3A22", 2.4),
      P("M28 19.5 q-6 5 -9 1 M28 19.5 q6 5 9 1", "none", "#4E3A22", 1.4),
      P("M11 64 Q28 67.5 45 64", "none", "#7A5A34", 0.9, { dash: "2.5 2.5" }),
      P("M44 30 Q50 46 46 66", "none", "#FFFFFF", 1, { op: 0.18 }),
    ],
  },
  grass: {
    vTop: 46, unitKg: 25, base: "g-rhodes", texture: "t-straw", outline: "#7E6A2C", top: 33,
    unit: { en: (kg) => `bales of ${kg} kg`, ar: (kg) => `بالة ${kg} كغ` },
    body: "M3 33 L50 33 L50 71 L3 71 Z", decor: bale("#E6D38E", "#B79C4E", "#5A4A1E", "#F4EBC4"),
  },
  legume: {
    vTop: 46, unitKg: 25, base: "g-alfalfa", texture: "t-leaf", outline: "#4E6230", top: 33,
    unit: { en: (kg) => `bales of ${kg} kg`, ar: (kg) => `بالة ${kg} كغ` },
    body: "M3 33 L50 33 L50 71 L3 71 Z", decor: bale("#AFC27C", "#6F8A42", "#3A4A22", "#D6E2B0"),
  },
  veg: {
    vTop: 43, unitKg: 20, base: "g-wood", texture: "t-grain", outline: "#6E4A26", top: 34,
    unit: { en: (kg) => `crates of ${kg} kg`, ar: (kg) => `صندوق ${kg} كغ` },
    body: "M3 34 L53 34 L53 70 L3 70 Z",
    decor: [
      P("M6 33 a7 7 0 1 1 14 0 Z M17 32 a7 7 0 1 1 14 0 Z M28 33 a7 7 0 1 1 14 0 Z M38 34 a7 6 0 1 1 13 0 Z", "#D9473B", "#9E2B22", 1),
      P("M10 28 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z M21 27 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z M32 28 a1.8 1.8 0 1 0 3.6 0 a1.8 1.8 0 1 0 -3.6 0 Z", "#FFFFFF", "none", 0, { op: 0.5 }),
      P("M13 25 l1 -3 M24 24 l1 -3 M35 25 l1 -3", "none", "#3E7A2E", 1.6),
      P("M3 46 H53 M3 58 H53", "none", "#6E4A26", 1.4),
      P("M7 34 V70 M49 34 V70", "none", "#8A5E32", 4),
      P("M20 39 H36", "none", "#3E2A16", 2.4),
    ],
  },
  dates: {
    vTop: 44, unitKg: 10, base: "g-carton", texture: "t-none", outline: "#8C6A3E", top: 34,
    unit: { en: (kg) => `cartons of ${kg} kg`, ar: (kg) => `كرتونة ${kg} كغ` },
    body: "M4 34 L52 34 L52 70 L4 70 Z",
    decor: [
      P("M9 33 q4 -9 8 0 q-4 5 -8 0 Z M17 32 q4 -9 8 0 q-4 5 -8 0 Z M25 33 q4 -9 8 0 q-4 5 -8 0 Z M33 32 q4 -9 8 0 q-4 5 -8 0 Z M40 33 q4 -8 7 0 q-3 5 -7 0 Z", "#7A3E1D", "#4E2510", 0.9),
      P("M4 34 L-2 28 M52 34 L58 28", "none", "#B8976A", 2.4),
      P("M4 34 H52 L48 39 H8 Z", "#B8956A", "#8C6A3E", 0.9),
      P("M15 52 H41 M15 57 H34", "none", "#8C6A3E", 1.4),
    ],
  },
};

export const LOAD_KINDS = Object.keys(LOADS) as LoadKind[];
export const isLoadKind = (k: unknown): k is LoadKind => typeof k === "string" && k in LOADS;
