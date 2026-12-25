import { INDEX_INFO, classColors, type ClassDetail, indexClasses, indexFamily, indexPaletteLabel, type FieldIndex } from "@/features/fields/indices";
import { useEffect } from "react";
import { X } from "lucide-react";
import { Link } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { clearClassFilter, toggleClass, useClassFilter } from "./classFilter";
import { useApi } from "@/lib/hooks";

const fmt = (v: number) => (Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, "") || "0";

const rangeOf = (lo: number | null, hi: number | null, _rlo: number, rhi: number) =>
  lo == null ? `< ${fmt(hi ?? rhi)}` : hi == null ? `≥ ${fmt(lo)}` : `${fmt(lo)}–${fmt(hi)}`;

/** The colour scale of an index, the same everywhere (map dock, legends, menus): one segment per ColorBrewer class, in
 *  equal steps over the display range (over the field's own range in Contrast), each named on hover. `interactive`:
 *  each segment is a button that shows only that class on the map (gis/classFilter.ts); again shows them all. */
export function IndexScale({ ix, contrast = false, vertical = false, className, interactive = false, detail = 5 }: { ix: FieldIndex; contrast?: boolean; vertical?: boolean; className?: string; interactive?: boolean; detail?: ClassDetail }) {
  if (!contrast && detail !== 5) return <FineScale ix={ix} n={detail} vertical={vertical} className={className} />;
  return <ClassScale ix={ix} contrast={contrast} vertical={vertical} className={className} interactive={interactive} />;
}

/** Classes in more detail: n equal steps over the display range in the same colours (the map's own table). */
function FineScale({ ix, n, vertical, className }: { ix: FieldIndex; n: number; vertical: boolean; className?: string }) {
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const cols = classColors(ix, n);
  return (
    <span className={["ix-scale", vertical ? "ix-scale--v" : "", className].filter(Boolean).join(" ")} role="img" aria-label={`${n} classes`} data-no-i18n>
      {cols.map((c, i) => <span key={i} className="ix-scale-band" style={{ background: c, flexGrow: 1 }} title={`${fmt(lo + ((hi - lo) * i) / n)}–${fmt(lo + ((hi - lo) * (i + 1)) / n)}`} />)}
    </span>
  );
}

/** 5 · 10 · 15: how finely Classes divides the index, the same colours. */
export function ClassDetailToggle({ value, onChange, disabled = false }: { value: ClassDetail; onChange: (v: ClassDetail) => void; disabled?: boolean }) {
  const ar = currentLang() === "ar";
  return (
    <span className="ixd-mode ixd-detail" role="group" aria-label={ar ? "عدد الفئات" : "Number of classes"} title={ar ? "عدد الفئات بنفس الألوان" : "Classes in more detail, the same colours"}>
      {([5, 10, 15] as const).map((n) => <button key={n} type="button" className="num" aria-pressed={value === n} disabled={disabled} onClick={() => onChange(n)}>{n}</button>)}
    </span>
  );
}

