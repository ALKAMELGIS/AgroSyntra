/**
 * Crop-weather rules for one hour (or one day) at one place. Pure functions; every rule is shown in the UI as written here.
 * Risk scores are 0 (none) … 1 (severe / likely); 0.5 = watch.
 */

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

/** 0 at 30 °C, 1 at 40 °C. */
export const heatRisk = (t: number) => clamp((t - 30) / 10);
/** 0 above 4 °C, 1 at or below 0 °C. */
export const frostRisk = (t: number) => clamp((4 - t) / 4);
/** A wet leaf hour: (RH ≥ 90 % or rain ≥ 0.1 mm) and 10 ≤ T ≤ 28 °C. */
export const wetHour = (t: number, rh: number, rain: number) => (rh >= 90 || rain >= 0.1) && t >= 10 && t <= 28;

export type Hour = { t: number; rh: number; rain: number; wind: number; gust: number | null };

export type SprayVerdict = { score: 0 | 0.5 | 1; reason: "" | "rain" | "wind" | "gusts" | "heat" | "calm" | "warm" };
/** Do not spray (1): rain ≥ 0.2 mm, wind > 20 km/h, gusts > 35, T > 32 °C. Marginal (0.5): wind < 3 or > 15, T > 28, gusts > 25. */
export function spray(h: Hour): SprayVerdict {
  const g = h.gust ?? 0;
  if (h.rain >= 0.2) return { score: 1, reason: "rain" };
  if (h.wind > 20) return { score: 1, reason: "wind" };
  if (g > 35) return { score: 1, reason: "gusts" };
  if (h.t > 32) return { score: 1, reason: "heat" };
  if (h.wind < 3) return { score: 0.5, reason: "calm" };
  if (h.wind > 15) return { score: 0.5, reason: "wind" };
  if (h.t > 28) return { score: 0.5, reason: "warm" };
  if (g > 25) return { score: 0.5, reason: "gusts" };
  return { score: 0, reason: "" };
}

/** How long the verdict of hour `from` lasts: the index of the first later hour with another score (or the end). */
export function sprayUntil(hours: Hour[], from = 0): number {
  const s = spray(hours[from]).score;
  let i = from + 1;
  while (i < hours.length && spray(hours[i]).score === s) i++;
  return i;
}

/** Share of wet leaf hours in the last 12 (disease layer). */
export function wetShare(hours: Hour[]) {
  const last = hours.slice(-12);
  return last.length ? last.filter((h) => wetHour(h.t, h.rh, h.rain)).length / last.length : 0;
}

// ── disease models: the hours of one day → 0 / 0.5 / 1 ──────────────────────────────────────────
export type DiseaseModel = { id: string; en: string; ar: string; ruleEn: string; ruleAr: string; day: (day: Hour[], prev?: Hour[]) => 0 | 0.5 | 1 };

const hoursIn = (d: Hour[], test: (h: Hour) => boolean) => d.filter(test).length;
const huttonDay = (d: Hour[]) => d.length > 0 && Math.min(...d.map((h) => h.t)) >= 10 && hoursIn(d, (h) => h.rh >= 90) >= 6;
const wetBand = (lo: number, hi: number, rh?: number) => (h: Hour) => h.t >= lo && h.t <= hi && (rh != null ? h.rh >= rh : wetHour(h.t, h.rh, h.rain));
const steps = (n: number, high: number, mid: number): 0 | 0.5 | 1 => (n >= high ? 1 : n >= mid ? 0.5 : 0);

