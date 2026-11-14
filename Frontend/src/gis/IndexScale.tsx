import { INDEX_INFO, indexClasses, indexRampCss, type FieldIndex } from "@/features/fields/indices";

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

/** A small map legend for an index: its name and colour family, then the scale with its ends. */
export function IndexScaleLegend({ ix, contrast = false }: { ix: FieldIndex; contrast?: boolean }) {
  const cl = contrast ? null : indexClasses(ix);
  const [lo, hi] = INDEX_INFO[ix].range;
  return (
    <div className="wx-hlegend ix-legend">
      <strong>{INDEX_INFO[ix].label}{cl ? "" : contrast ? " · Contrast" : ""}</strong>
      <span className="wx-hlegend-row"><span className="num">{contrast ? "Min" : lo}</span><IndexScale ix={ix} contrast={contrast} /><span className="num">{contrast ? "Max" : hi}</span></span>
      {cl && <span className="ix-legend-ends"><span>{cl[0].en}</span><span>{cl[cl.length - 1].en}</span></span>}
    </div>
  );
}
