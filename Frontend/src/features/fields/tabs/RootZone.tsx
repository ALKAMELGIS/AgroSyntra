import { Droplets, Layers, Pause, Play, Ruler, Sprout, TriangleAlert } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import { toggleClass, useClassFilter } from "@/gis/classFilter";
import { INDEX_INFO, indexClasses, type FieldIndex } from "../indices";
import "./rootzone.css";

/**
 * Photo mode: put a licensed photograph of a root system at public/roots-photo.(webp|jpg|png) and the view shows that
 * photograph as it is — nothing drawn over it — with only the roots tinted water blue by uptake. The roots are found in the
 * photo itself (pale roots on dark soil). Without the file the drawn root system is used.
 */
const PHOTO: string | undefined = process.env.AGS_ROOTS_PHOTO || undefined;

/**
 * The root zone, drawn: a plant with its roots in the soil profile, every soil layer and every root coloured by how much
 * water it holds, for any day of the water balance (last week + forecast).
 *
 * The water balance is one bucket (FAO-56): total available water (TAW) of the root zone and how much of it is used
 * (depletion). How the water is spread over depth is estimated with the classic 40-30-20-10 root-uptake pattern — the top
 * quarter of the root zone supplies 40 % of the water, so it dries first and refills first. The picture says so.
 */
export type RzDay = { date: string; depletion: number; soil_water_pct: number; forecast: boolean; etc: number; eff_rain: number; irrigation: number };
/** The water index shown on the map (NDWI, NDMI…), its picture's date and the field's share in each class: the
 *  profile then speaks the map's colours and classes (the roots keep their shape; only their colours follow). */
export type RzMapIndex = { ix: FieldIndex; date?: string | null; shares?: number[] | null };
type Props = { mapIndex?: RzMapIndex | null; /** indices offered as buttons on the map card (irrigation: water) */ choices?: FieldIndex[]; onPick?: (ix: FieldIndex) => void; /** draw water in blue (not the map's classes) */ blue?: boolean; days: RzDay[]; today: string; tawMm: number; rawMm: number; rootDepthM: number; soil: string; crop: string; seed?: string;
  /** the plan's advice for today (shown while today is on screen) */
  todayNote?: { label: string; tone: string; text: string } };

const W = 640, H = 430, GROUND = 96, SOIL_BOTTOM = H - 8, N = 4;
const CX = (W - 30) / 2; // trunk axis (the stress scale takes the right edge)
const UPTAKE = [0.4, 0.3, 0.2, 0.1];

type Layer = { i: number; top: number; bottom: number; topM: number; bottomM: number; water: number; mm: number; capMm: number; deep?: boolean };

/** Depletion (mm) spread over the N root-zone layers by the uptake pattern; overflow goes to the next layer with room. */
function layerWater(depl: number, taw: number): number[] {
  const cap = taw / N;
  const d = UPTAKE.map((w) => Math.min(cap, Math.max(0, depl) * w));
  let left = Math.max(0, depl) - d.reduce((a, b) => a + b, 0);
  for (let i = 0; i < N && left > 1e-6; i++) { const room = cap - d[i]; const take = Math.min(room, left); d[i] += take; left -= take; }
  return d.map((x) => (cap > 0 ? 1 - x / cap : 0));
}
/** Water-stress coefficient Ks (FAO-56): 1 while depletion ≤ RAW, falls linearly to 0 at TAW. */
function ks(depl: number, taw: number, raw: number): number {
  return depl <= raw ? 1 : Math.max(0, Math.min(1, (taw - depl) / Math.max(1e-6, taw - raw)));
}

