import { useEffect, useRef } from "react";
import { currentLang } from "@/lib/i18n";
import { ClassFilterChip, IndexScale } from "@/gis/IndexScale";
import { classOf, INDEX_INFO, type FieldIndex } from "./indices";

export type FarmDate = { date: string; mean: number; fields: number; change: number | null };

const num = (v: number) => v.toFixed(2);
const dateShort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { month: "short", day: "numeric" });

/** The images the farm map is calculated from, as the field's own strip shows them: one card per clear date (the
 *  farm's mean over the fields clear that day, its change, how many fields), the chosen one drawn on the map. Under it
 *  the colour mode and scale. Opened from the images button beside the farm's index pill. */
export function FarmDatesStrip({ ix, dates, total, at, setAt, contrast, setContrast, loading }: {
  ix: FieldIndex; dates: FarmDate[]; total: number; at: string | null; setAt: (d: string | null) => void;
  contrast: boolean; setContrast: (c: boolean) => void; loading?: boolean;
}) {
  const ar = currentLang() === "ar";
  const strip = useRef<HTMLDivElement>(null);
  const shown = at ?? dates[dates.length - 1]?.date ?? null;
  // the latest date in view when the strip opens or the index changes
  useEffect(() => { const s = strip.current; if (s) s.scrollLeft = ar ? -s.scrollWidth : s.scrollWidth; }, [dates.length, ix]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lo, hi] = contrast ? ["Min", "Max"] : INDEX_INFO[ix].range;
  return (
    <div className="ixd fds" role="region" aria-label={ar ? "الصور المستخدمة في الحساب" : "Images used in the calculation"} data-no-i18n>
      <div className="ixd-strip" ref={strip} role="listbox" aria-label={ar ? "تواريخ الصور" : "Image dates"}>
        {loading && !dates.length && Array.from({ length: 5 }, (_, i) => <span key={i} className="ixd-card ixd-card--ghost" />)}
        {!loading && !dates.length && <span className="ixd-empty">{ar ? "لا توجد صور صافية في آخر 6 أشهر" : "No clear images in the last 6 months"}</span>}
        {dates.map((d, i) => {
          const on = d.date === shown;
          const latest = i === dates.length - 1;
          return (
            <button key={d.date} type="button" role="option" aria-selected={on} className={`ixd-card fds-card${on ? " is-on" : ""}`}
              onClick={() => setAt(latest ? null : d.date)}
              title={`${INDEX_INFO[ix].label} ${num(d.mean)} · ${ar ? `${d.fields} من ${total} حقول صافية` : `${d.fields} of ${total} fields clear`}`}>
              <i className="fds-dot" style={{ background: classOf(ix, d.mean)?.color ?? "var(--text-3)" }} aria-hidden />
              <span className="ixd-date">{dateShort(d.date)}</span>
              <span className="ixd-val">
                <b className="num">{num(d.mean)}</b>
                {d.change != null && <span className={`ixd-delta num ${d.change < 0 ? "is-down" : "is-up"}`}>{d.change >= 0 ? "+" : "−"}{num(Math.abs(d.change))}</span>}
              </span>
              {total > 1 && <span className="fds-of num">{d.fields}/{total}</span>}
            </button>
          );
        })}
      </div>
      <div className="ixd-bar">
        <div className="ixd-mode" role="group" aria-label={ar ? "نمط الألوان" : "Colour scale"}>
          <button type="button" aria-pressed={!contrast} onClick={() => setContrast(false)}>{ar ? "الفئات" : "Classes"}</button>
          <button type="button" aria-pressed={contrast} onClick={() => setContrast(true)}>{ar ? "التباين" : "Contrast"}</button>
        </div>
        <div className="ixd-legend" dir="ltr">
          <span className="num">{lo}</span>
          <IndexScale ix={ix} contrast={contrast} className="ixd-ramp" interactive />
          <span className="num">{hi}</span>
          <ClassFilterChip ix={ix} contrast={contrast} scope="farm" inline />
        </div>
        <span className="ixd-clouds num">{dates.length} {ar ? "صورة" : dates.length === 1 ? "image" : "images"}</span>
      </div>
    </div>
  );
}
