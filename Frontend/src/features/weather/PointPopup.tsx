import type { Map as MlMap } from "maplibre-gl";
import { Droplet, Wind, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { usePlaceName } from "@/lib/places";
import type { Place } from "./openMeteo";
import { clock, DaysRows, deg, HoursRow, kmh, L, ltrText, mm, rainNext, SkyIcon, skyWords, sprayText, todayIndex, waterToday } from "./WeatherCards";

const W = 360, GAP = 18, EDGE = 10;

/**
 * Weather at a point, as a pop-up standing on the pin (a tail points at it): the place, when it was updated and the sky;
 * the temperature large with feels-like, humidity and wind beside it; the next six hours; four days as low–high bars;
 * spray window, rain over 3 days and ET₀ today; the coordinates and the model. It sits above the pin, or under it when
 * there is no room above, and slides sideways to stay on the map. Phones show it as the bottom card instead.
 */
export function PointPopup({ map, lon, lat, place, error, field, model, onClose }: {
  map: MlMap; lon: number; lat: number; place?: Place; error?: string; field?: string; model: string; onClose: () => void;
}) {
  const name = usePlaceName(lon, lat);
  const ref = useRef<HTMLElement>(null);
  const [h, setH] = useState(560);
  useLayoutEffect(() => { const el = ref.current; if (el && Math.abs(el.offsetHeight - h) > 2) setH(el.offsetHeight); });
  const box = map.getContainer();
  const mw = box.clientWidth, mh = box.clientHeight;
  const q = map.project([lon, lat]);
  const docked = mw < 560 || mh < 420; // a phone: the card docks at the bottom
  // sideways: centred on the pin, kept clear of the map's edges and of its tool column
  // the tools on the map's edges (its column, the weather rail and its key) take what they cover, on whichever side
  const mr = box.getBoundingClientRect();
  let end = mw, start = 0;
  for (const el of box.parentElement?.querySelectorAll<HTMLElement>(".gis-controls, .wt-rail, .wt-key") ?? []) {
    const r = el.getBoundingClientRect();
    if (!r.width || r.height < 40) continue;
    const x0 = r.left - mr.left, x1 = r.right - mr.left;
    if ((x0 + x1) / 2 > mw / 2) end = Math.min(end, x0); else start = Math.max(start, x1);
  }
  const minL = EDGE + start, maxL = end - W - EDGE;
  const left = Math.min(Math.max(q.x - W / 2, minL), Math.max(minL, maxL));
  // up or down: above the pin, else under it, else wherever it fits (then without its tail)
  let top = q.y - GAP - h, side: "above" | "below" | "free" = "above";
  if (top < EDGE) { top = q.y + GAP; side = "below"; }
  if (top + h > mh - EDGE) { top = Math.max(EDGE, Math.min(q.y - GAP - h, mh - h - EDGE)); side = top + h <= q.y - GAP + 1 ? "above" : "free"; }
  const tail = Math.min(Math.max(q.x - left, 22), W - 22);
  const style = docked ? undefined : { left, top, width: W, ["--tail" as string]: `${tail}px` };
  const d0 = place ? todayIndex(place) : 0;
  const spray = place ? sprayText(place) : null;
  return (
    <section ref={ref} className={`wpp${docked ? " is-docked" : side === "below" ? " is-below" : side === "free" ? " is-free" : ""}`} style={style} aria-label={L("Weather at a point", "الطقس في نقطة")} data-testid="wt-point-card">
      <button type="button" className="wpp-x" aria-label={L("Close", "إغلاق")} onClick={onClose}><X size={16} /></button>
      <header className="wpp-head">
        <b className="wpp-title" data-testid="wt-place">{field ? <>{field}<small>{name ?? ""}</small></> : name ?? L("This point", "هذه النقطة")}</b>
        {place && <span className="wpp-upd num">{L("Updated", "حُدّث")}<br />{clock(place, place.current.time)}</span>}
        {place && <span className="wpp-sky"><SkyIcon code={place.current.code} day={place.current.isDay} size={42} /></span>}
      </header>
      {error ? <p className="wt-err">{L("Weather could not be loaded:", "تعذّر تحميل الطقس:")} {error}</p>
        : !place ? <div className="wt-skel" /> : <>
          <div className="wpp-now">
            <span className="wpp-t num" dir="ltr">{place.current.t.toFixed(1)}<sup>°C</sup></span>
            <span className="wpp-facts">
              <span>{L("Feels like", "المحسوسة")} {deg(place.current.feels)}</span>
              <span><Droplet size={14} aria-hidden /> {ltrText(`${Math.round(place.current.rh)}%`)}</span>
              <span><Wind size={14} aria-hidden /> {kmh(place.current.wind)}</span>
            </span>
          </div>
          <p className="wpp-sum"><b>{skyWords(place.current.code)}</b> <span className="num" dir="ltr">{L("H", "ع")} {Math.round(place.daily.tmax[d0])}° {L("L", "د")} {Math.round(place.daily.tmin[d0])}°</span></p>
          <HoursRow p={place} n={6} />
          <DaysRows p={place} n={4} />
          <dl className="wpp-work">
            <div><dt>{L("Spray window", "نافذة الرش")}</dt><dd data-testid="wt-spray">{spray!.text}</dd></div>
            <div><dt>{L("Rain, 3 days", "المطر، 3 أيام")}</dt><dd className="num">{mm(rainNext(place, 72))}</dd></div>
            <div><dt>ET₀ {L("today", "اليوم")}</dt><dd className="num">{mm(waterToday(place, null, 0).et0)}</dd></div>
          </dl>
          <footer className="wpp-foot num"><span dir="ltr">{lat.toFixed(4)}, {lon.toFixed(4)}</span><span>Open-Meteo · {model}</span></footer>
        </>}
    </section>
  );
}
