import { INDEX_INFO, indexClasses, indexFamily, indexPaletteLabel, type FieldIndex } from "@/features/fields/indices";
import { useEffect } from "react";
import { X } from "lucide-react";
import { currentLang } from "@/lib/i18n";
import { clearClassFilter, toggleClass, useClassFilter } from "./classFilter";

const fmt = (v: number) => (Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, "") || "0";

const rangeOf = (lo: number | null, hi: number | null, _rlo: number, rhi: number) =>
  lo == null ? `< ${fmt(hi ?? rhi)}` : hi == null ? `≥ ${fmt(lo)}` : `${fmt(lo)}–${fmt(hi)}`;

/** The colour scale of an index, the same everywhere (map dock, legends, menus): one segment per ColorBrewer class, in
 *  equal steps over the display range (over the field's own range in Contrast), each named on hover. `interactive`:
 *  each segment is a button that shows only that class on the map (gis/classFilter.ts); again shows them all. */
export function IndexScale({ ix, contrast = false, vertical = false, className, interactive = false }: { ix: FieldIndex; contrast?: boolean; vertical?: boolean; className?: string; interactive?: boolean }) {
  const cl = indexClasses(ix) ?? [];
  const cf = useClassFilter();
  useEffect(() => { if (interactive && cf.ix && cf.ix !== ix) clearClassFilter(); }, [interactive, ix, cf.ix]);
  const on = cf.ix === ix ? cf.colors : [];
  const cls = ["ix-scale", vertical ? "ix-scale--v" : "", interactive ? "is-interactive" : "", on.length ? "is-filtered" : "", className].filter(Boolean).join(" ");
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const pal = indexPaletteLabel(ix);
  const ar = currentLang() === "ar";
  if (interactive) {
    return (
      <span className={cls} role="group" aria-label={`${pal}. ${ar ? "اضغط فئة لعرضها وحدها على الخريطة" : "Tap a class to show only it on the map"}`} data-no-i18n>
        {cl.map((c, i) => {
          const range = rangeOf(c.lo, c.hi, lo, hi);
          const name = contrast ? `${ar ? "فئة" : "Class"} ${i + 1}` : c.en === range.replace("–", " – ") || c.en === range ? range : `${ar ? c.ar : c.en} · ${range}`;
          const sel = on.includes(c.color);
          return <button key={i} type="button" className={`ix-scale-band${sel ? " is-on" : ""}`} style={{ background: c.color }} aria-pressed={sel}
            title={`${name} · ${pal}`} aria-label={name} onClick={() => toggleClass(ix, c.color, cl.map((k) => k.color))} />;
        })}
      </span>
    );
  }
  return (
    <span className={cls} role="img" aria-label={pal} title={pal} data-palette={pal} data-no-i18n>
      {cl.map((c, i) => {
        const range = rangeOf(c.lo, c.hi, lo, hi);
        return <span key={i} className="ix-scale-band" style={{ background: c.color, flexGrow: 1 }} title={contrast ? pal : `${c.en === range.replace("–", " – ") ? range : `${c.en} · ${range}`} · ${pal}`} />;
      })}
    </span>
  );
}

/** What the class filter shows: the chosen classes, their share of the field (when the date's class shares are known)
 *  and a way back to all classes. Nothing while no class is chosen. */
