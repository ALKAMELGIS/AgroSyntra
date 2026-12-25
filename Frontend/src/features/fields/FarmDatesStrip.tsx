import { useEffect, useId, useMemo, useRef, useState } from "react";
import { imageUrl, releaseImageUrl, type Corners, type FieldT } from "@/lib/api";
import { currentLang } from "@/lib/i18n";
import { ClassDetailToggle, ClassFilterChip, IndexScale } from "@/gis/IndexScale";
import type { ClassDetail } from "./indices";
import { PlayButton } from "./IndexPlayer";
import { contrastRange } from "@/lib/live";
import { loadThumb } from "./sceneThumb";
import { classOf, indexColor, INDEX_INFO, type FieldIndex } from "./indices";

type FieldImage = { image_url: string; contrast_url: string | null; corners: Corners };
export type FarmDate = { date: string; mean: number; fields: number; change: number | null; values?: Record<string, number>; images?: Record<string, FieldImage>; cloud?: Record<string, number>; p?: Record<string, [number, number]>; scene?: Record<string, string> };

/** One projection for all the farm's fields in a square of `size` (north up, longitudes shortened by the latitude). */
function farmProjection(fields: FieldT[], size: number, pad: number) {
  const pts = fields.flatMap((f) => f.geometry.coordinates.flat(2) as number[][]);
  if (!pts.length) return null;
  const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length, k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * k), ys = pts.map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const s = (size - pad * 2) / Math.max(maxx - minx, maxy - miny, 1e-9);
  const ox = pad + (size - pad * 2 - (maxx - minx) * s) / 2, oy = pad + (size - pad * 2 - (maxy - miny) * s) / 2;
  const at = (lon: number, lat: number): [number, number] => [ox + (lon * k - minx) * s, oy + (maxy - lat) * s];
  const path = (f: FieldT) => f.geometry.coordinates.map((poly) => poly.map((ring) => "M" + ring.map((p) => at(p[0], p[1]).map((v) => v.toFixed(1)).join(",")).join("L") + "Z").join("")).join("");
  return { at, path };
}

/** A field's own image of the day, clipped to its outline, in the farm thumbnail. */
function FieldImageIn({ img, contrast, clip, at }: { img: FieldImage; contrast: boolean; clip: string; at: (lon: number, lat: number) => [number, number] }) {
  const path = (contrast && img.contrast_url) || img.image_url;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => undefined);
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  if (!src) return null;
  const c = img.corners.map(([lon, lat]) => at(lon, lat));
  const x0 = Math.min(...c.map((p) => p[0])), x1 = Math.max(...c.map((p) => p[0])), y0 = Math.min(...c.map((p) => p[1])), y1 = Math.max(...c.map((p) => p[1]));
  return <image href={src} x={x0} y={y0} width={x1 - x0} height={y1 - y0} preserveAspectRatio="none" clipPath={`url(#${clip})`} />;
}

/** One field's picture of a date drawn on demand (no stored analysis in the current colours yet): a small image the
 *  server renders once and keeps — in the map's Classes, or stretched for Contrast. */
function SceneImageIn({ fieldId, sceneId, ix, contrast, clip, at }: { fieldId: string; sceneId: string; ix: FieldIndex; contrast: boolean; clip: string; at: (lon: number, lat: number) => [number, number] }) {
  const [t, setT] = useState<{ url: string; corners: number[][] | null } | null>(null);
  useEffect(() => {
    let live = true;
    loadThumb(fieldId, sceneId, ix, contrast ? "relative" : "absolute").then((v) => { if (live) setT(v); }).catch(() => undefined);
    return () => { live = false; };
  }, [fieldId, sceneId, ix, contrast]);
  if (!t?.corners) return null;
  const c = t.corners.map(([lon, lat]) => at(lon, lat));
  const x0 = Math.min(...c.map((p) => p[0])), x1 = Math.max(...c.map((p) => p[0])), y0 = Math.min(...c.map((p) => p[1])), y1 = Math.max(...c.map((p) => p[1]));
  return <image href={t.url} x={x0} y={y0} width={x1 - x0} height={y1 - y0} preserveAspectRatio="none" clipPath={`url(#${clip})`} />;
}

/** The farm as it looked that day: each field filled with its own image (its value's colour until the image arrives,
 *  or when there is none), the fields without a clear image that day as outlines. Drawn once the card is in view. */
function FarmThumb({ fields, d, ix, contrast }: { fields: FieldT[]; d: FarmDate; ix: FieldIndex; contrast: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const id = useId().replace(/:/g, "");
  const proj = useMemo(() => farmProjection(fields, 64, 3), [fields]);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <span ref={ref} className="ixd-thumb">
      {proj && (
        <svg viewBox="0 0 64 64" aria-hidden>
          {fields.map((f) => {
            const v = d.values?.[f.id], img = d.images?.[f.id], p = proj.path(f);
            return (
              <g key={f.id}>
                <clipPath id={`${id}-${f.id}`}><path d={p} /></clipPath>
                <path d={p} fill={v != null ? indexColor(ix, v) : "none"} stroke={v != null ? "none" : "rgba(255,255,255,.4)"} strokeWidth={0.8} strokeDasharray={v != null ? undefined : "2 2"} />
                {seen && img && <FieldImageIn img={img} contrast={contrast} clip={`${id}-${f.id}`} at={proj.at} />}
                {seen && !img && fields.length === 1 && d.scene?.[f.id] && <SceneImageIn fieldId={f.id} sceneId={d.scene[f.id]} ix={ix} contrast={contrast} clip={`${id}-${f.id}`} at={proj.at} />}
              </g>
            );
          })}
        </svg>
      )}
    </span>
  );
}

