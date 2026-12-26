import { RotateCcw } from "lucide-react";
import { useMemo, type ReactElement } from "react";
import type { SceneCandidate, ZoneMapT } from "@/lib/api";
import { num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import { zonePalette } from "@/gis/mapStyle";
import { partsOf, sharesOf, type PartId, type Where, type ZoneGrid, type ZoneView } from "./zoneView";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** The productivity map at a glance, drawn as farming: the field as a centre-pivot circle whose crop rows show the parts
 *  that stayed strong, stayed average, stayed weak or changed between seasons, and each season as a wheat stalk as tall
 *  as the share of its clear images used. Tapping a part or a stalk shows it on the map (shared view, ./zoneView); each
 *  card has its own button back to its default. Colours are the zone colours: strong = top zone green, weak = bottom
 *  zone red. */

type Part = { id: PartId; label: string; color: string; pct: number; ha: number; hint: string };

const AR_PART: Record<PartId, string> = { high: "قوي كل سنة", mid: "متوسط كل سنة", low: "ضعيف كل سنة", varies: "يتغير بين المواسم" };
const AR_HINT: Record<PartId, string> = {
  high: "إنتاج جيد في كل موسم: هنا المعدل الأعلى.", mid: "ثابت وقريب من متوسط الحقل: أبقِ المعدل العادي.",
  low: "ضعيف في كل موسم: افحص التربة والماء والصرف قبل زيادة المدخلات.", varies: "قوي في سنوات وضعيف في أخرى: استخدم المعدل العادي وراقب الموسم.",
};
const PART_LOOK: Record<PartId, { label: string; hint: string }> = {
  high: { label: "Strong every year", hint: "Yields well in every season: the place for the higher rate." },
  mid: { label: "Average every year", hint: "Steady, near the field average: keep the standard rate." },
  low: { label: "Weak every year", hint: "Low in every season: check soil, water and drainage before adding inputs." },
  varies: { label: "Changes yearly", hint: "Strong some years, weak in others: use the normal rate and watch the season." },
};
function partColor(id: PartId, n: number): string {
  const pal = zonePalette(n);
  return id === "high" ? pal[pal.length - 1] : id === "low" ? pal[0] : id === "mid" ? "#FEE08B" : "#7D8781";
}
export const partName = (id: PartId) => L(PART_LOOK[id].label, AR_PART[id]);

/** Each part's area: from the pixel grid when the map has one, else from each zone's stable share. */
function useParts(zm: ZoneMapT, grid: ZoneGrid | null | undefined): { parts: Part[]; stable: number | null } {
  return useMemo(() => {
    const n = zm.n_zones;
    let acc: Record<PartId, number> | null = grid ? partsOf(grid) : null;
    let total = acc ? Object.values(acc).reduce((s, v) => s + v, 0) : 0;
    if (!acc) {
      total = zm.zones.reduce((s, z) => s + z.area_ha, 0) || zm.total_area_ha || 0;
      const a: Record<PartId, number> = { high: 0, mid: 0, low: 0, varies: 0 };
      let known = false;
      for (const z of zm.zones) {
        if (z.stable_pct == null) { a.varies += z.area_ha; continue; }
        known = true;
        const st = (z.area_ha * z.stable_pct) / 100;
        const where: PartId = z.zone_class > (n + 1) / 2 ? "high" : z.zone_class < (n + 1) / 2 ? "low" : "mid";
        a[where] += st;
        a.varies += z.area_ha - st;
      }
      acc = known ? a : null;
    }
    if (!acc || !total) return { parts: [], stable: zm.stats.stable_pct ?? null };
    const ids: PartId[] = ["high", "mid", "low", "varies"];
    const parts = ids.filter((id) => id !== "mid" || acc![id] > 0).map((id) => ({
      id, label: partName(id), hint: L(PART_LOOK[id].hint, AR_HINT[id]), color: partColor(id, n), ha: acc![id], pct: (acc![id] / total) * 100,
    }));
    return { parts, stable: ((total - acc.varies) / total) * 100 };
  }, [zm, grid]);
}

/** Season label from its images' dates: "2024/25" across a new year, else "2025". */
function seasonLabel(dates: string[]): string {
  const ys = dates.map((d) => Number(d.slice(0, 4))).sort();
  const a = ys[0], b = ys[ys.length - 1];
  return a === b ? String(a) : `${a}/${String(b).slice(2)}`;
}

function PivotField({ parts, sel, onPick }: { parts: Part[]; sel: PartId | null; onPick: (p: PartId) => void }) {
  const on = (id: PartId) => (sel ? sel === id : id !== "varies");
  const rings: ReactElement[] = [];
  for (let r = 14; r <= 86; r += 8) {
    const C = 2 * Math.PI * r;
    let acc = 0;
    for (const p of parts) {
      const len = (p.pct / 100) * C, gap = len > 4 ? 2.5 : 0;
      if (len > 0.05) {
        rings.push(<circle key={`${r}${p.id}`} cx="100" cy="100" r={r} fill="none" stroke={p.color} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={`${Math.max(len - gap, 0.1)} ${C - len + gap}`} strokeDashoffset={-acc} transform="rotate(-90 100 100)"
          opacity={on(p.id) ? 1 : 0.25} className="ps-hit" onClick={() => onPick(p.id)} />);
      }
      acc += len;
    }
  }
  let start = 0, mid = 0;
  for (const p of parts) {
    if ((sel && p.id === sel) || (!sel && p.id === parts[0].id)) { mid = start + (sel ? p.pct / 2 : parts.filter((q) => q.id !== "varies").reduce((s, q) => s + q.pct, 0) / 2); break; }
    start += p.pct;
  }
  const a = (mid / 100) * 2 * Math.PI - Math.PI / 2;
  return (
    <svg viewBox="0 0 200 200" className="ps-pivot" role="img" aria-label="Field parts by stability">
      <circle cx="100" cy="100" r="92" style={{ fill: "var(--surface)" }} />
      {rings}
      <line x1="100" y1="100" x2={(100 + 86 * Math.cos(a)).toFixed(1)} y2={(100 + 86 * Math.sin(a)).toFixed(1)} style={{ stroke: "var(--text)" }} strokeWidth="2.5" strokeLinecap="round" opacity=".85" />
      <circle cx="100" cy="100" r="9" style={{ fill: "var(--surface)", stroke: "var(--text)" }} strokeWidth="2" />
    </svg>
  );
}

function Stalk({ pct, on }: { pct: number; on: boolean }) {
  const top = 148 - (pct / 100) * 104;
  const ly = top + (148 - top) * 0.55;
  const grains: { x: number; y: number; a: number }[] = [];
  for (let k = 0; k < 5; k++) grains.push({ x: 25, y: top - 4 - k * 9, a: -22 }, { x: 35, y: top - 4 - k * 9, a: 22 });
  grains.push({ x: 30, y: top - 49, a: 0 });
  const [stem, leaf, grain] = on ? ["#7FB069", "#5E9C4E", "#E8C766"] : ["#C2C9C4", "#CBD1CD", "#D3D8D4"];
  return (
    <svg viewBox="0 0 60 150" className="ps-stalk" aria-hidden>
      <line x1="30" y1="148" x2="30" y2={top} stroke={stem} strokeWidth="3" strokeLinecap="round" />
      <path d={`M30 ${ly} Q14 ${ly - 14} 8 ${ly - 30} Q22 ${ly - 18} 30 ${ly - 6} Z`} fill={leaf} />
      <path d={`M30 ${ly + 14} Q46 ${ly} 52 ${ly - 16} Q38 ${ly - 4} 30 ${ly + 8} Z`} fill={leaf} />
      {grains.map((g, i) => <ellipse key={i} cx={g.x} cy={g.y} rx="4.2" ry="7" fill={grain} transform={`rotate(${g.a} ${g.x} ${g.y})`} />)}
    </svg>
  );
}

function ResetButton({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className="ps-reset" disabled={!on} onClick={onClick} aria-label={label} title={label}>
      <RotateCcw size={13} aria-hidden />
    </button>
  );
}

export type SeasonItem = { label: string; used: number; total: number; pct: number; gridIndex: number };

/** The seasons of the map: the grid's own seasons when it has them (so a stalk can show its season on the map), joined
 *  with how many clear images each one used. */
function useSeasons(scenes: SceneCandidate[], grid: ZoneGrid | null | undefined): SeasonItem[] {
  return useMemo(() => {
    const by = new Map<string, SceneCandidate[]>();
    for (const sc of scenes) {
      const k = String(sc.season ?? sc.date.slice(0, 4));
      by.set(k, [...(by.get(k) ?? []), sc]);
    }
    const list = [...by.values()].map((l) => {
      const used = l.filter((s) => s.status !== "skipped").length;
      // the server names a season from the dates it used, so the same name is needed to find it in the grid
      // (from all dates a season over the new year, e.g. 2024/25, could read differently and its stalk would not open)
      const usedDates = l.filter((s) => s.status !== "skipped").map((s) => s.date);
      return { label: seasonLabel(l.map((s) => s.date)), key: usedDates.length ? seasonLabel(usedDates) : null, year: l[0].date.slice(0, 4),
        used, total: l.length, pct: l.length ? (used / l.length) * 100 : 0, gridIndex: -1 };
    });
    for (const s of list) {
      const gs = grid?.seasons ?? [];
      let i = gs.findIndex((g) => g.label === s.key || g.label === s.label);
      // last resort: one grid season that starts in the same year
      if (i < 0 && s.used > 0) { const m = gs.map((g, k) => (g.label.startsWith(s.year) ? k : -1)).filter((k) => k >= 0); if (m.length === 1) i = m[0]; }
      s.gridIndex = i;
    }
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [scenes, grid]);
}

export function ProductivitySummary({ zm, scenes, grid, zv, where }: {
  zm: ZoneMapT; scenes: SceneCandidate[]; grid: ZoneGrid | null | undefined; zv: ZoneView; where: Where | null;
}) {
  const { parts, stable } = useParts(zm, grid);
  const seasons = useSeasons(scenes, grid);
  const v = zv.view;
  const sel = v.sel?.type === "part" ? v.sel.id : null;
  const cur = sel ? parts.find((p) => p.id === sel) ?? null : null;
  const curS = v.season >= 0 ? seasons.find((s) => s.gridIndex === v.season) ?? null : null;
  const usedAll = seasons.reduce((s, x) => s + x.used, 0), totalAll = seasons.reduce((s, x) => s + x.total, 0);
  const pal = zonePalette(zm.n_zones);
  const bar = useMemo(() => {
    if (grid) return sharesOf(grid, v.season).map((s, i) => ({ color: pal[i], pct: s.pct }));
    const total = zm.zones.reduce((s, z) => s + z.area_ha, 0) || 1;
    return pal.map((c, i) => ({ color: c, pct: (zm.zones.filter((z) => z.zone_class === i + 1).reduce((s, z) => s + z.area_ha, 0) / total) * 100 }));
  }, [grid, v.season, zm, pal]);
  const ha = L("ha", "هكتار");

  const partText = cur
    ? `${num(cur.ha, 1)} ${ha}${where ? ` · ${where.side}` : ""} · ${cur.hint}`
    : stable != null
      ? L(`${num(((stable / 100) * parts.reduce((s, p) => s + p.ha, 0)), 1)} ha keep their level every season. Tap a colour to see where.`,
        `${num(((stable / 100) * parts.reduce((s, p) => s + p.ha, 0)), 1)} هكتار تحافظ على مستواها كل موسم. اضغط لوناً لترى مكانه.`)
      : L("Areas of low and high productivity persisting from year to year.", "مناطق الإنتاج المرتفع والمنخفض الثابتة من سنة لأخرى.");
  const seasonText = curS
    ? (grid
      ? L(`${curS.used} of ${curS.total} clear images used. The map shows the field as it was that season.`, `استُخدمت ${curS.used} من ${curS.total} صور صافية. الخريطة تعرض الحقل كما كان في هذا الموسم.`)
      : L(`${curS.used} of ${curS.total} clear images used.`, `استُخدمت ${curS.used} من ${curS.total} صور صافية.`))
    : totalAll ? L(`${usedAll} of ${totalAll} clear images, by season. Tap a stalk to see that season on the map.`, `${usedAll} من ${totalAll} صورة صافية حسب الموسم. اضغط سنبلة لترى ذلك الموسم على الخريطة.`)
    : L("Number of seasons used in the calculation of the productivity map.", "عدد المواسم المستخدمة في حساب خريطة الإنتاجية.");

  return (
    <div className="ps-wrap"><div className="ps ps-grid">
      <section className="ps-card" aria-label={L("Field stable area", "مساحة الحقل الثابتة")}>
        <div className="ps-top">
          <b className="ps-big num">{cur ? num(cur.pct, 0) : stable != null ? num(stable, 0) : "—"}%</b>
          {parts.length ? <PivotField parts={parts} sel={sel} onPick={(p) => zv.toggle({ type: "part", id: p })} /> : null}
        </div>
        <strong className="ps-title">{cur ? cur.label : L("Field stable area", "مساحة الحقل الثابتة")}</strong>
        <p className="ps-text">{partText}</p>
        <div className="ps-chips" role="group" aria-label={L("Field parts", "أجزاء الحقل")}>
          {parts.map((p) => (
            <button key={p.id} type="button" aria-pressed={sel === p.id} title={`${p.label} · ${num(p.ha, 1)} ${ha}`} aria-label={`${p.label} · ${num(p.pct, 0)}%`}
              onClick={() => zv.toggle({ type: "part", id: p.id })}>
              <i style={{ background: p.color }} /><span className="num">{num(p.pct, 0)}%</span>
            </button>
          ))}
          <ResetButton on={!!sel} label={L("This card back to default: the whole field", "هذه البطاقة إلى الافتراضي: الحقل كاملاً")} onClick={() => zv.set({ sel: null })} />
        </div>
      </section>
      <section className="ps-card" aria-label={L("Seasons used", "المواسم المستخدمة")}>
        <div className="ps-top">
          <b className="ps-big num">{curS ? `${num(curS.pct, 0)}%` : <>{zm.stats.seasons_used ?? seasons.length}<em>/{zm.stats.seasons_available ?? seasons.length}</em></>}</b>
          {seasons.length > 0 && (
            <div className="ps-stalks">
              {seasons.map((s) => {
                const name = L(`Season ${s.label}: ${s.used} of ${s.total} images`, `موسم ${s.label}: ${s.used} من ${s.total} صور`);
                const on = curS === s;
                return (
                  <button key={s.label} type="button" aria-pressed={on} aria-label={name} disabled={s.gridIndex < 0}
                    title={s.gridIndex < 0 ? `${name} · ${L("rebuild the map to see it", "أعد بناء الخريطة لرؤيته")}` : name}
                    onClick={() => zv.set({ season: on ? -1 : s.gridIndex })}>
                    <Stalk pct={s.pct} on={!curS || on} />
                    <span className="num">{s.label.slice(2)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <strong className="ps-title">{curS ? L(`Season ${curS.label}`, `موسم ${curS.label}`) : L("Seasons used", "المواسم المستخدمة")}</strong>
        <p className="ps-text">{grid === null && !curS && seasons.length ? L("Rebuild the map to see each season on it.", "أعد بناء الخريطة لترى كل موسم عليها.") + " " + seasonText : seasonText}</p>
        <div className="ps-chips ps-seasonbar">
          <span className="ps-bar" role="img" aria-label={L("Share of each zone", "نسبة كل منطقة")}>
            {bar.map((b, i) => b.pct > 0 && <i key={i} style={{ background: b.color, flexGrow: b.pct }} title={`${num(b.pct, 0)}%`} />)}
          </span>
          <ResetButton on={v.season >= 0} label={L("This card back to default: all seasons", "هذه البطاقة إلى الافتراضي: كل المواسم")} onClick={() => zv.set({ season: -1 })} />
        </div>
      </section>
    </div></div>
  );
}
