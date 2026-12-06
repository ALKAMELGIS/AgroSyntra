import type { Map as MlMap } from "maplibre-gl";
import { Droplet, Wind, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePlaceName } from "@/lib/places";
import { LIMIT, limitText, type Place } from "./openMeteo";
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
  useLayoutEffect(() => { const el = ref.current; if (el && Math.abs(el.scrollHeight - h) > 2) setH(el.scrollHeight); }); // its full height, even when shown shorter
  // the map's chips and strips come and go (the date strip loads, a legend opens): look again twice a second
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((x) => x + 1), 500); return () => window.clearInterval(t); }, []);
  const box = map.getContainer();
  const mw = box.clientWidth, mh = box.clientHeight;
  const q = map.project([lon, lat]);
  const docked = mw < 560 || mh < 420; // a phone: the card docks at the bottom
  // sideways: centred on the pin, kept clear of the map's edges and of its tool column
  // the tools on the map's edges (its column, the weather rail and its key) take what they cover, on whichever side
  const mr = box.getBoundingClientRect();
  let end = mw, start = 0;
  for (const el of document.querySelectorAll<HTMLElement>(".gis-controls, .wt-rail, .wt-key")) {
    const r = el.getBoundingClientRect();
    if (!r.width || r.height < 40) continue;
    const x0 = r.left - mr.left, x1 = r.right - mr.left;
    if ((x0 + x1) / 2 > mw / 2) end = Math.min(end, x0); else start = Math.max(start, x1);
  }
  const minL = EDGE + start, maxL = end - W - EDGE;
  const left = Math.min(Math.max(q.x - W / 2, minL), Math.max(minL, maxL));
  // up or down: the band between the map's top chips (index, grid, images, the pick hint) and its bottom things (the
  // date strip, legends, the advisor) over the pop-up's width; above the pin, else under it, else in the band without
  // its tail (shorter, scrolling, when the band is short) — it never covers a control
  let bandTop = EDGE, bandBottom = mh - EDGE;
  for (const el of document.querySelectorAll<HTMLElement>(".fmc, .wt-hint-pick, .ixd-strip, .ixd-legend, .ixd-bar, .gis-legend, .wx-hlegend, .vramp-v, .asst-fab")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const x0 = r.left - mr.left, x1 = r.right - mr.left, y0 = r.top - mr.top, y1 = r.bottom - mr.top;
    if (x1 <= left || x0 >= left + W || y1 <= 0 || y0 >= mh) continue;
    if ((y0 + y1) / 2 < mh / 2) bandTop = Math.max(bandTop, y1 + 8); else bandBottom = Math.min(bandBottom, y0 - 8);
  }
  // directly above the pin when it fits, else under it; when neither side holds it whole, the roomier side holds a
  // shorter pop-up (it scrolls) so the pin is never covered; only a very short map lets it cover the pin
  const above = q.y - GAP - bandTop, below = bandBottom - (q.y + GAP);
  let side: "above" | "below" | "free" = "above", hh = h, top: number;
  if (h <= above) top = q.y - GAP - h;
  else if (h <= below) { side = "below"; top = q.y + GAP; }
  else if (Math.max(above, below) >= 280) {
    hh = Math.max(above, below);
    if (above >= below) top = q.y - GAP - hh; else { side = "below"; top = q.y + GAP; }
  } else { side = "free"; hh = Math.min(h, bandBottom - bandTop); top = Math.max(bandTop, bandBottom - hh); }
  const room = hh;
  const tail = Math.min(Math.max(q.x - left, 22), W - 22);
  const style = docked ? undefined : { left, top, width: W, maxHeight: room, ["--tail" as string]: `${tail}px` };
  const d0 = place ? todayIndex(place) : 0;
  const spray = place ? sprayText(place) : null;
  return (
    <section ref={ref} className={`wpp${docked ? " is-docked" : side === "below" ? " is-below" : side === "free" ? " is-free" : ""}${!docked && hh < h ? " is-short" : ""}`} style={style} aria-label={L("Weather at a point", "الطقس في نقطة")} data-testid="wt-point-card">
      <button type="button" className="wpp-x" aria-label={L("Close", "إغلاق")} onClick={onClose}><X size={16} /></button>
      <header className="wpp-head">
        <b className="wpp-title" data-testid="wt-place">{field ? <>{field}<small>{name ?? ""}</small></> : name ?? L("This point", "هذه النقطة")}</b>
        {place && <span className="wpp-upd num">{L("Updated", "حُدّث")}<br />{clock(place, place.current.time)}</span>}
        {place && <span className="wpp-sky"><SkyIcon code={place.current.code} day={place.current.isDay} size={42} /></span>}
      </header>
      {error ? <p className="wt-err">{error === LIMIT ? limitText(L) : <>{L("Weather could not be loaded:", "تعذّر تحميل الطقس:")} {error}</>}</p>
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