const num = (v: number) => v.toFixed(2);
const dateShort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(currentLang() === "ar" ? "ar" : "en", { month: "short", day: "numeric" });

/** The images the farm map is calculated from, as the field's own strip shows them: one card per clear date (the
 *  farm's mean over the fields clear that day, its change, how many fields), the chosen one drawn on the map. Under it
 *  the colour mode and scale. Opened from the images button beside the farm's index pill. */
export function FarmDatesStrip({ ix, dates, fields, total, at, setAt, contrast, setContrast, loading, onPlay, detail = 5, setDetail, one }: {
  /** play every date on the map */
  onPlay?: () => void;
  ix: FieldIndex; dates: FarmDate[]; fields: FieldT[]; total: number; at: string | null; setAt: (d: string | null) => void;
  contrast: boolean; setContrast: (c: boolean) => void; loading?: boolean;
  /** the one field ticked in the list: the cards show that field alone */ one?: { id: string; name: string }; detail?: ClassDetail; setDetail?: (d: ClassDetail) => void;
}) {
  const ar = currentLang() === "ar";
  const strip = useRef<HTMLDivElement>(null);
  const shown = at ?? dates[dates.length - 1]?.date ?? null;
  // the latest date in view when the strip opens or the index changes
  useEffect(() => { const s = strip.current; if (s) s.scrollLeft = ar ? -s.scrollWidth : s.scrollWidth; }, [dates.length, ix]); // eslint-disable-line react-hooks/exhaustive-deps
  // Contrast: the values its colours span on the shown date (the field's p10–p90, padded as the map is), not "Min / Max"
  const pp = one ? dates.find((d) => d.date === shown)?.p?.[one.id] : undefined;
  const cr = contrast && pp ? contrastRange(ix, pp[0], pp[1]) : null;
  const [lo, hi] = cr ? [cr[0].toFixed(2), cr[1].toFixed(2)] : contrast ? ["Min", "Max"] : INDEX_INFO[ix].range;
  return (
    <div className="ixd fds" role="region" aria-label={ar ? "الصور المستخدمة في الحساب" : "Images used in the calculation"} data-no-i18n>
      <div className="ixd-strip" ref={strip} role="listbox" aria-label={ar ? "تواريخ الصور" : "Image dates"}>
        {onPlay && dates.length > 1 && <PlayButton onClick={onPlay} />}
        {loading && !dates.length && Array.from({ length: 5 }, (_, i) => <span key={i} className="ixd-card ixd-card--ghost" />)}
        {!loading && !dates.length && <span className="ixd-empty">{ar ? "لا توجد صور صافية في آخر 6 أشهر" : "No clear images in the last 6 months"}</span>}
        {dates.map((d, i) => {
          const on = d.date === shown;
          const latest = i === dates.length - 1;
          return (
            <button key={d.date} type="button" role="option" aria-selected={on} className={`ixd-card fds-card${on ? " is-on" : ""}`}
              onClick={() => setAt(latest ? null : d.date)}
              title={`${INDEX_INFO[ix].label} ${num(d.mean)} · ${ar ? `${d.fields} من ${total} حقول صافية` : `${d.fields} of ${total} fields clear`}`}>
              {fields.length ? <FarmThumb fields={fields} d={d} ix={ix} contrast={contrast} /> : <i className="fds-dot" style={{ background: classOf(ix, d.mean)?.color ?? "var(--text-3)" }} aria-hidden />}
              <span className="ixd-date">{dateShort(d.date)}</span>
              <span className="ixd-val">
                <b className="num">{num(d.mean)}</b>
                {d.change != null && <span className={`ixd-delta num ${d.change < 0 ? "is-down" : "is-up"}`}>{d.change >= 0 ? "+" : "−"}{num(Math.abs(d.change))}</span>}
              </span>
              {one ? (
                // one ticked field: its own image fills the card (the projection fits that field), its name and how much
                // of it was hidden that day
                <>
                  {d.cloud?.[one.id] != null && <span className="fds-cloud num" title={ar ? "الجزء المحجوب من الحقل" : "Share of the field hidden (clouds)"}>☁ {d.cloud[one.id]}%</span>}
                  <span className="fds-of truncate">{one.name}</span>
                </>
              ) : total > 1 && <span className="fds-of num">{d.fields}/{total}</span>}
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
          <IndexScale ix={ix} contrast={contrast} className="ixd-ramp" interactive detail={detail} />
          <span className="num">{hi}</span>
          {!contrast && setDetail && <ClassDetailToggle value={detail} onChange={setDetail} />}
          <ClassFilterChip ix={ix} contrast={contrast} scope="farm" inline />
        </div>
        <span className="ixd-clouds num">{dates.length} {ar ? "صورة" : dates.length === 1 ? "image" : "images"}</span>
      </div>
    </div>
  );
}
