import { useSyncExternalStore } from "react";
import type { FieldIndex } from "./indices";

/**
 * Each field's own view: the index, the date (scene) and the scale (Classes / Contrast) and image resolution the user
 * last chose for that field. A field opens with its own view and the farm map draws it that way, so changing one
 * field never changes another. Kept in this browser.
 */
export type FieldView = { index?: FieldIndex; scene_id?: string; date?: string; value?: number; contrast?: boolean; res?: 10 | 5 | 2.5; detail?: 5 | 10 | 15 };

const KEY = "ags.fieldView.v1";
let views: Record<string, FieldView> = read();
const subs = new Set<() => void>();

function read(): Record<string, FieldView> {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}

export function fieldView(id: string | null | undefined): FieldView {
  return (id && views[id]) || {};
}

export function setFieldView(id: string, patch: Partial<FieldView>) {
  const cur = views[id] ?? {};
  const next = { ...cur, ...patch };
  if (JSON.stringify(next) === JSON.stringify(cur)) return;
  views = { ...views, [id]: next };
  try { localStorage.setItem(KEY, JSON.stringify(views)); } catch { /* storage blocked: kept for this visit */ }
  subs.forEach((f) => f());
}

/** The boundary changed: the chosen date belonged to the old shape's analysis; the index and scale stay. */
export function forgetFieldDate(id: string) {
  const v = views[id];
  if (v?.scene_id) setFieldView(id, { scene_id: undefined, date: undefined, value: undefined });
}

export function useFieldViews(): Record<string, FieldView> {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => views, () => views);
}