export function ClassFilterChip({ ix, shares, areaHa, scope = "field", contrast = false }: { ix: FieldIndex; shares?: number[] | null; areaHa?: number | null; scope?: "field" | "farm"; contrast?: boolean }) {
  const cf = useClassFilter();
  if (cf.ix !== ix || !cf.colors.length) return null;
  const cl = indexClasses(ix) ?? [];
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const ar = currentLang() === "ar";
  const picked = cl.map((c, i) => ({ c, i })).filter(({ c }) => cf.colors.includes(c.color));
  const what = contrast ? picked.map(({ i }) => `${ar ? "فئة" : "class"} ${i + 1}`).join(", ") : picked.map(({ c }) => rangeOf(c.lo, c.hi, lo, hi)).join(", ");
  const share = shares && shares.length === cl.length && !contrast ? picked.reduce((a, { i }) => a + (shares[i] ?? 0), 0) : null;
  const of = scope === "farm" ? (ar ? "من المزرعة" : "of the farm") : (ar ? "من الحقل" : "of the field");
  return (
    <span className="ix-filter-chip" role="status" data-no-i18n>
      {picked.slice(0, 4).map(({ c }) => <i key={c.color} style={{ background: c.color }} aria-hidden />)}
      <b className="num" dir="ltr">{what}</b>
      {share != null && <span className="num">{areaHa ? `${(share * areaHa).toFixed(areaHa * share < 10 ? 1 : 0)} ${ar ? "هـ" : "ha"} · ` : ""}{Math.round(share * 100)}% {of}</span>}
      <button type="button" aria-label={ar ? "عرض كل الفئات" : "Show all classes"} title={ar ? "عرض كل الفئات" : "Show all classes"} onClick={clearClassFilter}><X size={12} /></button>
    </span>
  );
}

/** The class breaks under a scale, at their true places; a label too close to the one before is left out. */
export function IndexTicks({ ix }: { ix: FieldIndex }) {
  const cl = indexClasses(ix);
  if (!cl) return null;
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  let last = -100;
  const ticks = cl.slice(1).map((c) => c.lo!).flatMap((v) => {
    const at = ((v - lo) / (hi - lo)) * 100;
    if (at - last < 11 || at < 6 || at > 94) return [];
    last = at;
    return [{ v, at }];
  });
  return (
    <span className="ix-ticks" dir="ltr" aria-hidden>
      {ticks.map((t) => <span key={t.v} className="num" style={{ left: `${t.at}%` }}>{fmt(t.v)}</span>)}
    </span>
  );
}

/** A map legend for an index: its name and what it measures, the scale with its ends and class breaks, and the named
 *  classes (colour, name, range) one tap away. */
export function IndexScaleLegend({ ix, contrast = false }: { ix: FieldIndex; contrast?: boolean }) {
  const cl = contrast ? null : indexClasses(ix);
  const [lo, hi] = INDEX_INFO[ix].range;
  const ar = currentLang() === "ar";
  const fam = indexFamily(ix);
  const cf = useClassFilter();
  const cfOn = cf.ix === ix ? cf.colors : [];
  return (
    <div className="wx-hlegend ix-legend">
      <strong>{INDEX_INFO[ix].label} <span className="ix-legend-fam" data-no-i18n>· {ar ? fam.ar : fam.en}{contrast ? (ar ? " · تباين" : " · Contrast") : ""}</span></strong>
      <span className="wx-hlegend-row" dir="ltr"><span className="num">{contrast ? "Min" : lo}</span><span className="ix-legend-bar"><IndexScale ix={ix} contrast={contrast} interactive />{cl && <IndexTicks ix={ix} />}</span><span className="num">{contrast ? "Max" : hi}</span></span>
      <ClassFilterChip ix={ix} contrast={contrast} scope="farm" />
      {cl && (
        <details className="ix-legend-classes">
          <summary>{ar ? "الفئات" : "Classes"}</summary>
          <ul>
            {[...cl].reverse().map((c) => (
              <li key={c.color}>
                <button type="button" aria-pressed={cfOn.includes(c.color)} onClick={() => toggleClass(ix, c.color, cl.map((k) => k.color))}>
                  <i style={{ background: c.color }} />
                  <span data-no-i18n>{ar ? c.ar : c.en}</span>
                  <span className="num" dir="ltr">{c.lo == null ? `< ${fmt(c.hi!)}` : c.hi == null ? `≥ ${fmt(c.lo)}` : `${fmt(c.lo)} – ${fmt(c.hi)}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
