import { currentLang } from "@/lib/i18n";

/** A greenhouse = a field (its polygon, farm, crops, operations, notes, sensors) + this profile. */
export type Greenhouse = {
  id: string; field_id: string; location_id?: string | null; name: string; farm_id: string | null; area_m2: number; bbox: [number, number, number, number]; files: number; plant_density: number | null;
  code: string; gh_type: string; structure_type: string; status: Status; manager: string; supervisor: string; registered_on: string | null;
  total_area_m2: number | null; cultivated_m2: number | null; length_m: number | null; width_m: number | null; height_m: number | null;
  sections: number | null; rows: number | null; plants: number | null; production_system: string; structure_material: string; roof_type: string;
  ventilation: string; shading: string; infrastructure: string[]; notes: string;
};
export type Status = "active" | "idle" | "cleaning" | "maintenance" | "closed";
export type Attachment = { id: string; category: string; caption: string; filename: string; content_type: string; size: number; created_at: string; url: string; uploaded_by: string | null };

export const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

type Opt = { id: string; en: string; ar: string };
const opts = (rows: [string, string, string][]): Opt[] => rows.map(([id, en, ar]) => ({ id, en, ar }));
export const label = (list: Opt[], id: string) => { const o = list.find((x) => x.id === id); return o ? L(o.en, o.ar) : id; };

export const TYPES = opts([["glasshouse", "Glasshouse", "بيت زجاجي"], ["plastic", "Plastic greenhouse", "بيت بلاستيكي"], ["net_house", "Net house", "بيت شبكي"],
  ["shade_house", "Shade house", "بيت تظليل"], ["hydroponic", "Hydroponic greenhouse", "بيت مائي (هيدروبونيك)"], ["cea", "Controlled environment", "زراعة بيئة محكومة"]]);
export const STATUSES = opts([["active", "Active", "نشط"], ["idle", "Idle", "متوقف"], ["cleaning", "Cleaning", "تنظيف"], ["maintenance", "Maintenance", "صيانة"], ["closed", "Closed", "مغلق"]]);
export const SYSTEMS = opts([["soil", "Soil", "تربة"], ["hydroponic", "Hydroponic", "مائي"], ["coco_peat", "Coco peat", "ألياف جوز الهند"], ["rockwool", "Rockwool", "صوف صخري"],
  ["perlite", "Perlite", "بيرلايت"], ["mixed", "Mixed", "مختلط"], ["other", "Other", "أخرى"]]);
export const INFRA = opts([["drip", "Drip irrigation", "ري بالتنقيط"], ["fertigation", "Fertigation unit", "وحدة تسميد"], ["cooling_pad", "Cooling pad", "خلايا تبريد"],
  ["fans", "Fans", "مراوح"], ["heating", "Heating", "تدفئة"], ["climate_sensors", "Climate sensors", "حساسات مناخ"], ["shade_net", "Shade net", "شبك تظليل"],
  ["lighting", "Grow lights", "إضاءة نمو"], ["co2", "CO₂ dosing", "حقن CO₂"], ["water_tank", "Water tank", "خزان مياه"], ["ro", "RO / water treatment", "تحلية / معالجة مياه"], ["camera", "Camera", "كاميرا"]]);
export const CATEGORIES = opts([["photo", "Photo", "صورة"], ["drawing", "Drawing", "مخطط"], ["layout", "Layout", "توزيع"], ["equipment", "Equipment", "معدّات"],
  ["inspection", "Inspection", "تفتيش"], ["general", "General", "عام"], ["other", "Other", "أخرى"]]);

/** Thematic colour of a greenhouse on the map, by its status (data colours, not interface chrome). */
export const STATUS_COLOR: Record<Status, string> = { active: "#2E9E5B", idle: "#98A2B3", cleaning: "#E0A100", maintenance: "#E36414", closed: "#667085" };

export const m2 = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v).toLocaleString(currentLang() === "ar" ? "ar" : "en")} m²`);
export const n = (v: number | null | undefined, unit = "") => (v == null ? "—" : `${v.toLocaleString(currentLang() === "ar" ? "ar" : "en", { maximumFractionDigits: 2 })}${unit}`);