function ClassScale({ ix, contrast, vertical, className, interactive }: { ix: FieldIndex; contrast: boolean; vertical: boolean; className?: string; interactive: boolean }) {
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

/** What the class filter shows: each chosen class with its colour, range and hectares, the total and its share of the
 *  field or farm, and a way back to all classes. `classHa`: hectares per class, low to high (the field: its class shares
 *  times its area; the farm: summed over its fields). Nothing while no class is chosen. */
export function ClassFilterChip({ ix, shares, areaHa, classHa, scope = "field", contrast = false, inline = false }: { ix: FieldIndex; shares?: number[] | null; areaHa?: number | null; classHa?: number[] | null; scope?: "field" | "farm"; contrast?: boolean; inline?: boolean }) {
  const cf = useClassFilter();
  if (cf.ix !== ix || !cf.colors.length) return null;
  const cl = indexClasses(ix) ?? [];
  const [lo, hi] = INDEX_INFO[ix].range.map(Number);
  const ar = currentLang() === "ar";
  const picked = cl.map((c, i) => ({ c, i })).filter(({ c }) => cf.colors.includes(c.color));
  const haOf = classHa && classHa.length === cl.length ? classHa
    : !contrast && shares && shares.length === cl.length && areaHa ? shares.map((s) => s * areaHa) : null;
  const whole = haOf ? haOf.reduce((a, v) => a + v, 0) : 0;
  const name = (c: (typeof cl)[number], i: number) => (contrast ? `${ar ? "فئة" : "Class"} ${i + 1}` : rangeOf(c.lo, c.hi, lo, hi));
  const haTxt = (v: number) => `${v.toLocaleString(ar ? "ar" : "en", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${ar ? "هـ" : "ha"}`;
  const close = (
    <button type="button" aria-label={ar ? "عرض كل الفئات" : "Show all classes"} title={ar ? "عرض كل الفئات" : "Show all classes"} onClick={clearClassFilter}><X size={12} /></button>
  );
  if (!haOf) {
    return (
      <span className="ix-filter-chip" role="status" data-no-i18n>
        {picked.slice(0, 4).map(({ c }) => <i key={c.color} style={{ background: c.color }} aria-hidden />)}
        <b className="num" dir="ltr">{picked.map(({ c, i }) => name(c, i)).join(", ")}</b>
        {close}
      </span>
    );
  }
  const sum = picked.reduce((a, { i }) => a + (haOf[i] ?? 0), 0);
  const of = scope === "farm" ? (ar ? "من المزرعة" : "of the farm") : (ar ? "من الحقل" : "of the field");
  const pct = whole ? Math.round((sum / whole) * 100) : null;
  // the area is what matters: the chosen colours, their hectares together and their share; each class's own range and
  // hectares are in the Classes list
  return (
    <span className={`ix-filter-chip has-ha${inline ? " is-inline" : ""}`} role="status" title={`${picked.map(({ c, i }) => `${name(c, i)}: ${haTxt(haOf[i] ?? 0)}`).join(" · ")}`} data-no-i18n>
      <span className="ix-filter-sw" aria-hidden>{picked.map(({ c }) => <i key={c.color} style={{ background: c.color }} />)}</span>
      <b className="num">{haTxt(sum)}</b>
      {pct != null && <span className="num">{pct}% {inline ? "" : of}</span>}
      {close}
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

/** A map legend for an index, one fixed size whatever the detail: name, 5 · 10 · 15, the scale, and under it the hectares
 *  of each class (5) or the scale's values (10 / 15). A class's name and range are on its column's tooltip; a tap shows
 *  only that class on the map. */
export function IndexScaleLegend({ ix, contrast = false, farmId, detail = 5, setDetail, exclude = [], fieldCount, scope = "farm" }: { ix: FieldIndex; contrast?: boolean; farmId?: string; detail?: ClassDetail; setDetail?: (d: ClassDetail) => void;
  /** fields drawn with a view of their own: not on this layer, so not in its hectares */ exclude?: string[];
  /** how many fields this layer fills (named in the head, so the legend says whose it is) */ fieldCount?: number;
  /** whose fields: the farm, or the fields ticked in the list */ scope?: "farm" | "selected" }) {
  const cl = indexClasses(ix); // Contrast: the same classes spread over each field's own range, numbered not named
  const [lo, hi] = INDEX_INFO[ix].range;
  const ar = currentLang() === "ar";
  const fam = indexFamily(ix);
  const cf = useClassFilter();
  const cfOn = cf.ix === ix ? cf.colors : [];
  const fine = !contrast && detail !== 5;
  const areas = useApi<{ classes_ha: number[]; area_ha: number }>(cl && !contrast ? `/farm-class-areas?index=${ix}&mode=absolute${farmId ? `&farm_id=${farmId}` : ""}${exclude.length ? `&exclude=${exclude.join(",")}` : ""}` : null, [ix, farmId, contrast, exclude.join(",")], { cache: true });
  const classHa = areas.data?.classes_ha && cl && areas.data.classes_ha.length === cl.length ? areas.data.classes_ha : null;
  const [a, b] = [Number(lo), Number(hi)];
  // the classes chosen on the legend (or the map's class filter): name, hectares and share of the layer
  const picked = (cl ?? []).map((c, i) => ({ c, i })).filter(({ c }) => cfOn.includes(c.color));
  const haSum = classHa ? classHa.reduce((s, v) => s + v, 0) : 0;
  const pickedHa = classHa ? picked.reduce((s, { i }) => s + (classHa[i] ?? 0), 0) : null;
  return (
    <div className="wx-hlegend ix-legend ix-legend--b">
      <div className="ix-legend-head">
        <strong>{INDEX_INFO[ix].label}
          <Link to={`/guide?ix=${ix}`} className="ix-legend-help" aria-label={ar ? "ماذا تعني هذه الألوان؟" : "What do these colours mean?"} title={`${ar ? fam.ar : fam.en}${contrast ? (ar ? " · تباين" : " · Contrast") : ""}`}>?</Link></strong>
        {picked.length > 0 ? (
          <span className="ix-legend-picked num" role="status">
            {picked.length === 1 && <i style={{ background: picked[0].c.color }} aria-hidden />}
            <b>{picked.length === 1 ? (ar ? picked[0].c.ar : picked[0].c.en).split(" · ")[0] : (ar ? `${picked.length} فئات` : `${picked.length} classes`)}</b>
            {pickedHa != null && <span>{fmtHa(pickedHa)} {ar ? "هـ" : "ha"}{haSum > 0 ? ` · ${Math.round((pickedHa / haSum) * 100)}%` : ""}</span>}
            <button type="button" aria-label={ar ? "عرض كل الفئات" : "Show all classes"} title={ar ? "عرض كل الفئات" : "Show all classes"} onClick={clearClassFilter}><X size={13} /></button>
          </span>
        ) : fieldCount != null && <span className="ix-legend-whose num" title={ar ? "طبقة المزرعة: الحقول التي ليس لها مؤشر خاص" : "The farm layer: fields without an index of their own"}>{scope === "selected" ? (ar ? `المحددة · ${fieldCount}` : `Selected · ${fieldCount}`) : ar ? `المزرعة · ${fieldCount}` : `Farm · ${fieldCount}`}</span>}
        {!contrast && setDetail && !picked.length && <ClassDetailToggle value={detail} onChange={setDetail} />}
        {contrast && <span className="ix-legend-fam">{ar ? "تباين" : "Contrast"}</span>}
      </div>
      <span className="ix-legend-bar" dir="ltr"><IndexScale ix={ix} contrast={contrast} detail={detail} interactive={!fine} /></span>
      <div className="ix-legend-cols" dir="ltr">
        {fine || contrast || !cl
          ? (contrast ? ["Min", "", "", "", "Max"] : [0, 0.25, 0.5, 0.75, 1].map((t) => fmt(a + (b - a) * t))).map((v, i) => <span key={i} className="num ix-legend-tick">{v}</span>)
          : cl.map((c, i) => {
            const range = rangeOf(c.lo, c.hi, a, b);
            return (
              <button key={c.color} type="button" className="ix-legend-col" aria-pressed={cfOn.includes(c.color)} title={`${ar ? c.ar : c.en} · ${range}`}
                onClick={() => toggleClass(ix, c.color, cl.map((k) => k.color))}>
                <b className="num">{classHa ? fmtHa(classHa[i]) : "–"}</b><span>{ar ? "هـ" : "ha"}</span>
              </button>
            );
          })}
      </div>
    </div>
  );
}

const fmtHa = (v: number) => (v >= 100 ? Math.round(v).toString() : v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ""));

