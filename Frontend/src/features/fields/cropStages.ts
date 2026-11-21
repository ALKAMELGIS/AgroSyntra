/** Crop development stages by accumulated growing degree-days (°C·d from sowing), from published extension tables.
 *  Each crop uses its own base temperature: the degree-days must be counted with the same base as the table.
 *  Values are averages for a typical variety; the real date shifts with variety, water and heat stress. */

export type CropStage = { key: string; en: string; ar: string; gdd: number };
export type CropStages = { crop: string; base: number; stages: CropStage[]; source: { label: string; url: string }; note: string };

const F2C = (dd: number) => Math.round((dd * 5) / 9); // °F·d → °C·d (same base, converted)

const TABLE: Record<string, CropStages> = {
  // Ohio State AGF-0101 (stage timing after Abendroth et al. 2011, Nielsen 2021): GDD °F, base 50 °F = 10 °C
  maize: {
    crop: "maize", base: 10,
    stages: [
      { key: "ve", en: "Emergence", ar: "الإنبات", gdd: F2C(100) },
      { key: "v6", en: "Six leaves (V6)", ar: "ست ورقات (V6)", gdd: F2C(592) },
      { key: "r1", en: "Tasselling · silking", ar: "التزهير · ظهور الحريرة", gdd: F2C(1420) },
      { key: "r5", en: "Dent (R5)", ar: "مرحلة التسنين (R5)", gdd: F2C(2324) },
      { key: "r6", en: "Black layer · maturity", ar: "الطبقة السوداء · النضج", gdd: F2C(2650) },
    ],
    source: { label: "Ohio State University Extension, AGF-0101", url: "https://ohioline.osu.edu/sites/ohioline/files/imce/Agriculture_and_Natural_Resources/AGF-0101-Table1e.pdf" },
    note: "Mid-season hybrid",
  },
  // USDA FAS Crop Explorer, winter/spring wheat stage model: GDD °C, base 0 °C
  wheat: {
    crop: "wheat", base: 0,
    stages: [
      { key: "em", en: "Emergence", ar: "الإنبات", gdd: 400 },
      { key: "jo", en: "Tillering · jointing", ar: "التفريع · الاستطالة", gdd: 685 },
      { key: "bo", en: "Booting", ar: "الانتفاخ", gdd: 875 },
      { key: "an", en: "Flowering", ar: "التزهير", gdd: 1075 },
      { key: "wr", en: "Waxy ripe", ar: "النضج الشمعي", gdd: 1575 },
      { key: "ma", en: "Maturity", ar: "النضج التام", gdd: 1825 },
    ],
    source: { label: "USDA FAS Crop Explorer, wheat growth stage model", url: "https://ipad.fas.usda.gov/cropexplorer/Definitions/csww.htm" },
    note: "Winter and spring wheat",
  },
  // Oklahoma State PSS-2134 (mid-South research): DD60 = °F·d above 60 °F (15.6 °C); mid-points of the ranges
  cotton: {
    crop: "cotton", base: 15.6,
    stages: [
      { key: "em", en: "Emergence", ar: "الإنبات", gdd: F2C(55) },
      { key: "sq", en: "First square", ar: "أول برعم زهري", gdd: F2C(505) },
      { key: "fl", en: "First flower", ar: "أول زهرة", gdd: F2C(812) },
      { key: "ob", en: "First open boll", ar: "أول لوزة متفتحة", gdd: F2C(1712) },
      { key: "hv", en: "Ready to harvest", ar: "جاهز للحصاد", gdd: F2C(2400) },
    ],
    source: { label: "Oklahoma State University Extension, utilizing heat units in cotton", url: "https://extension.okstate.edu/fact-sheets/utilizing-heat-units-in-oklahoma-cotton-production.html" },
    note: "Mid-South varieties",
  },
};

/** The stage table for a crop name as typed on the field ("Corn, grain", "Wheat, winter", "Cotton"…), or null. */
export function cropStagesFor(name: string | null | undefined): CropStages | null {
  const n = (name ?? "").toLowerCase();
  if (/\b(corn|maize)\b/.test(n) || n.includes("ذرة")) return TABLE.maize;
  if (/\bwheat\b/.test(n) || n.includes("قمح")) return TABLE.wheat;
  if (/\bcotton\b/.test(n) || n.includes("قطن")) return TABLE.cotton;
  return null;
}
