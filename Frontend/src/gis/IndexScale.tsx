import { INDEX_INFO, indexClasses, indexFamily, indexPaletteLabel, type FieldIndex } from "@/features/fields/indices";
import { currentLang } from "@/lib/i18n";

const fmt = (v: number) => (Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, "") || "0";

/** The colour scale of an index, the same everywhere (map dock, legends, menus): one segment per ColorBrewer class, in
 *  equal steps over the display range (over the field's own range in Contrast), each named on hover. */
export function IndexScale({ ix, contrast = false, vertical = false, className }: { ix: FieldIndex; contrast?: boolean; vertical?: boolean; className?: string }) {
  const cl = indexClasses(ix) ?? [];
  const cls = ["ix-scale", vertical ? "ix-scale--v" : "", className].filter(Boolean).join(" ");
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const pal = indexPaletteLabel(ix);
  return (
    <span className={cls} role="img" aria-label={pal} title={pal} data-palette={pal} data-no-i18n>
      {cl.map((c, i) => {
        const a = c.lo ?? lo, b = c.hi ?? hi;
        const range = c.lo == null ? `< ${fmt(b)}` : c.hi == null ? `≥ ${fmt(a)}` : `${fmt(a)}–${fmt(b)}`;
        return <span key={i} className="ix-scale-band" style={{ background: c.color, flexGrow: 1 }} title={contrast ? pal : `${c.en === range.replace("–", " – ") ? range : `${c.en} · ${range}`} · ${pal}`} />;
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