export const DISEASES: Record<string, DiseaseModel> = {
  hutton: { id: "hutton", en: "Late blight (Hutton)", ar: "اللفحة المتأخرة (هَتن)", ruleEn: "A day with Tmin ≥ 10 °C and ≥ 6 h at RH ≥ 90 % = watch; two such days in a row = infection likely",
    ruleAr: "يوم بحرارة صغرى ≥ 10 °م و6 ساعات أو أكثر برطوبة ≥ 90 % = مراقبة؛ يومان متتاليان = إصابة محتملة",
    day: (d, prev) => (huttonDay(d) ? (prev && huttonDay(prev) ? 1 : 0.5) : 0) },
  downy_grape: { id: "downy_grape", en: "Downy mildew (10-10-24)", ar: "البياض الزغبي (10-10-24)", ruleEn: "≥ 10 mm rain in 24 h with T ≥ 10 °C = infection likely; ≥ 5 mm = watch",
    ruleAr: "مطر ≥ 10 مم خلال 24 ساعة مع حرارة ≥ 10 °م = إصابة محتملة؛ ≥ 5 مم = مراقبة",
    day: (d) => { const r = d.reduce((s, h) => s + h.rain, 0); const warm = d.some((h) => h.t >= 10); return !warm ? 0 : r >= 10 ? 1 : r >= 5 ? 0.5 : 0; } },
  rust: { id: "rust", en: "Rust", ar: "الصدأ", ruleEn: "≥ 6 wet hours at 10–25 °C = infection likely; ≥ 3 = watch", ruleAr: "6 ساعات ابتلال أو أكثر عند 10–25 °م = إصابة محتملة؛ 3 = مراقبة",
    day: (d) => steps(hoursIn(d, wetBand(10, 25)), 6, 3) },
  leaf_blight: { id: "leaf_blight", en: "Leaf blight", ar: "لفحة الأوراق", ruleEn: "≥ 11 h at RH ≥ 90 % at 18–30 °C = infection likely; ≥ 6 = watch", ruleAr: "11 ساعة أو أكثر برطوبة ≥ 90 % عند 18–30 °م = إصابة محتملة؛ 6 = مراقبة",
    day: (d) => steps(hoursIn(d, wetBand(18, 30, 90)), 11, 6) },
  downy_onion: { id: "downy_onion", en: "Onion downy mildew", ar: "البياض الزغبي للبصل", ruleEn: "≥ 6 h at RH ≥ 95 % at 4–24 °C = infection likely; ≥ 3 = watch", ruleAr: "6 ساعات أو أكثر برطوبة ≥ 95 % عند 4–24 °م = إصابة محتملة؛ 3 = مراقبة",
    day: (d) => steps(hoursIn(d, wetBand(4, 24, 95)), 6, 3) },
  leaf: { id: "leaf", en: "Leaf disease", ar: "أمراض الأوراق", ruleEn: "≥ 6 wet hours at 10–28 °C = infection likely; ≥ 3 = watch", ruleAr: "6 ساعات ابتلال أو أكثر عند 10–28 °م = إصابة محتملة؛ 3 = مراقبة",
    day: (d) => steps(hoursIn(d, wetBand(10, 28)), 6, 3) },
};

/** The disease model for a crop name (English or Arabic). */
export function diseaseFor(crop: string | null | undefined): DiseaseModel {
  const c = (crop ?? "").toLowerCase();
  const has = (...w: string[]) => w.some((x) => c.includes(x));
  if (has("potato", "tomato", "بطاطس", "بطاطا", "طماطم", "بندورة")) return DISEASES.hutton;
  if (has("grape", "vine", "عنب")) return DISEASES.downy_grape;
  if (has("wheat", "barley", "قمح", "شعير")) return DISEASES.rust;
  if (has("maize", "corn", "sorghum", "ذرة", "سورغم")) return DISEASES.leaf_blight;
  if (has("onion", "بصل")) return DISEASES.downy_onion;
  return DISEASES.leaf;
}

// ── water and growth ─────────────────────────────────────────────────────────────────────────────
/** Crop coefficient from NDVI: clamp(1.25·NDVI + 0.1, 0.15, 1.2). */
export const kcFromNdvi = (ndvi: number) => clamp(1.25 * ndvi + 0.1, 0.15, 1.2);
/** Crop water use: mm = ET₀ × Kc; m³ for the field = mm × ha × 10. */
export const etc = (et0: number, kc: number, ha: number) => { const mm = et0 * kc; return { mm, m3: mm * ha * 10 }; };
/** Growing degree days: Σ max(0, (Tmax + Tmin)/2 − base). */
export const gdd = (days: { tmax: number; tmin: number }[], base: number) => days.reduce((s, d) => s + Math.max(0, (d.tmax + d.tmin) / 2 - base), 0);
/** Water balance: cumulative rain − cumulative ET₀. */
export const waterBalance = (days: { rain: number; et0: number }[]) => days.reduce((s, d) => s + d.rain - d.et0, 0);

/** Class word of a 0–1 risk. */
export const riskClass = (v: number): "low" | "mild" | "high" | "severe" => (v < 0.25 ? "low" : v < 0.5 ? "mild" : v < 0.75 ? "high" : "severe");
