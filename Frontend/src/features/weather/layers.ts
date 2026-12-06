import { hourAt, type Place } from "./openMeteo";
import { frostRisk, heatRisk, spray, wetShare } from "./rules";

/**
 * Weather layers, drawn the way forecasters draw them:
 * - mask: coloured only where the value matters (rain ≥ 0.1 mm/h in radar colours; risks above "low"), clear elsewhere;
 * - cloud: white where the sky is cloudy, clear sky stays clear;
 * - anomaly: warmer / cooler than the view's own middle in two colours, the satellite image showing through near the middle;
 * - scale: a continuous colour scale fixed in the variable's own units (as weather services draw temperature, wind,
 *   humidity, pressure), so the same colour means the same value everywhere and on every day.
 */
export type LayerId = "temperature" | "wind" | "rain" | "clouds" | "humidity" | "pressure" | "heat" | "frost" | "disease" | "spray" | "et0";
export type LayerDef = {
  id: LayerId; en: string; ar: string; group: "weather" | "risk"; kind: "anomaly" | "mask" | "cloud" | "scale"; unit: string;
  /** scale: [value, colour] stops, low to high */
  stops?: [number, string][];
  value: (p: Place) => number; ruleEn: string; ruleAr: string;
  /** anomaly: [above, below] colours; mask: colour of a value (null = clear) */
  pair?: [string, string]; color?: (v: number) => string | null;
  /** legend stops: [colour, label en, label ar] */
  legend: [string, string, string][];
};

const now = (p: Place) => p.nowIndex;
const radar = (mm: number) => (mm < 0.1 ? null : mm < 0.5 ? "#9BE15D" : mm < 2 ? "#3CB44B" : mm < 5 ? "#FFE119" : mm < 10 ? "#F58231" : "#E6194B");
const risk = (lo: string, mid: string, hi: string) => (v: number) => (v < 0.25 ? null : v < 0.5 ? lo : v < 0.75 ? mid : hi);

