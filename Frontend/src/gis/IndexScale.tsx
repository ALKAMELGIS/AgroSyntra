import { INDEX_INFO, indexClasses, indexFamily, indexRampCss, type FieldIndex } from "@/features/fields/indices";
import { currentLang } from "@/lib/i18n";

const fmt = (v: number) => (Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, "") || "0";

/** The colour scale of an index, the same everywhere (map dock, legends, menus): its named classes as bands, each as wide
 *  as its share of the display range and named on hover, or — in Contrast and for indices without classes — the smooth ramp. */
export function IndexScale({ ix, contrast = false, vertical = false, className }: { ix: FieldIndex; contrast?: boolean; vertical?: boolean; className?: string }) {
  const cl = contrast ? null : indexClasses(ix);
  const cls = ["ix-scale", vertical ? "ix-scale--v" : "", className].filter(Boolean).join(" ");
  if (!cl) return <span className={`${cls} ix-scale--smooth`} style={{ background: indexRampCss(ix, true, vertical ? "to top" : "90deg") }} aria-hidden />;
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  return (
    <span className={cls} role="img" aria-label={cl.map((c) => c.en).join(", ")}>
      {cl.map((c) => {
        const a = c.lo ?? lo, b = c.hi ?? hi;
        const range = c.lo == null ? `< ${fmt(b)}` : c.hi == null ? `> ${fmt(a)}` : `${fmt(a)}–${fmt(b)}`;
        return <span key={c.en} className="ix-scale-band" style={{ background: c.color, flexGrow: b - a }} title={`${c.en} · ${range}`} />;
      })}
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
  return (
    <div className="wx-hlegend ix-legend">
      <strong>{INDEX_INFO[ix].label} <span className="ix-legend-fam" data-no-i18n>· {ar ? fam.ar : fam.en}{contrast ? (ar ? " · تباين" : " · Contrast") : ""}</span></strong>
      <span className="wx-hlegend-row" dir="ltr"><span className="num">{contrast ? "Min" : lo}</span><span className="ix-legend-bar"><IndexScale ix={ix} contrast={contrast} />{cl && <IndexTicks ix={ix} />}</span><span className="num">{contrast ? "Max" : hi}</span></span>
      {cl && (
        <details className="ix-legend-classes">
          <summary>{ar ? "الفئات" : "Classes"}</summary>
          <ul>
            {[...cl].reverse().map((c) => (
              <li key={c.en}>
                <i style={{ background: c.color }} />
                <span data-no-i18n>{ar ? c.ar : c.en}</span>
                <span className="num" dir="ltr">{c.lo == null ? `< ${fmt(c.hi!)}` : c.hi == null ? `≥ ${fmt(c.lo)}` : `${fmt(c.lo)} – ${fmt(c.hi)}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
