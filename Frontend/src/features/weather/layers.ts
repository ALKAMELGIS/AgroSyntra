import { hourAt, type Place } from "./openMeteo";
import { frostRisk, heatRisk, spray, wetShare } from "./rules";

/**
 * Weather layers, drawn the way forecasters draw them:
 * - mask: coloured only where the value matters (rain ≥ 0.1 mm/h in radar colours; risks above "low"), clear elsewhere;
 * - cloud: white where the sky is cloudy, clear sky stays clear;
 * - anomaly: warmer / cooler than the view's own middle in two colours, the satellite image showing through near the middle.
 */
export type LayerId = "temperature" | "wind" | "rain" | "clouds" | "humidity" | "heat" | "frost" | "disease" | "spray" | "et0";
export type LayerDef = {
  id: LayerId; en: string; ar: string; group: "weather" | "risk"; kind: "anomaly" | "mask" | "cloud"; unit: string;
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
  { id: "temperature", en: "Temperature", ar: "الحرارة", group: "weather", kind: "anomaly", unit: "°C", value: (p) => p.current.t, pair: ["#D7301F", "#2B8CBE"],
    ruleEn: "Air at 2 m, warmer / cooler than the middle of the view", ruleAr: "الهواء على ارتفاع 2 م، أدفأ / أبرد من وسط ما يظهر على الخريطة",
    legend: [["#2B8CBE", "Cooler", "أبرد"], ["transparent", "Middle", "الوسط"], ["#D7301F", "Warmer", "أدفأ"]] },
  { id: "wind", en: "Wind", ar: "الرياح", group: "weather", kind: "anomaly", unit: "km/h", value: (p) => p.current.wind, pair: ["#7B3294", "#5AAE61"],
    ruleEn: "Wind at 10 m, windier / calmer than the middle of the view; streaks flow with the wind", ruleAr: "الرياح على ارتفاع 10 م، أقوى / أهدأ من وسط ما يظهر؛ الخطوط تتحرك مع الرياح",
    legend: [["#5AAE61", "Calmer", "أهدأ"], ["transparent", "Middle", "الوسط"], ["#7B3294", "Windier", "أقوى"]] },
  { id: "rain", en: "Rain", ar: "المطر", group: "weather", kind: "mask", unit: "mm/h", value: (p) => p.current.rain, color: radar,
    ruleEn: "Rain this hour, shown from 0.1 mm/h", ruleAr: "المطر في هذه الساعة، يظهر من 0.1 مم/ساعة",
    legend: [["#9BE15D", "0.1", "0.1"], ["#3CB44B", "0.5", "0.5"], ["#FFE119", "2", "2"], ["#F58231", "5", "5"], ["#E6194B", "10+", "10+"]] },
  { id: "clouds", en: "Clouds", ar: "الغيوم", group: "weather", kind: "cloud", unit: "%", value: (p) => p.current.cloud,
    ruleEn: "Cloud cover; clear sky stays clear", ruleAr: "نسبة الغيوم؛ السماء الصافية تبقى صافية",
    legend: [["rgba(255,255,255,.25)", "30 %", "30 %"], ["rgba(255,255,255,.55)", "60 %", "60 %"], ["rgba(255,255,255,.85)", "100 %", "100 %"]] },
  { id: "humidity", en: "Humidity", ar: "الرطوبة", group: "weather", kind: "anomaly", unit: "%", value: (p) => p.current.rh, pair: ["#2166AC", "#D8A13A"],
    ruleEn: "Relative humidity, more humid / drier than the middle of the view", ruleAr: "الرطوبة النسبية، أرطب / أجف من وسط ما يظهر",
    legend: [["#D8A13A", "Drier", "أجف"], ["transparent", "Middle", "الوسط"], ["#2166AC", "More humid", "أرطب"]] },
  { id: "et0", en: "ET₀", ar: "التبخر-نتح ET₀", group: "weather", kind: "anomaly", unit: "mm/h", value: (p) => p.hourly.et0[now(p)] ?? 0, pair: ["#D95F0E", "#2C7FB8"],
    ruleEn: "Reference evapotranspiration (FAO-56) this hour, higher / lower than the middle of the view", ruleAr: "التبخر-نتح المرجعي (FAO-56) في هذه الساعة، أعلى / أقل من وسط ما يظهر",
    legend: [["#2C7FB8", "Lower", "أقل"], ["transparent", "Middle", "الوسط"], ["#D95F0E", "Higher", "أعلى"]] },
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
export const DEFAULT_STYLE: Style = { opacity: 0.75, strength: 1, edges: false, streaks: true };

/** The middle and spread of an anomaly layer (the view's own median; spread at least a sensible minimum per unit). */
export function anomalyScale(def: LayerDef, vals: number[]) {
  const s = [...vals].sort((a, b) => a - b);
  const mid = s[Math.floor(s.length / 2)];
  const minSpread = def.id === "temperature" ? 2 : def.id === "wind" ? 5 : def.id === "humidity" ? 10 : 0.05;
  return { mid, spread: Math.max(minSpread, s[s.length - 1] - mid, mid - s[0]) };
}

/** RGBA of one value of a layer. */
export function rgba(def: LayerDef, v: number, scale: { mid: number; spread: number } | null, st: Style): [number, number, number, number] {
  if (def.kind === "cloud") return v < 20 ? [0, 0, 0, 0] : [255, 255, 255, Math.round(255 * Math.min(1, (v - 20) / 80) * 0.9 * st.opacity)];
  if (def.kind === "mask") { const c = def.color!(v); return c ? [...hex(c), Math.round(255 * st.opacity)] as [number, number, number, number] : [0, 0, 0, 0]; }
  const d = (v - scale!.mid) / scale!.spread;
  const a = Math.min(1, Math.abs(d) * st.strength);
  if (a < 0.08) return [0, 0, 0, 0];
  return [...hex(d > 0 ? def.pair![0] : def.pair![1]), Math.round(255 * a * 0.85 * st.opacity)] as [number, number, number, number];
}