export const LAYERS: LayerDef[] = [
  { id: "temperature", en: "Temperature", ar: "الحرارة", group: "weather", kind: "scale", unit: "°C", value: (p) => p.current.t,
    stops: [[-10, "#6E40AA"], [0, "#3B6FD4"], [10, "#2FB5C9"], [18, "#5CC98A"], [25, "#C9D94F"], [32, "#F2A93B"], [40, "#E0482F"], [48, "#9E1E3C"]],
    ruleEn: "Air at 2 m, on a fixed scale (the same colour is the same temperature everywhere)", ruleAr: "الهواء على ارتفاع 2 م، بمقياس ثابت (اللون نفسه يعني الحرارة نفسها في كل مكان)",
    legend: [["#3B6FD4", "0°", "0°"], ["#5CC98A", "18°", "18°"], ["#F2A93B", "32°", "32°"], ["#9E1E3C", "48°", "48°"]] },
  { id: "wind", en: "Wind", ar: "الرياح", group: "weather", kind: "scale", unit: "km/h", value: (p) => p.current.wind,
    stops: [[0, "#3A5AA8"], [10, "#3D9CC9"], [20, "#45B36B"], [35, "#D6C441"], [50, "#E37B35"], [70, "#C7352B"], [100, "#8E2C8C"]],
    ruleEn: "Wind at 10 m on a fixed scale; streaks flow with it", ruleAr: "الرياح على ارتفاع 10 م بمقياس ثابت؛ الخطوط تتحرك معها",
    legend: [["#3A5AA8", "0", "0"], ["#45B36B", "20", "20"], ["#E37B35", "50", "50"], ["#8E2C8C", "100", "100"]] },
  { id: "rain", en: "Rain", ar: "المطر", group: "weather", kind: "mask", unit: "mm/h", value: (p) => p.current.rain, color: radar,
    // as weather maps draw it: no rain is no colour (the map shows through), light rain a faint blue that grows
    // stronger and turns green, yellow, orange and red as it gets heavier — one continuous ramp, no bands
    stops: [[0.1, "#7DB3E8"], [0.6, "#3F7FD9"], [1.5, "#2E9E55"], [4, "#E6D63A"], [8, "#F28A2E"], [15, "#D6253A"]],
    ruleEn: "Rain this hour, shown from 0.1 mm/h", ruleAr: "المطر في هذه الساعة، يظهر من 0.1 مم/ساعة",
    legend: [["#7DB3E8", "0.1", "0.1"], ["#3F7FD9", "0.6", "0.6"], ["#2E9E55", "1.5", "1.5"], ["#E6D63A", "4", "4"], ["#F28A2E", "8", "8"], ["#D6253A", "15+", "15+"]] },
  { id: "clouds", en: "Clouds", ar: "الغيوم", group: "weather", kind: "cloud", unit: "%", value: (p) => p.current.cloud,
    ruleEn: "Cloud cover; clear sky stays clear", ruleAr: "نسبة الغيوم؛ السماء الصافية تبقى صافية",
    legend: [["rgba(255,255,255,.25)", "30 %", "30 %"], ["rgba(255,255,255,.55)", "60 %", "60 %"], ["rgba(255,255,255,.85)", "100 %", "100 %"]] },
  { id: "humidity", en: "Humidity", ar: "الرطوبة", group: "weather", kind: "scale", unit: "%", value: (p) => p.current.rh,
    stops: [[0, "#B5762F"], [25, "#E2BC5A"], [50, "#9FD39A"], [75, "#3E9FC2"], [100, "#253494"]],
    ruleEn: "Relative humidity at 2 m on a fixed scale", ruleAr: "الرطوبة النسبية على ارتفاع 2 م بمقياس ثابت",
    legend: [["#B5762F", "0", "0"], ["#9FD39A", "50", "50"], ["#253494", "100", "100"]] },
  { id: "pressure", en: "Pressure", ar: "الضغط الجوي", group: "weather", kind: "scale", unit: "hPa", value: (p) => p.current.pressure ?? NaN,
    stops: [[985, "#6A3D9A"], [998, "#2C7FB8"], [1008, "#7FC97F"], [1016, "#F6D365"], [1024, "#F08A3C"], [1034, "#C21F3A"]],
    ruleEn: "Air pressure at sea level on a fixed scale; lows (purple, blue) bring unsettled weather", ruleAr: "الضغط الجوي عند سطح البحر بمقياس ثابت؛ المنخفضات (بنفسجي، أزرق) تجلب طقساً غير مستقر",
    legend: [["#6A3D9A", "985", "985"], ["#7FC97F", "1008", "1008"], ["#C21F3A", "1034", "1034"]] },
  { id: "et0", en: "ET₀", ar: "التبخر-نتح ET₀", group: "weather", kind: "scale", unit: "mm/h", value: (p) => p.hourly.et0[now(p)] ?? 0,
    stops: [[0, "#EDF8E9"], [0.2, "#BAE4B3"], [0.4, "#FED976"], [0.6, "#FD8D3C"], [0.9, "#BD0026"]],
    ruleEn: "Reference evapotranspiration (FAO-56) this hour, on a fixed scale", ruleAr: "التبخر-نتح المرجعي (FAO-56) في هذه الساعة بمقياس ثابت",
    legend: [["#EDF8E9", "0", "0"], ["#FED976", "0.4", "0.4"], ["#BD0026", "0.9", "0.9"]] },
  { id: "heat", en: "Heat stress", ar: "الإجهاد الحراري", group: "risk", kind: "mask", unit: "", value: (p) => heatRisk(p.current.t), color: risk("#FDD49E", "#FC8D59", "#D7301F"),
    ruleEn: "(T − 30) / 10: none at 30 °C, severe at 40 °C", ruleAr: "(الحرارة − 30) / 10: لا شيء عند 30 °م، شديد عند 40 °م",
    legend: [["#FDD49E", "Mild", "خفيف"], ["#FC8D59", "High", "مرتفع"], ["#D7301F", "Severe", "شديد"]] },
  { id: "frost", en: "Frost", ar: "الصقيع", group: "risk", kind: "mask", unit: "", value: (p) => frostRisk(p.current.t), color: risk("#C6DBEF", "#6BAED6", "#08519C"),
    ruleEn: "(4 − T) / 4: none above 4 °C, severe at 0 °C or below", ruleAr: "(4 − الحرارة) / 4: لا شيء فوق 4 °م، شديد عند 0 °م أو أقل",
    legend: [["#C6DBEF", "Mild", "خفيف"], ["#6BAED6", "High", "مرتفع"], ["#08519C", "Severe", "شديد"]] },
  { id: "disease", en: "Disease risk", ar: "خطر الأمراض", group: "risk", kind: "mask", unit: "", value: (p) => wetShare(p.hourly.time.slice(0, now(p) + 1).map((_, i) => hourAt(p, i))), color: risk("#DADAEB", "#9E9AC8", "#54278F"),
    ruleEn: "Share of wet leaf hours in the last 12 (RH ≥ 90 % or rain, at 10–28 °C)", ruleAr: "نسبة ساعات ابتلال الأوراق في آخر 12 ساعة (رطوبة ≥ 90 % أو مطر، عند 10–28 °م)",
    legend: [["#DADAEB", "Mild", "خفيف"], ["#9E9AC8", "High", "مرتفع"], ["#54278F", "Severe", "شديد"]] },
  { id: "spray", en: "Spray window", ar: "نافذة الرش", group: "risk", kind: "mask", unit: "", value: (p) => spray(hourAt(p, now(p))).score,
    color: (v) => (v >= 1 ? "#D7301F" : v >= 0.5 ? "#F2B134" : null),
    ruleEn: "Do not spray: rain ≥ 0.2 mm, wind > 20 km/h, gusts > 35, T > 32 °C. Marginal: wind < 3 or > 15, T > 28, gusts > 25", ruleAr: "لا ترش: مطر ≥ 0.2 مم، رياح > 20 كم/س، هبات > 35، حرارة > 32 °م. حدّي: رياح < 3 أو > 15، حرارة > 28، هبات > 25",
    legend: [["transparent", "Good", "مناسب"], ["#F2B134", "Marginal", "حدّي"], ["#D7301F", "Do not spray", "لا ترش"]] },
];
export const layerOf = (id: LayerId) => LAYERS.find((l) => l.id === id)!;