const mix = (a: string, b: string, t: number) => {
  const p = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * Math.max(0, Math.min(1, t)))).join(",")})`;
};
/** soil by its moisture: pale, dusty tan when dry → dark, rich brown when wet (below the roots a little darker) */
const soilColor = (w: number, deep = false) => mix(deep ? "#CDB68C" : "#EAD8B0", deep ? "#3E2A1C" : "#4A3020", 0.08 + w * 0.92);
const state = (w: number) => (w >= 0.5 ? "ok" : w >= 0.25 ? "mild" : w >= 0.1 ? "moderate" : "severe");
const STATE_LABEL: Record<string, string> = { ok: "No stress", mild: "Mild stress", moderate: "Moderate stress", severe: "Severe stress" };
/** Water in the roots of a layer, 0–1: the crop's uptake (Ks) times what that layer can still give. Drawn as water blue —
 *  deep blue roots are drinking freely, pale (bark-coloured) roots are getting almost nothing. */
const uptakeOf = (k: number, w: number) => Math.max(0, Math.min(1, k * Math.min(1, w * 1.6)));
const waterBlue = (u: number) => mix("#0EA5E9", "#0369A1", u * 0.85);
/** how much water (0 dry … 1 full): dry brown → pale → blue. Water is drawn in water colours; red–green is kept for stress */
const WATER_STOPS: [number, string][] = [[0, "#B98A55"], [0.3, "#E8DCC3"], [0.55, "#9FC9E8"], [0.8, "#4FA7E8"], [1, "#1F6FB5"]];
const waterTone = (w: number) => {
  const x = Math.max(0, Math.min(1, w));
  for (let i = 1; i < WATER_STOPS.length; i++) if (x <= WATER_STOPS[i][0]) { const [a, ca] = WATER_STOPS[i - 1], [b, cb] = WATER_STOPS[i]; return mix(ca, cb, (x - a) / (b - a)); }
  return WATER_STOPS[WATER_STOPS.length - 1][1];
};
const WATER_RAMP = `linear-gradient(90deg, ${WATER_STOPS.map(([p, c]) => `${c} ${p * 100}%`).join(", ")})`;

// trunk: a short stub cut flat at the top, flaring into the root collar
const STUB_TOP = GROUND - 44;
const TRUNK = (() => {
  const L: string[] = [], R: string[] = [];
  for (let y = STUB_TOP; y <= GROUND + 2; y += 4) {
    const t = (y - STUB_TOP) / (GROUND + 2 - STUB_TOP), half = 30 + t ** 3.2 * 26;
    L.push(`${(CX - half + Math.sin(y * 0.3) * 0.8).toFixed(1)},${y}`); R.push(`${(CX + half + Math.sin(y * 0.27 + 1) * 0.8).toFixed(1)},${y}`);
  }
  return `M${L.join("L")}L${CX - 44},${GROUND + 12}L${CX + 44},${GROUND + 12}L${R.reverse().join("L")}Z`;
})();
/** dense grass on the surface: overlapping blades of two greens */
const BLADES = (() => {
  const r = rng("grass");
  return Array.from({ length: 420 }, (_, i) => {
    const x = -2 + (i / 420) * (W + 4) + (r() - 0.5) * 3, h = 9 + r() * 14, lean = (r() - 0.5) * 7;
    return { d: `M${(x - 1.6).toFixed(1)} ${GROUND + 2} Q${(x + lean * 0.4).toFixed(1)} ${(GROUND - h * 0.55).toFixed(1)} ${(x + lean).toFixed(1)} ${(GROUND - h).toFixed(1)} Q${(x + lean * 0.4 + 1).toFixed(1)} ${(GROUND - h * 0.5).toFixed(1)} ${(x + 1.6).toFixed(1)} ${GROUND + 2}Z`, back: i % 3 === 0 };
  });
})();
/** the grass's own fibrous roots: tidy tufts of fine hairs under each clump, fading into the soil */
const GRASS_ROOTS = (() => {
  const r = rng("grassroots"), out: string[] = [];
  for (let c = 0; c < 92; c++) {
    const cx = 4 + c * ((W - 38) / 92) + (r() - 0.5) * 3;
    if (Math.abs(cx - CX) < 46) continue; // the trunk sits here
    const n = 5 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      let x = cx + (r() - 0.5) * 3, y = GROUND + 1, a = Math.PI / 2 + (k / (n - 1) - 0.5) * 1.3 + (r() - 0.5) * 0.25;
      const pts = [`M${x.toFixed(1)} ${y}`], len = 9 + r() * 16;
      for (let d = 0; d < len; d += 2.2) { a += (r() - 0.5) * 0.35 + (Math.PI / 2 - a) * 0.06; x += Math.cos(a) * 2.2; y += Math.sin(a) * 2.2; pts.push(`L${x.toFixed(1)} ${y.toFixed(1)}`); }
      out.push(pts.join(""));
    }
  }
  return out;
})();
/** pebbles and grit scattered in the soil (fixed layout) */
const GRIT = (() => {
  const r = rng("grit");
  return Array.from({ length: 70 }, () => { const rr = 0.8 + r() * r() * 3.6; return [10 + r() * (W - 50), GROUND + 16 + r() * (H - GROUND - 26), rr * (1.15 + r() * 0.5), rr, r() * 180] as const; });
})();
/** natural dry-crack network (irregular polygons, wider at the top of the crack) */
const CRACKS = (() => {
  const r = rng("cracks"), out: { d: string; w: number }[] = [];
  for (let i = 0; i < 26; i++) {
    let x = r() * (W - 30), y = GROUND + 4 + r() * 4, a = Math.PI / 2 + (r() - 0.5) * 1.2;
    const pts = [`M${x.toFixed(1)} ${y.toFixed(1)}`], len = 14 + r() * 40;
    for (let d = 0; d < len; d += 4) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * 4; y += Math.max(0.6, Math.sin(a) * 4); pts.push(`L${x.toFixed(1)} ${y.toFixed(1)}`);
      if (r() < 0.12) { const b = a + (r() < 0.5 ? -1 : 1) * 1.1; out.push({ d: `M${x.toFixed(1)} ${y.toFixed(1)}l${(Math.cos(b) * 7).toFixed(1)} ${(Math.abs(Math.sin(b)) * 7 + 1).toFixed(1)}`, w: 0.7 }); } }
    out.push({ d: pts.join(""), w: 1 + r() * 0.9 });
  }
  return out;
})();

// ------------------------------------------------------------------ the root system, drawn (deterministic per field)
type Root = { d: string; mid: string; gen: number; w: number };

function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}

/** Tapered outline around a centre line (width per point) — roots thick at the stem, fine at the tip. */
function taper(pts: [number, number][], ws: number[]): string {
  const L: string[] = [], R: string[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1, h = ws[i] / 2;
    L.push(`${(pts[i][0] - (dy / n) * h).toFixed(1)},${(pts[i][1] + (dx / n) * h).toFixed(1)}`);
    R.push(`${(pts[i][0] + (dy / n) * h).toFixed(1)},${(pts[i][1] - (dx / n) * h).toFixed(1)}`);
  }
  return `M${L.join("L")}L${R.reverse().join("L")}Z`;
}

/**
 * Root system grown like a real one: thick roots leave the root collar under the trunk and fork again and again (each
 * child thinner — about 1/√2 of the parent), fanning out over the whole profile; every root wanders a little, bends
 * down with gravity and ends in wiry fine roots. Deterministic per field.
 */
function growRoots(seed: string, bottom: number): Root[] {
  const r = rng(seed || "field");
  const out: Root[] = [];
  const left = 6, right = W - 36, top = GROUND + 4;
  const grow = (x: number, y: number, a: number, len: number, w: number, gen: number) => {
    const pts: [number, number][] = [[x, y]], ws = [w];
    const step = w > 4 ? 5 : 3.5, n = Math.max(2, Math.round(len / step)), wEnd = w * 0.62;
    let curl = (r() - 0.5) * 0.06;
    for (let i = 1; i <= n; i++) {
      curl += (r() - 0.5) * (w > 6 ? 0.05 : 0.09); curl *= 0.9;
      a += curl + (Math.PI / 2 - a) * (w > 6 ? 0.004 : 0.012) + (r() - 0.5) * (w > 3 ? 0.1 : 0.32);
      x += Math.cos(a) * step; y += Math.sin(a) * step;
      if (y < top) { y = top; a = Math.cos(a) < 0 ? Math.PI - 0.32 : 0.32; }
      const stop = y >= bottom || x <= left || x >= right;
      x = Math.max(left, Math.min(right, x)); y = Math.min(bottom, y);
      pts.push([x, y]); ws.push(w + (wEnd - w) * (i / n));
      // wiry side rootlets along thinner roots
      if (w < 4 && gen >= 2 && i % 5 === 0 && r() < 0.45) {
        const sa = a + (r() < 0.5 ? -1 : 1) * (0.7 + r() * 0.7);
        fine(x, y, sa, 5 + r() * 11);
      }
      if (stop) { emit(pts, ws, gen); return; }
    }
    emit(pts, ws, gen);
    if (wEnd < 0.75 || gen > 9) { fine(x, y, a, 8 + r() * 14); return; }
    // fork: two (sometimes three) children, the stronger one keeping the direction
    const kids = gen < 3 && r() < 0.35 ? 3 : 2;
    const spread = 0.32 + r() * 0.3;
    for (let c = 0; c < kids; c++) {
      const side = kids === 2 ? (c ? 1 : -1) : c - 1;
      const strong = c === (kids === 2 ? Math.round(r()) : 1);
      const cw = wEnd * (strong ? 0.82 : 0.58);
      grow(x, y, a + side * spread * (0.8 + r() * 0.5), len * (0.72 + r() * 0.2), cw, gen + 1);
    }
  };
  let mirror = false; // while true, every root is also drawn mirrored around the trunk (balanced, tidy fan)
  const flip = (pts: [number, number][]) => pts.map(([x, y]) => [Math.max(left, Math.min(right, 2 * CX - x)), y] as [number, number]);
  const line = (pts: [number, number][]) => "M" + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L");
  const emit = (pts: [number, number][], ws: number[], gen: number) => {
    if (pts.length < 2) return;
    for (const q of mirror ? [pts, flip(pts)] : [pts]) {
      const mid = line(q);
      out.push({ d: ws[0] < 1.1 ? mid : taper(q, ws), mid, gen: ws[0] < 1.1 ? 2 : gen < 2 ? 0 : 1, w: ws[0] });
    }
  };
  const fine = (x: number, y: number, a: number, len: number) => {
    const pts: [number, number][] = [[x, y]];
    for (let i = 0; i < len / 2.5; i++) {
      a += (r() - 0.5) * 0.7; x += Math.cos(a) * 2.5; y += Math.sin(a) * 2.5;
      if (y < top || y > bottom || x < left || x > right) break;
      pts.push([x, y]);
    }
    if (pts.length > 2) for (const q of mirror ? [pts, flip(pts)] : [pts]) out.push({ d: line(q), mid: "", gen: 2, w: 0.6 });
  };
  // the root collar: a central mass going down, and big roots fanning out to both sides
  const depth = bottom - GROUND;
  grow(CX, GROUND + 6, Math.PI / 2 + (r() - 0.5) * 0.1, depth * 0.3, 13, 0);
  const fan: [number, number, number][] = [[0.14, 230, 5.5], [0.3, 170, 6.5], [0.52, 160, 7.5], [0.76, 140, 8.5], [1.02, 120, 8]];
  mirror = true;
  for (const s of [-1]) for (const [ang, len, w] of fan) {
    const a = s < 0 ? Math.PI - ang - r() * 0.06 : ang + r() * 0.06;
    grow(CX + s * (18 + (1 - ang) * 16), GROUND + 6 + ang * 6, a, len * (depth / 300) * (0.9 + r() * 0.2) + 40, w, 0);
  }
  mirror = false;
  return out.sort((a, b) => b.gen - a.gen); // fine roots behind, thick ones on top
}

// indices that rise as the plant or soil dries (MSI): their low classes are the wet ones
const DRY_HIGH = new Set(["msi"]);
/** The map's water index for the profile, or null (no index, not a water index, or its classes unknown). */
function mapScale(m: RzMapIndex | null | undefined) {
  if (!m) return null;
  const g = INDEX_INFO[m.ix]?.group;
  const cl = indexClasses(m.ix);
  // any index on the map with classes: its colours become the root zone's, and a click picks that class on the map
  if (!cl?.length || !g) return null;
  const wetHigh = !DRY_HIGH.has(m.ix);
  const n = cl.length;
  /** the class a water fraction (0 dry … 1 full) falls in: equal steps, as the map's classes */
  const classIdx = (w: number) => { const i = Math.min(n - 1, Math.floor(Math.max(0, Math.min(1, w)) * n)); return wetHigh ? i : n - 1 - i; };
  const ramp = (wetHigh ? cl : [...cl].reverse()).map((c) => c.color);
  return { ...m, classes: cl, classIdx, color: (w: number) => cl[classIdx(w)].color, ramp: `linear-gradient(90deg, ${ramp.join(", ")})`, label: INDEX_INFO[m.ix].label };
}

/** What each water index shows, for its button's tooltip. */
const WATER_WORD: Partial<Record<FieldIndex, [string, string]>> = {
  ndmi: ["Leaf water: where the crop needs water", "ماء الأوراق: أين يحتاج المحصول ماء"],
  msi: ["Water stress: higher is thirstier", "الإجهاد المائي: الأعلى أعطش"],
  mndwi: ["Water on the surface: ponding or over-irrigation", "ماء على السطح: تجمّع أو ري زائد"],
};

export function RootZone({ days, today, tawMm, rawMm, rootDepthM, soil, crop, seed, todayNote, mapIndex, choices, onPick, blue }: Props) {
  const mx = mapScale(mapIndex);
  const tint = blue ? null : mx; // the profile's colours
  const cf = useClassFilter();
  const onMap = mx && cf.ix === mx.ix ? cf.colors : [];
  const ar = currentLang() === "ar";
  /** colour of water in the roots / soil: the map's class colours when a water index is on the map, else the default blues */
  const wCol = (u: number) => (tint ? tint.color(u) : waterBlue(u));
  const start = Math.max(0, days.findIndex((d) => d.date === today) >= 0 ? days.findIndex((d) => d.date === today) : days.findIndex((d) => d.forecast) - 1);
  const [idx, setIdx] = useState(start < 0 ? days.length - 1 : start);
  const [playing, setPlaying] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  type View = "roots" | "soil" | "stress";
  const [view, setViewState] = useState<View>(() => { try { return (localStorage.getItem("ags.rz.view") as View) || "roots"; } catch { return "roots"; } });
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem("ags.rz.view", v); } catch { /* storage blocked */ } };
  const [flow, setFlow] = useState(true);
  const [labels, setLabels] = useState(true);
  const [emph, setEmph] = useState<"low" | "high" | null>(null);
  useEffect(() => { setIdx(start < 0 ? days.length - 1 : start); }, [days.length, start]);
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setIdx((i) => { if (i >= days.length - 1) { setPlaying(false); return i; } return i + 1; }), 900);
    return () => window.clearInterval(t);
  }, [playing, days.length]);

  const day = days[Math.min(idx, days.length - 1)];
  const depl = day?.depletion ?? 0;
  const water = layerWater(depl, tawMm);
  const k = ks(depl, tawMm, rawMm);
  const swp = Math.max(0, Math.min(100, day?.soil_water_pct ?? 0));

  // depth scale: the root zone plus 40 % below it (the drawing shows where roots stop)
  const totalM = PHOTO ? rootDepthM * 1.0001 : Math.max(0.6, rootDepthM * 1.4); // the photo is all root zone
  const g0 = PHOTO ? 14 : GROUND; // the photo shows soil from its top edge
  const yOf = (m: number) => g0 + (m / totalM) * (SOIL_BOTTOM - g0);
  const rootBottom = yOf(rootDepthM);
  const layers: Layer[] = [
    ...Array.from({ length: N }, (_, i) => ({ i, topM: (rootDepthM * i) / N, bottomM: (rootDepthM * (i + 1)) / N, top: yOf((rootDepthM * i) / N), bottom: yOf((rootDepthM * (i + 1)) / N),
      water: water[i], mm: (tawMm / N) * water[i], capMm: tawMm / N })),
    { i: N, topM: rootDepthM, bottomM: totalM, top: rootBottom, bottom: SOIL_BOTTOM, water: Math.min(1, Math.max(water[N - 1], 0.55)), mm: 0, capMm: 0, deep: true },
  ];
  const roots = useMemo(() => growRoots(seed ?? "", rootBottom - 1), [seed, rootBottom]);
  const thick = roots.filter((x) => x.gen < 2), fine = roots.filter((x) => x.gen === 2);
  const overall = k >= 0.999 ? "ok" : k >= 0.6 ? "mild" : k >= 0.3 ? "moderate" : "severe";
  const grass = mix("#A99555", "#4E8F2F", k), grassDark = mix("#7D6C36", "#2F6B1E", k);
  const active = pinned ?? focus;
  const f = active != null ? layers[active] : null;
  const pick = (i: number) => setPinned((p) => (p === i ? null : i));
  const lowHigh = (i: number) => { const u = uptakeOf(k, layers[i].water); return u < 0.35 ? "low" : u >= 0.6 ? "high" : "mid"; };
  const onStageKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (pinned != null || emph) { e.stopPropagation(); setPinned(null); setEmph(null); } return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    setPinned((p) => { const cur = p ?? focus ?? -1; return Math.max(0, Math.min(N - 1, cur + (e.key === "ArrowDown" ? 1 : -1))); });
  };
  const soilHue = (w: number) => (tint ? tint.color(w) : mix("#C2410C", "#0E7490", w));
  /** a depth layer shows its map class on the map (the class filter): again shows every class */
  /** a water fraction's class of the map's index, picked on the map (again: cleared) */
  const pickClass = (w: number) => { if (mx && !blue) toggleClass(mx.ix, mx.color(w), mx.classes.map((c) => c.color)); };
  // the stress colours take the map index's class colours, so the same colour means the same class on both
  const pillStyle = (w: number) => (tint ? { background: tint.color(w), color: readableOn(tint.color(w)) } : undefined);
  const meterScale = tint ? { ramp: tint.ramp, lo: tint.color(0), hi: tint.color(1) } : undefined;
  const showOnMap = (i: number) => { if (mx && i < N) toggleClass(mx.ix, mx.color(layers[i].water), mx.classes.map((c) => c.color)); };
  const stressHue = (w: number) => ({ ok: "#12B76A", mild: "#EAAA08", moderate: "#F97316", severe: "#D92D20" })[state(w)];
  const dayLabel = (d: RzDay) => new Date(d.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  return (
    <section className={`rz rz--${overall}`} aria-label="Root zone water">
      <div className="rz-stage" onKeyDown={onStageKey}>
        <div className="rz-tools" role="toolbar" aria-label="Root zone view">
          <div className="rz-seg" role="radiogroup" aria-label="Show">
            {([["roots", <Sprout key="i" size={13} />, "Water in roots"], ["soil", <Layers key="i" size={13} />, "Soil moisture"], ["stress", <TriangleAlert key="i" size={13} />, "Stress"]] as const).map(([v, icon, label]) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} title={label} aria-label={label} onClick={() => setView(v)}>{icon}</button>
            ))}
          </div>
          {choices && onPick && mapIndex && (
            <div className="rz-seg rz-seg--ix" role="radiogroup" aria-label={ar ? "مؤشر الماء على الخريطة" : "Water index on the map"}>
              {choices.map((k) => <button key={k} type="button" role="radio" aria-checked={mapIndex.ix === k} onClick={() => onPick(k)}
                title={WATER_WORD[k] ? (ar ? WATER_WORD[k]![1] : WATER_WORD[k]![0]) : undefined}>{INDEX_INFO[k].label}</button>)}
            </div>
          )}
          <button type="button" className="rz-tool" aria-pressed={flow} title="Water flow" aria-label="Water flow" onClick={() => setFlow((x) => !x)}><Droplets size={14} /></button>
          <button type="button" className="rz-tool" aria-pressed={labels} title="Depth labels" aria-label="Depth labels" onClick={() => setLabels((x) => !x)}><Ruler size={14} /></button>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="rz-svg" role="img"
          aria-label={`Root zone ${dayLabel(day)}: ${swp}% soil water, ${STATE_LABEL[overall].toLowerCase()}. Layers from top: ${layers.slice(0, N).map((l) => `${Math.round(l.water * 100)}%`).join(", ")}.`}>
          <defs>
            {/* soil: one gradient through the layers (soft transitions), fine grain and mottled clods on top */}
            <linearGradient id="rz-soilgrad" x1="0" y1={GROUND} x2="0" y2={SOIL_BOTTOM} gradientUnits="userSpaceOnUse">
              {layers.flatMap((l) => {
                const span = SOIL_BOTTOM - GROUND, c = soilColor(l.water, l.deep), e = Math.min(7, (l.bottom - l.top) / 4);
                return [<stop key={`a${l.i}`} offset={Math.max(0, (l.top + (l.i ? e : 0) - GROUND) / span)} stopColor={c} />, <stop key={`b${l.i}`} offset={Math.min(1, (l.bottom - (l.deep ? 0 : e) - GROUND) / span)} stopColor={c} />];
              })}
            </linearGradient>
            <filter id="rz-soilgrain" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" seed="4" />
              <feColorMatrix type="matrix" values="0 0 0 0 .18  0 0 0 0 .12  0 0 0 0 .07  0 0 0 -2.2 1.35" />
            </filter>
            <filter id="rz-soilmottle" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency=".018 .045" numOctaves="3" seed="9" />
              <feColorMatrix type="matrix" values="0 0 0 0 .2  0 0 0 0 .13  0 0 0 0 .07  0 0 0 -2.4 1.3" />
            </filter>
            <filter id="rz-soillight" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feTurbulence type="fractalNoise" baseFrequency=".03 .08" numOctaves="2" seed="21" />
              <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 .95  0 0 0 0 .85  0 0 0 -2.6 1.2" />
            </filter>
            <linearGradient id="rz-grassroot-fade" x1="0" y1={GROUND} x2="0" y2={GROUND + 34} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#7A5634" stopOpacity=".9" /><stop offset=".6" stopColor="#8E6A44" stopOpacity=".55" /><stop offset="1" stopColor="#8E6A44" stopOpacity="0" />
            </linearGradient>
            <pattern id="rz-grain" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="5" r="1.1" fill="#000" opacity=".09" /><circle cx="15" cy="12" r="1.6" fill="#fff" opacity=".07" />
              <circle cx="9" cy="18" r=".9" fill="#000" opacity=".1" /><circle cx="19" cy="3" r=".8" fill="#000" opacity=".08" />
            </pattern>
            <pattern id="rz-cracks" width="70" height="40" patternUnits="userSpaceOnUse">
              <path d="M2 8 l14 6 l9 -4 l12 9 M40 4 l8 12 l15 3 M10 30 l12 -5 l10 8 l18 -3" stroke="#6B4E2E" strokeWidth="1.1" fill="none" opacity=".55" strokeLinecap="round" />
            </pattern>
            <filter id="rz-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" /></filter>
            {PHOTO && <>
              {/* the roots in the photo: bright pixels (pale roots) against the dark soil */}
              <filter id="rz-lum" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1.5 5 .5 0 -3.1" /></filter>
              <filter id="rz-lum-wide" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1.5 5 .5 0 -3.1" /><feMorphology operator="dilate" radius="1.5" /></filter>
              <mask id="rz-photomask" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}><image href={PHOTO} x="0" y="0" width={W} height={H} preserveAspectRatio="xMidYMid slice" filter="url(#rz-lum)" /></mask>
              <mask id="rz-photomask-wide" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}><image href={PHOTO} x="0" y="0" width={W} height={H} preserveAspectRatio="xMidYMid slice" filter="url(#rz-lum-wide)" /></mask>
            </>}
            <mask id="rz-rootmask" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
              <g fill="#fff">{thick.map((x, i) => <path key={i} d={x.d} />)}</g><g stroke="#fff" fill="none" strokeWidth=".8">{fine.map((x, i) => <path key={i} d={x.d} />)}</g>
            </mask>
            <mask id="rz-rootmask-wide" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
              <g fill="#fff" stroke="#fff" strokeWidth="3" strokeLinejoin="round">{thick.map((x, i) => <path key={i} d={x.d} />)}</g>
            </mask>
            {layers.slice(0, N).map((l) => <clipPath key={l.i} id={`rz-band-${l.i}`}><rect x="0" y={l.top} width={W} height={l.bottom - l.top} /></clipPath>)}
            {/* water moving up through the roots */}
            <linearGradient id="rz-flow" x1="0" y1="0" x2="0" y2="70" gradientUnits="userSpaceOnUse" spreadMethod="repeat">
              <stop offset="0" stopColor="#7CD4FD" stopOpacity="0" /><stop offset=".5" stopColor="#E0F2FE" stopOpacity="1" /><stop offset="1" stopColor="#7CD4FD" stopOpacity="0" />
              <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="0 -70" dur="2.4s" repeatCount="indefinite" />
            </linearGradient>
          </defs>

          {PHOTO ? <image href={PHOTO} x="0" y="0" width={W} height={H} preserveAspectRatio="xMidYMid slice" /> : <>
          {/* sky + canopy base + ground */}
          {(day?.eff_rain ?? 0) + (day?.irrigation ?? 0) > 0.5 && (
            <g className="rz-rain">{Array.from({ length: 14 }, (_, i) => <line key={i} x1={150 + i * 26} y1={8 + (i % 3) * 9} x2={146 + i * 26} y2={20 + (i % 3) * 9} />)}</g>
          )}
          </>}
          {/* soil layers */}
          {layers.map((l) => (
            <g key={l.i} className={`rz-layer ${active === l.i ? "is-focus" : ""}`}>
              {PHOTO ? <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="transparent" /> : <>
              {l.i === 0 && <>
                <rect x="0" y={GROUND} width={W} height={SOIL_BOTTOM - GROUND} fill="url(#rz-soilgrad)" />
                <rect x="0" y={GROUND} width={W} height={SOIL_BOTTOM - GROUND} filter="url(#rz-soilmottle)" opacity=".5" />
                <rect x="0" y={GROUND} width={W} height={SOIL_BOTTOM - GROUND} filter="url(#rz-soillight)" opacity=".22" />
                <rect x="0" y={GROUND} width={W} height={SOIL_BOTTOM - GROUND} filter="url(#rz-soilgrain)" opacity=".55" />
                <g className="rz-grit">{GRIT.map(([x, y, rx, ry, rot], j) => <ellipse key={j} cx={x} cy={y} rx={rx} ry={ry} transform={`rotate(${rot.toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})`} />)}</g>
              </>}
              <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="#fff" className="rz-band" />
              {!l.deep && l.water < 0.35 && <g clipPath={`url(#rz-band-${l.i})`} className="rz-crack" opacity={Math.min(1, (0.35 - l.water) * 3.4)} transform={`translate(0 ${l.top - GROUND})`}>
                {CRACKS.map((c, j) => <path key={j} d={c.d} strokeWidth={c.w} />)}
              </g>}
              <line x1="0" x2={W} y1={l.bottom} y2={l.bottom} className="rz-boundary" />
              {/* stress scale on the right edge */}
              </>}
            </g>
          ))}
          {!PHOTO && <>
          {/* the grass's fibrous roots, the trunk stub (flat cut top) and the dense grass band */}
          <g className="rz-grassroots" stroke="url(#rz-grassroot-fade)">{GRASS_ROOTS.map((d, i) => <path key={i} d={d} />)}</g>
          <path d={TRUNK} className="rz-trunk" />
          <ellipse cx={CX} cy={STUB_TOP + 1} rx={30} ry={5} className="rz-trunk-cut" />
          <g className="rz-blades" fill={grassDark}>{BLADES.filter((b) => b.back).map((b, i) => <path key={i} d={b.d} />)}</g>
          <g className="rz-blades" fill={grass}>{BLADES.filter((b) => !b.back).map((b, i) => <path key={i} d={b.d} />)}</g>
          </>}

          {/* view: soil moisture or stress of each layer over the soil */}
          {view !== "roots" && layers.slice(0, N).map((l) => (
            <rect key={`v${l.i}`} x="0" y={l.top} width={W - 30} height={l.bottom - l.top} className="rz-view"
              fill={view === "soil" ? soilHue(l.water) : stressHue(l.water)} style={{ opacity: view === "soil" ? 0.42 : 0.34 }} />
          ))}
          {/* roots: coloured by the water of the layer they are in; water flowing up the main roots while they can take it */}
          <g className="rz-roots">
            {!PHOTO && <>
            <g className="rz-fine">{fine.map((x, i) => <path key={i} d={x.d} />)}</g>
            <g className="rz-thick">{thick.map((x, i) => <path key={i} d={x.d} />)}</g>
            </>}
            {PHOTO && (() => {
              const us = layers.slice(0, N).map((l) => ({ y: (l.top + l.bottom) / 2, u: uptakeOf(k, l.water) }));
              return <>
                <defs>
                  <linearGradient id="rz-photo-water" x1="0" y1={g0} x2="0" y2={H} gradientUnits="userSpaceOnUse">
                    {us.map((x, i) => <stop key={i} offset={(x.y - g0) / (H - g0)} stopColor={wCol(x.u)} stopOpacity={x.u > 0.02 ? Math.min(1, 0.6 + x.u * 0.4) : 0} />)}
                  </linearGradient>
                  <linearGradient id="rz-photo-glow" x1="0" y1={g0} x2="0" y2={H} gradientUnits="userSpaceOnUse">
                    {us.map((x, i) => <stop key={i} offset={(x.y - g0) / (H - g0)} stopColor={tint ? tint.color(x.u) : "#0EA5E9"} stopOpacity={Math.max(0, (x.u - 0.4) * 1.1)} />)}
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width={W} height={H} fill="url(#rz-photo-glow)" mask="url(#rz-photomask-wide)" filter="url(#rz-glow)" className="rz-water-glow" />
                <rect x="0" y="0" width={W} height={H} fill="url(#rz-photo-water)" mask="url(#rz-photomask)" style={{ mixBlendMode: "color" }} className="rz-water" />
                <rect x="0" y="0" width={W} height={H} fill="url(#rz-photo-water)" mask="url(#rz-photomask)" style={{ mixBlendMode: "multiply", opacity: 0.55 }} />
                {active != null && active < N && <rect x="0" y={layers[active].top} width={W} height={layers[active].bottom - layers[active].top} fill="#fff" mask="url(#rz-photomask)" opacity=".25" />}
              </>;
            })()}
            {!PHOTO && layers.slice(0, N).map((l) => {
              const u = uptakeOf(k, l.water);
              const MASK = PHOTO ? "url(#rz-photomask)" : "url(#rz-rootmask)";
              return (
                <g key={l.i} clipPath={`url(#rz-band-${l.i})`}>
                  {u > 0.4 && <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill={tint ? tint.color(u) : "#0EA5E9"} mask={PHOTO ? "url(#rz-photomask-wide)" : "url(#rz-rootmask-wide)"} filter="url(#rz-glow)" className={flow ? "rz-water-glow" : undefined} style={{ opacity: (u - 0.4) * 1.1 }} />}
                  {u > 0.02 && <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill={wCol(u)} mask={MASK} style={{ opacity: 0.18 + u * 0.72 }} className="rz-water" />}
                  {flow && u >= 0.2 && <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="url(#rz-flow)" mask={MASK} style={{ opacity: 0.15 + u * 0.45 }} className="rz-flow" />}
                  {active === l.i && <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="#fff" mask={MASK} opacity=".28" />}
                </g>
              );
            })}
          </g>
          {/* emphasis from the legend: dim the layers that don't match */}
          {emph && layers.slice(0, N).map((l) => lowHigh(l.i) !== emph && <rect key={`e${l.i}`} x="0" y={l.top} width={W - 30} height={l.bottom - l.top} className="rz-dim" />)}
          {labels && !PHOTO && <>
            <line x1="12" x2={W - 38} y1={rootBottom} y2={rootBottom} className="rz-rootline" />
            <text x="14" y={rootBottom + 14} className="rz-depth-label">Roots {num(rootDepthM, 2)} m</text>
          </>}
          {/* interaction: every layer, its stress segment on the edge and its depth label select it (hover = preview, click = pin) */}
          <g className="rz-hit">
            {layers.map((l) => (
              <g key={`h${l.i}`} tabIndex={-1}>
                <rect x="0" y={l.top} width={W - 30} height={l.bottom - l.top} fill="transparent" className="rz-hit-band"
                  onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)} onClick={() => { pick(l.i); showOnMap(l.i); }} />
                <rect x={W - 30} y={l.top + 1} width="30" height={Math.max(0, l.bottom - l.top - 2)} role="button" tabIndex={0}
                  aria-pressed={pinned === l.i} aria-label={l.deep ? "Below the roots" : `${num(l.topM, 2)}–${num(l.bottomM, 2)} m · ${STATE_LABEL[state(l.water)]}`}
                  className={`rz-edge rz-edge--${l.deep ? "deep" : state(l.water)} ${active === l.i || (!l.deep && onMap.includes(mx?.color(l.water) ?? "")) ? "is-on" : ""}`}
                  style={tint && !l.deep ? { fill: tint.color(l.water) } : blue && !l.deep ? { fill: waterTone(l.water) } : undefined}
                  onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)} onClick={() => { pick(l.i); showOnMap(l.i); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(l.i); } }} />
                {labels && !l.deep && (
                  <g className={`rz-depth-chip ${active === l.i ? "is-on" : ""}`} role="button" tabIndex={0} aria-label={`Layer ${num(l.topM, 2)}–${num(l.bottomM, 2)} m`}
                    onClick={() => pick(l.i)} onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(l.i); } }}>
                    <rect x="8" y={l.top + 5} width="46" height="16" rx="8" />
                    <text x="31" y={l.top + 16.5} textAnchor="middle" className="rz-depth">{num(l.topM, 2)} m</text>
                  </g>
                )}
              </g>
            ))}
          </g>
          <text x={W - 15} y={(PHOTO ? 14 : GROUND) - 6} className="rz-edge-label" textAnchor="middle">{tint ? tint.label : "Stress"}</text>
        </svg>

        <div className="rz-legend" aria-label="Legend">
          {view === "roots" ? (<>
            <span>Root water uptake (Ks)</span>
            <div className="rz-legend-row">
              <button type="button" aria-pressed={emph === "low"} onClick={() => setEmph((e) => (e === "low" ? null : "low"))} title="Show the layers where roots get little water">Low</button>
              <i style={{ background: tint ? tint.ramp : "linear-gradient(90deg, #D3C9B6, #0EA5E9, #0369A1)" }} />
              <button type="button" aria-pressed={emph === "high"} onClick={() => setEmph((e) => (e === "high" ? null : "high"))} title="Show the layers where roots drink freely">High</button>
            </div>
          </>) : view === "soil" ? (<>
            <span>Soil moisture</span>
            <div className="rz-legend-row"><small>Dry</small><i style={{ background: tint ? tint.ramp : "linear-gradient(90deg, #C2410C, #0E7490)" }} /><small>Wet</small></div>
          </>) : (<>
            <span>Water stress</span>
            <div className="rz-legend-row rz-legend-chips">{(["ok", "mild", "moderate", "severe"] as const).map((x) => <small key={x}><b className={`rz-dot rz-dot--${x}`} />{STATE_LABEL[x]}</small>)}</div>
          </>)}
        </div>
        {/* the map's classes: the same colours, the field's share in each; a class (or a depth layer) shows only it on the map */}
        {mx && (() => {
          // design 2: the bar in the field's real shares (each colour as wide as its part of the field), then each class
          // named with its share; a class is a button that shows only it on the map
          const sh = mx.shares && mx.shares.length === mx.classes.length ? mx.shares : null;
          const pick = (c: string) => toggleClass(mx.ix, c, mx.classes.map((k) => k.color));
          // class names, or their value ranges when two classes share a name (equal steps can fall in one named band)
          const names = mx.classes.map((c) => (ar ? c.ar : c.en).split(" · ")[0]);
          const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
          const label = new Set(names).size === names.length ? names
            : mx.classes.map((c) => (c.lo == null ? `< ${f2(c.hi!)}` : c.hi == null ? `≥ ${f2(c.lo)}` : `${f2(c.lo)}–${f2(c.hi)}`));
          return (
            <div className="rz-mapix" aria-label={ar ? "الفئات على الخريطة" : "Classes on the map"}>
              <span className="rz-mapix-t"><b>{mx.label}</b> {ar ? "على الخريطة" : "on the map"}{mx.date ? <span> · {new Date(mx.date).toLocaleDateString(ar ? "ar" : undefined, { day: "numeric", month: "short" })}</span> : null}</span>
              <span className="rz-mapix-bar" dir="ltr">
                {mx.classes.map((c, i) => <i key={i} className={onMap.includes(c.color) ? "is-on" : undefined} style={{ background: c.color, flexGrow: sh ? Math.max(sh[i], 0) : 1 }} />)}
              </span>
              <span className="rz-mapix-list">
                {mx.classes.map((c, i) => {
                  const v = sh ? Math.round(sh[i] * 100) : null;
                  return (
                    <button key={i} type="button" className={`${v === 0 ? "is-zero" : ""}${onMap.includes(c.color) ? " is-on" : ""}`} aria-pressed={onMap.includes(c.color)} onClick={() => pick(c.color)}
                      title={ar ? "اعرض هذه الفئة فقط على الخريطة" : "Show only this class on the map"}>
                      <i style={{ background: c.color }} /><span dir="ltr">{label[i]}</span>{v != null && <b className="num">{v}%</b>}
                    </button>
                  );
                })}
              </span>
            </div>
          );
        })()}
        {/* the layer under the pointer / tapped */}
        {f && (
          <div className={`rz-tip ${pinned != null ? "is-pinned" : ""}`} style={{ top: `${((f.top + f.bottom) / 2 / H) * 100}%` }} role="status">
            {pinned != null && <button type="button" className="rz-tip-x" aria-label="Close" onClick={() => setPinned(null)}>×</button>}
            {f.deep ? (<><b>Below the roots</b><small>{num(f.topM, 2)}–{num(f.bottomM, 2)} m · not used by the crop now</small></>) : (<>
              <b>{num(f.topM, 2)}–{num(f.bottomM, 2)} m</b>
              <span className={`rz-pill rz-pill--${state(f.water)}`} style={pillStyle(f.water)}>{STATE_LABEL[state(f.water)]}</span>
              <div className="rz-tip-bar"><i style={{ width: `${Math.round(f.water * 100)}%` }} /></div>
              <small className="num">{Math.round(f.water * 100)}% · {num(f.mm, 0)} of {num(f.capMm, 0)} mm available</small>
              <small>Supplies {Math.round(UPTAKE[f.i] * 100)}% of the crop's water</small>
              {mx && (() => { const i = mx.classIdx(f.water), c = mx.classes[i], sh = mx.shares?.[i]; return (
                <small className="rz-tip-class"><i style={{ background: c.color }} />{mx.label}: {ar ? c.ar : c.en}{sh != null ? ` · ${Math.round(sh * 100)}% ${ar ? "من الحقل" : "of the field"}` : ""}</small>); })()}
              <small className="rz-tip-uptake"><i style={{ background: wCol(uptakeOf(k, f.water)) }} />Water in the roots {Math.round(uptakeOf(k, f.water) * 100)}%</small>
            </>)}
          </div>
        )}
      </div>

      <aside className="rz-panel">
        <div className="rz-head">
          <small>Root-zone water · {day?.date === today ? "Today" : dayLabel(day)}{day?.forecast && day?.date !== today ? " · forecast" : ""}</small>
          <strong className="num" style={blue ? { color: "#7CC0F0" } : undefined}>{swp}%</strong>
          <button type="button" className={`rz-pill rz-pill--${overall}${mx && onMap.includes(mx.color(k)) ? " is-on" : ""}`} style={pillStyle(k)}
            onClick={() => pickClass(k)} disabled={!mx} title={mx ? `Show this class of ${mx.label} on the map` : undefined}>{overall !== "ok" && <TriangleAlert size={12} aria-hidden />}{STATE_LABEL[overall]}</button>
          {todayNote && idx === start && <span className="rz-advice"><span className={`ir-chip ir-chip--${todayNote.tone}`}>{todayNote.label}</span> {todayNote.text}</span>}
        </div>
        <Meter label="Soil moisture" value={swp} marker={Math.round(100 * (1 - rawMm / Math.max(1, tawMm)))} markerLabel="irrigate below" scale={blue ? { ramp: WATER_RAMP, lo: "#C9A06E", hi: "#7CC0F0" } : meterScale} ends={blue ? ["Dry", "Full"] : undefined} onPick={mx ? pickClass : undefined} />
        <Meter label="Root water uptake (Ks)" value={Math.round(k * 100)} scale={blue ? undefined : meterScale} onPick={mx ? pickClass : undefined} hint={k >= 0.999 ? "Roots take all the water the crop needs" : `Crop transpires ${Math.round(k * 100)}% of its demand`} />
        <ul className="rz-layers" aria-label="Water by depth">
          {layers.slice(0, N).map((l) => (
            <li key={l.i} className={active === l.i ? "is-focus" : undefined} onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)} onClick={() => { pick(l.i); showOnMap(l.i); }}>
              <span className="num">{num(l.topM, 2)}–{num(l.bottomM, 2)} m</span>
              <span className="rz-mini"><i className={`rz-mini--${state(l.water)}`} style={{ width: `${Math.round(l.water * 100)}%`, ...(blue ? { background: waterTone(l.water) } : mx ? { background: mx.color(l.water) } : {}) }} /></span>
              <b className="num">{Math.round(l.water * 100)}%</b>
            </li>
          ))}
        </ul>
        <div className="rz-time">
          <button type="button" className="rz-play" aria-label={playing ? "Pause" : "Play the week"} onClick={() => { if (idx >= days.length - 1) setIdx(0); setPlaying((p) => !p); }}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <input type="range" min={0} max={days.length - 1} value={idx} onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }}
            aria-label="Day" aria-valuetext={dayLabel(day)} style={{ ["--rz-today" as string]: `${(Math.max(0, start) / Math.max(1, days.length - 1)) * 100}%` }} />
        </div>
        <p className="rz-note">{soil ? `${soil} · ` : ""}{crop ? `${crop} · ` : ""}{num(tawMm, 0)} mm available in the root zone. Depth split estimated from the water balance (40-30-20-10 root uptake).</p>
      </aside>
    </section>
  );
}

