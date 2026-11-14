import { useMemo, useState } from "react";
import type { SceneCandidate, ZoneMapT } from "@/lib/api";
import { num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** The productivity map at a glance, drawn as farming: the field as a centre-pivot circle whose crop rows show the parts
 *  that stayed strong, stayed weak or changed between seasons, and each season as a wheat stalk as tall as the share of its
 *  clear images used. Every part and stalk can be tapped; an explanation sits under each drawing. */

type PartId = "high" | "mid" | "low" | "varies";
type Part = { id: PartId; label: string; color: string; pct: number; ha: number; hint: string };

const AR_PART: Record<PartId, string> = { high: "قوي كل سنة", mid: "متوسط كل سنة", low: "ضعيف كل سنة", varies: "يتغير بين المواسم" };

const AR_HINT: Record<PartId, string> = {
  high: "إنتاج جيد في كل موسم: هنا المعدل الأعلى.", mid: "ثابت وقريب من متوسط الحقل: أبقِ المعدل العادي.",
  low: "ضعيف في كل موسم: افحص التربة والماء والصرف قبل زيادة المدخلات.", varies: "قوي في سنوات وضعيف في أخرى: استخدم المعدل العادي وراقب الموسم.",
};

const PART_LOOK: Record<PartId, { label: string; color: string; hint: string }> = {
  high: { label: "Strong every year", color: "#1A9850", hint: "Yields well in every season: the place for the higher rate." },
  mid: { label: "Average every year", color: "#E9C46A", hint: "Steady, near the field average: keep the standard rate." },
  low: { label: "Weak every year", color: "#FC8D59", hint: "Low in every season: check soil, water and drainage before adding inputs." },
  varies: { label: "Changes yearly", color: "#56625B", hint: "Strong some years, weak in others: use the normal rate and watch the season." },
};

function useParts(zm: ZoneMapT): { parts: Part[]; stable: number | null } {
  return useMemo(() => {
    const total = zm.zones.reduce((s, z) => s + z.area_ha, 0) || zm.total_area_ha || 0;
    const n = zm.n_zones;
    const acc: Record<PartId, number> = { high: 0, mid: 0, low: 0, varies: 0 };
    let known = false;
    for (const z of zm.zones) {
      if (z.stable_pct == null) { acc.varies += z.area_ha; continue; }
      known = true;
      const st = (z.area_ha * z.stable_pct) / 100;
      const where: PartId = z.zone_class > (n + 1) / 2 ? "high" : z.zone_class < (n + 1) / 2 ? "low" : "mid";
      acc[where] += st;
      acc.varies += z.area_ha - st;
    }
    const stable = zm.stats.stable_pct ?? (known && total ? ((total - acc.varies) / total) * 100 : null);
    const ids: PartId[] = n % 2 ? ["high", "mid", "low", "varies"] : ["high", "low", "varies"];
    const parts = ids.filter((id) => id !== "mid" || acc.mid > 0).map((id) => ({
      id, ...PART_LOOK[id], ha: acc[id], pct: total ? (acc[id] / total) * 100 : 0,
    }));
    return { parts: known ? parts : [], stable };
  }, [zm]);
}

/** Season label from its images' dates: "2024/25" across a new year, else "2025". */
function seasonLabel(dates: string[]): string {
  const ys = dates.map((d) => Number(d.slice(0, 4))).sort();
  const a = ys[0], b = ys[ys.length - 1];
  return a === b ? String(a) : `${a}/${String(b).slice(2)}`;
}

function PivotField({ parts, sel, onPick }: { parts: Part[]; sel: PartId | null; onPick: (p: PartId) => void }) {
  const on = (id: PartId) => (sel ? sel === id : id !== "varies");
  const rings: JSX.Element[] = [];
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
  // the pivot arm points at the middle of the chosen part (or of the stable parts)
  let start = 0, mid = 0;
  for (const p of parts) {
    if ((sel && p.id === sel) || (!sel && p.id === parts[0].id)) { mid = start + (sel ? p.pct / 2 : parts.filter((q) => q.id !== "varies").reduce((s, q) => s + q.pct, 0) / 2); break; }
    start += p.pct;
  }
  const a = (mid / 100) * 2 * Math.PI - Math.PI / 2;
  return (
    <svg viewBox="0 0 200 200" className="ps-pivot" role="img" aria-label="Field parts by stability">
      <circle cx="100" cy="100" r="92" fill="#1A211D" />
      {rings}
      <line x1="100" y1="100" x2={(100 + 86 * Math.cos(a)).toFixed(1)} y2={(100 + 86 * Math.sin(a)).toFixed(1)} stroke="#E8ECE9" strokeWidth="2.5" strokeLinecap="round" opacity=".85" />
      <circle cx="100" cy="100" r="9" fill="#121714" stroke="#E8ECE9" strokeWidth="2" />
    </svg>
  );
}

function Stalk({ pct, on }: { pct: number; on: boolean }) {
  const top = 148 - (pct / 100) * 104;
  const ly = top + (148 - top) * 0.55;
  const grains: { x: number; y: number; a: number }[] = [];
  for (let k = 0; k < 5; k++) grains.push({ x: 25, y: top - 4 - k * 9, a: -22 }, { x: 35, y: top - 4 - k * 9, a: 22 });
  grains.push({ x: 30, y: top - 49, a: 0 });
  const [stem, leaf, grain] = on ? ["#7FB069", "#5E9C4E", "#E8C766"] : ["#3A4640", "#334039", "#4A5049"];
  return (
    <svg viewBox="0 0 60 150" className="ps-stalk" aria-hidden>
      <line x1="30" y1="148" x2="30" y2={top} stroke={stem} strokeWidth="3" strokeLinecap="round" />
      <path d={`M30 ${ly} Q14 ${ly - 14} 8 ${ly - 30} Q22 ${ly - 18} 30 ${ly - 6} Z`} fill={leaf} />
      <path d={`M30 ${ly + 14} Q46 ${ly} 52 ${ly - 16} Q38 ${ly - 4} 30 ${ly + 8} Z`} fill={leaf} />
      {grains.map((g, i) => <ellipse key={i} cx={g.x} cy={g.y} rx="4.2" ry="7" fill={grain} transform={`rotate(${g.a} ${g.x} ${g.y})`} />)}
    </svg>
  );
}

export function ProductivitySummary({ zm, scenes }: { zm: ZoneMapT; scenes: SceneCandidate[] }) {
  const { parts, stable } = useParts(zm);
  const [sel, setSel] = useState<PartId | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const seasons = useMemo(() => {
    const by = new Map<string, SceneCandidate[]>();
    for (const sc of scenes) {
      const k = String(sc.season ?? sc.date.slice(0, 4));
      by.set(k, [...(by.get(k) ?? []), sc]);
    }
    return [...by.values()].map((list) => {
      const used = list.filter((s) => s.status !== "skipped").length;
      return { label: seasonLabel(list.map((s) => s.date)), used, total: list.length, pct: list.length ? (used / list.length) * 100 : 0 };
    }).sort((a, b) => a.label.localeCompare(b.label));
  }, [scenes]);
  const cur = sel ? parts.find((p) => p.id === sel) ?? null : null;
  const usedAll = seasons.reduce((s, x) => s + x.used, 0), totalAll = seasons.reduce((s, x) => s + x.total, 0);
  const curS = season != null ? seasons[season] : null;

  const defaultText = L("Areas of low and high productivity persisting from year to year.", "مناطق الإنتاج المرتفع والمنخفض الثابتة من سنة لأخرى.");
  return (
    <div className="ps-wrap"><div className="ps ps-grid">
      <section className="ps-card" aria-label="Field stable area">
        <div className="ps-top">
          <b className="ps-big num">{cur ? num(cur.pct, 0) : stable != null ? num(stable, 0) : "—"}%</b>
          {parts.length ? <PivotField parts={parts} sel={sel} onPick={(p) => setSel(sel === p ? null : p)} /> : null}
        </div>
          <strong className="ps-title">{cur ? L(cur.label, AR_PART[cur.id]) : "Field stable area"}</strong>
          <p className="ps-text">{cur ? `${num(cur.ha, 1)} ${L("ha", "هكتار")} · ${L(cur.hint, AR_HINT[cur.id])}` : defaultText}</p>
          {parts.length > 0 && (
            <div className="ps-chips" role="group" aria-label="Field parts">
              {parts.map((p) => (
                <button key={p.id} type="button" aria-pressed={sel === p.id} title={`${L(p.label, AR_PART[p.id])} · ${num(p.ha, 1)} ${L("ha", "هكتار")}`}
                  onClick={() => setSel(sel === p.id ? null : p.id)}>
                  <i style={{ background: p.color }} /><span className="num">{num(p.pct, 0)}%</span>
                </button>
              ))}
            </div>
          )}
      </section>
      <section className="ps-card" aria-label="Seasons used">
        <div className="ps-top">
          <b className="ps-big num">{curS ? `${num(curS.pct, 0)}%` : <>{zm.stats.seasons_used ?? seasons.length}<em>/{zm.stats.seasons_available ?? seasons.length}</em></>}</b>
        {seasons.length > 0 && (
          <div className="ps-stalks">
            {seasons.map((s, i) => (
              <button key={s.label} type="button" aria-pressed={season === i} title={L(`${s.label}: ${s.used} of ${s.total} images`, `${s.label}: ${s.used} من ${s.total} صور`)}
                aria-label={L(`${s.label}: ${s.used} of ${s.total} images`, `${s.label}: ${s.used} من ${s.total} صور`)} onClick={() => setSeason(season === i ? null : i)}>
                <Stalk pct={s.pct} on={season == null || season === i} />
                <span className="num">{s.label.slice(2)}</span>
              </button>
            ))}
          </div>
        )}
        </div>
          <strong className="ps-title">{curS ? L(`Season ${curS.label}`, `موسم ${curS.label}`) : "Seasons used"}</strong>
          <p className="ps-text">{curS
            ? L(`${curS.used} of ${curS.total} clear images used`, `استُخدمت ${curS.used} من ${curS.total} صور صافية`)
            : totalAll ? L(`${usedAll} of ${totalAll} clear images, by season. Tap a stalk.`, `${usedAll} من ${totalAll} صورة صافية حسب الموسم. اضغط على سنبلة.`) : "Number of seasons used in the calculation of the productivity map."}</p>
      </section>
    </div></div>
  );
}