export type Grid = { cols: number; rows: number; west: number; south: number; east: number; north: number; places: Place[] };

/** Bilinear value of the grid at lon/lat (row 0 = south). */
export function sample(g: Grid, vals: number[], lon: number, lat: number): number {
  const fx = ((lon - g.west) / (g.east - g.west)) * (g.cols - 1);
  const fy = ((lat - g.south) / (g.north - g.south)) * (g.rows - 1);
  const x0 = Math.max(0, Math.min(g.cols - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(g.rows - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
  const v = (x: number, y: number) => vals[y * g.cols + x];
  return (v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx) * (1 - ty) + (v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx) * ty;
}

const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];

export type Style = { opacity: number; strength: number; edges: boolean; streaks: boolean };
export const DEFAULT_STYLE: Style = { opacity: 0.85, strength: 1, edges: false, streaks: true };

/** The middle and spread of an anomaly layer (the view's own median; spread at least a sensible minimum per unit). */
export function anomalyScale(def: LayerDef, vals: number[]) {
  const s = [...vals].sort((a, b) => a - b);
  const mid = s[Math.floor(s.length / 2)];
  const minSpread = def.id === "temperature" ? 2 : def.id === "wind" ? 5 : def.id === "humidity" ? 10 : 0.05;
  return { mid, spread: Math.max(minSpread, s[s.length - 1] - mid, mid - s[0]) };
}

/** The colour of a value on a fixed scale (linear between stops, held at the ends). */
export function scaleColor(stops: [number, string][], v: number): [number, number, number] {
  if (!(v >= stops[0][0])) return hex(stops[0][1]) as [number, number, number];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i];
      const t = (v - a) / (b - a || 1), x = hex(ca), y = hex(cb);
      return [0, 1, 2].map((k) => Math.round(x[k] + (y[k] - x[k]) * t)) as [number, number, number];
    }
  }
  return hex(stops[stops.length - 1][1]) as [number, number, number];
}

/** RGBA of one value of a layer. */
export function rgba(def: LayerDef, v: number, scale: { mid: number; spread: number } | null, st: Style): [number, number, number, number] {
  if (def.kind === "scale") return Number.isFinite(v) ? [...scaleColor(def.stops!, v), Math.round(255 * st.opacity)] as [number, number, number, number] : [0, 0, 0, 0];
  if (def.kind === "cloud") return v < 20 ? [0, 0, 0, 0] : [255, 255, 255, Math.round(255 * Math.min(1, (v - 20) / 80) * 0.9 * st.opacity)];
  if (def.kind === "mask" && def.stops) { // rain: transparent where dry, fading in from 0.05 mm/h, stronger as it gets heavier
    if (!(v >= 0.05)) return [0, 0, 0, 0];
    const k = Math.min(1, Math.log10(v / 0.05 + 1) / Math.log10(4 / 0.05 + 1)); // 0 at none … 1 from 4 mm/h
    return [...scaleColor(def.stops, v), Math.round(255 * st.opacity * (0.28 + 0.62 * k))] as [number, number, number, number];
  }
  if (def.kind === "mask") { const c = def.color!(v); return c ? [...hex(c), Math.round(255 * st.opacity)] as [number, number, number, number] : [0, 0, 0, 0]; }
  const d = (v - scale!.mid) / scale!.spread;
  const a = Math.min(1, Math.abs(d) * st.strength);
  if (a < 0.08) return [0, 0, 0, 0];
  return [...hex(d > 0 ? def.pair![0] : def.pair![1]), Math.round(255 * a * st.opacity)] as [number, number, number, number];
}
