import { useMemo } from "react";
import type { FieldT, Operation } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import type { RotCrop, RotData, RotNote, RotSeason } from "../fields/CropRotation";

export type Member = { user_id: string; email: string; full_name: string };
export type Op = Operation & { assignee_id?: string | null };

export const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export const dm = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en-GB", { day: "numeric", month: "short" });
export const KIND: Record<string, [string, string]> = {
  tillage: ["Tillage", "حراثة"], planting: ["Planting", "زراعة"], fertilizing: ["Fertilizing", "تسميد"], spraying: ["Spraying", "رش"],
  irrigation: ["Irrigation", "ري"], harvest: ["Harvest", "حصاد"], scouting: ["Scouting", "كشف ميداني"], other: ["Work", "عمل"],
};
export const kindLabel = (k: string) => L(...(KIND[k] ?? KIND.other));
export const opDate = (o: Op) => o.completed_date ?? o.planned_date;
export const isLate = (o: Op) => o.status === "planned" && !!o.planned_date && o.planned_date < today();

export type FieldPlan = {
  field: FieldT; crops: RotCrop[]; prev: string | null; notes: RotNote[]; worst: RotNote["level"] | null; out: boolean;
  ops: Op[]; late: number; target: number | null; production: number | null;
};

/** One season of the farm: its fields with their crops, rotation verdicts and work, for the plan and the schedule. */
export function usePlanning(seasonId: string | null) {
  const rot = useApi<RotData>("/rotation", []);
  const fields = useApi<FieldT[]>("/fields", []);
  const ops = useApi<Op[]>("/operations", []);
  const members = useApi<Member[]>("/orgs/current/members", []);
  const seasons = useMemo(() => [...(rot.data?.seasons ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date)), [rot.data]);
  const t = today();
  const season: RotSeason | null = useMemo(() => {
    if (!seasons.length) return null;
    return seasons.find((s) => s.id === seasonId) ?? seasons.find((s) => s.start_date <= t && t <= s.end_date) ?? seasons.find((s) => s.start_date > t) ?? seasons[seasons.length - 1];
  }, [seasons, seasonId, t]);
  const plans: FieldPlan[] = useMemo(() => {
    if (!season || !rot.data || !fields.data) return [];
    const idx = seasons.findIndex((s) => s.id === season.id);
    const prevSeason = idx > 0 ? seasons[idx - 1] : null;
    const cell = (fid: string, sid: string) => rot.data!.cells.find((c) => c.field_id === fid && c.season_id === sid)?.crops ?? [];
    return fields.data.filter((f) => f.status !== "archived").map((f) => {
      const crops = cell(f.id, season.id).filter((c) => c.crop);
      const prev = prevSeason ? cell(f.id, prevSeason.id).find((c) => c.crop)?.crop ?? null : null;
      const notes = rot.data!.notes?.[f.id]?.[season.id] ?? [];
      const worst = (["risk", "caution", "good"] as const).find((lv) => notes.some((n) => n.level === lv)) ?? null;
      const mine = (ops.data ?? []).filter((o) => o.field_id === f.id && o.status !== "cancelled" && !!opDate(o) && opDate(o)! >= season.start_date && opDate(o)! <= season.end_date)
        .sort((a, b) => opDate(a)!.localeCompare(opDate(b)!));
      const target = crops[0]?.expected_yield_t_ha ?? null;
      return { field: f, crops, prev, notes, worst, out: season.excluded_fields.includes(f.id), ops: mine, late: mine.filter(isLate).length, target, production: target ? Math.round(target * f.area_ha) : null };
    }).filter((p) => !p.out);
  }, [season, seasons, rot.data, fields.data, ops.data]);
  const names = useMemo(() => new Map((members.data ?? []).map((m) => [m.user_id, m.full_name || m.email])), [members.data]);
  return { rot, fields, ops, seasons, season, plans, names, loading: !rot.data || !fields.data || !ops.data, error: rot.error ?? fields.error ?? ops.error, reload: () => { void rot.reload(); void ops.reload(); void fields.reload(); } };
}

/** Ink that reads on a crop colour: dark on light crops, white on deep ones (WCAG luminance). */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const v = [0, 2, 4].map((i) => { const c = parseInt(m[1].slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  return lum > 0.18 ? "#0E1210" : "#fff";
}
