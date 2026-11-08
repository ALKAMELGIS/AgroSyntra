import type { FieldT } from "@/lib/api";
import { date, ha } from "@/lib/format";
import { currentCrop } from "./crops";
import type { FieldMapLabel } from "./workspace";

export function primaryCrop(field: FieldT): string {
  const c = currentCrop(field);
  return c?.crop?.trim() || "—";
}

export function fieldMapLabelText(field: FieldT, mode: FieldMapLabel): string {
  switch (mode) {
    case "field_name":
    case "name_area":
      return field.name;
    case "crop":
      return primaryCrop(field);
    case "area":
      return ha(field.area_ha);
    case "none":
      return "";
    default:
      return field.name;
  }
}

/** Text shown on the map when a date/yield layer is active (selected field emphasis). */
export function fieldAttributeLabel(
  field: FieldT,
  layer: "planting" | "harvest" | "yield",
): string {
  const c = currentCrop(field);
  if (layer === "planting") return c?.sowing_date ? date(c.sowing_date) : "—";
  if (layer === "harvest") return c?.harvest_date ? date(c.harvest_date) : "—";
  if (c?.actual_yield_t_ha != null) return `${c.actual_yield_t_ha} t/ha`;
  if (c?.expected_yield_t_ha != null) return `${c.expected_yield_t_ha} t/ha (exp.)`;
  return "—";
}