/** black or white text on a class colour, whichever reads */
function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#fff";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#14201A" : "#fff";
}

function Meter({ label, value, marker, markerLabel, hint, scale, onPick, ends }: { label: string; value: number; marker?: number; markerLabel?: string; hint?: string;
  /** the scale's two ends (default: stress) */ ends?: [string, string];
  /** the map index's colours instead of the stress colours */
  scale?: { ramp: string; lo: string; hi: string };
  /** a click on the bar picks the class under it on the map */
  onPick?: (w: number) => void }) {
  return (
    <div className="rz-meter">
      <div className="rz-meter-top"><span>{label}</span><b className="num">{value}</b></div>
      <div className={`rz-meter-bar${onPick ? " is-pick" : ""}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
        style={scale ? { background: scale.ramp } : undefined}
        onClick={onPick ? (e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); } : undefined}>
        <i className="rz-meter-thumb" style={{ left: `${Math.max(0, Math.min(100, value))}%` }} />
        {marker != null && <i className="rz-meter-mark" style={{ left: `${marker}%` }} title={markerLabel} />}
      </div>
      <div className="rz-meter-scale"><span style={scale ? { color: scale.lo } : undefined}>{ends?.[0] ?? "High stress"}</span><span style={scale ? { color: scale.hi } : undefined}>{ends?.[1] ?? "No stress"}</span></div>
      {hint && <small className="rz-meter-hint">{hint}</small>}
    </div>
  );
}
