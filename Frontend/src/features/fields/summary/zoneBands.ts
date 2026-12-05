import type { VraInfo } from "../tabs/Vra";

/** How many rate zones the VRA potential supports: one rate when the field is even. */
export const vraZones = (pct: number | null) => (pct == null ? 0 : pct < 35 ? 1 : pct < 70 ? 2 : 3);

const LOW = "#C92A2A", MID = "#F08C00", HIGH = "#2B8A3E", NONE = "#C9CFCB";
/** Colour of a zone from how far it sits from the field mean: below it red, near it amber, above it green. */
const zoneColor = (rel: number) => (rel <= -5 ? LOW : rel >= 5 ? HIGH : MID);

type Band = { share: number; fill: string };
/** The field's zones, weakest first: the real zones of the analysis (their area and how they yield), or, without
 * a zone map, as many equal bands as the potential supports. */
export function vraBands(v: VraInfo | null): Band[] {
  if (!v) return [{ share: 1, fill: NONE }];
  const real = v.zones.filter((z) => z.rel != null && z.share > 0);
  if (v.source === "zones" && real.length) {
    const total = real.reduce((s, z) => s + z.share, 0);
    const bands = [...real].sort((a, b) => (a.rel as number) - (b.rel as number)).map((z) => ({ share: z.share / total, fill: zoneColor(z.rel as number) }));
    // neighbours of one colour read as one zone
    return bands.reduce<Band[]>((out, b) => { const l = out[out.length - 1]; if (l && l.fill === b.fill) l.share += b.share; else out.push({ ...b }); return out; }, []);
  }
  const n = vraZones(v.pct);
  const fills = n === 3 ? [LOW, MID, HIGH] : n === 2 ? [MID, HIGH] : [HIGH];
  return fills.map((fill) => ({ share: 1 / fills.length, fill }));
}

export type Sky = "sun" | "cloud" | "rain" | "wind";
