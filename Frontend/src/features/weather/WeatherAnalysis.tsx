import type { Map as MlMap } from "maplibre-gl";
import { FileText, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { openAssistant } from "@/features/assistant/Assistant";
import { windsAloft, type Aloft } from "./aloft";
import { analyse, compass, sideOf, type Analysis, type Risk, type Series, type Spot } from "./analysis";
import { reportHtml, snapshot } from "./analysisReport";
import { byCountry, type RegionStat } from "./regions";
import type { ModelId, Place } from "./openMeteo";
import { MODELS } from "./openMeteo";
import { L, SkyIcon, skyWords, WindArrow } from "./WeatherCards";

type Bounds = { west: number; south: number; east: number; north: number };
type Var = "temp" | "wind" | "rain";
const isAr = () => L("en", "ar") === "ar";
const f0 = (v: number) => (Number.isFinite(v) ? Math.round(v).toString() : "—");
const f1 = (v: number) => (Number.isFinite(v) ? (Math.round(v * 10) / 10).toString() : "—");
const hhmm = (t?: number, off = 0) => (t ? new Date((t + off) * 1000).toISOString().slice(11, 16) : "");
const dayHour = (t: number | undefined, off: number) => {
  if (!t) return "";
  const d = new Date((t + off) * 1000);
  return `${d.toLocaleDateString(L("en-GB", "ar"), { weekday: "short", timeZone: "UTC" })} ${d.toISOString().slice(11, 16)}`;
};
const RISK_NAME: Record<Risk["kind"], [string, string]> = {
  heavy_rain: ["Heavy rain", "مطر غزير"], strong_wind: ["Strong wind", "رياح قوية"], heat: ["Extreme heat", "حرارة شديدة"], cold: ["Cold", "برد"],
  thunder: ["Thunderstorm potential", "احتمال عواصف رعدية"], pressure: ["Pressure change", "تغير في الضغط"],
};
const RISK_UNIT: Record<Risk["kind"], string> = { heavy_rain: "mm", strong_wind: "km/h", heat: "°C", cold: "°C", thunder: "J/kg", pressure: "hPa" };
/** the commonest weather code of the points at one hour (the sky most of the area has) */
const skyAt = (ps: Place[], i: number) => {
  const n = new Map<number, number>();
  for (const p of ps) { const c = p.hourly.code[i]; if (c != null) n.set(c, (n.get(c) ?? 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
};

/**
 * Weather analysis of the area on the map, laid out as the weather card: the area's temperature large with its sky,
 * wind / humidity / pressure beside it; the next hours as columns; each variable as a low–high bar (the dot is the
 * mean); winds aloft; by country; the 48 h trend; what to watch (now vs forecast, each with its rule); a report.
 * Every "where" flies the map there. "Explain" gives the advisor the same numbers.
 */
export function WeatherAnalysis({ map, places, bounds, model, at, onClose }: {
  map: MlMap | null; places: Place[]; bounds: Bounds; model: ModelId; at?: number; onClose: () => void;
}) {
  const a = useMemo(() => analyse(places), [places]);
  const [v, setV] = useState<Var>("temp");
  const [aloft, setAloft] = useState<Aloft | null | "err">(null);
  const [regions, setRegions] = useState<RegionStat[] | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    setAloft(null);
    windsAloft(places, model, ctl.signal).then(setAloft).catch(() => { if (!ctl.signal.aborted) setAloft("err"); });
    byCountry(places).then(setRegions).catch(() => setRegions(null));
    return () => ctl.abort();
  }, [places, model]);
  if (!a) return null;
  const off = places[0]?.utcOffset ?? 0;
  const ar = isAr();
  const side = (s: Spot) => sideOf(s, bounds, ar);
  const go = (s: Spot) => map?.flyTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 9), duration: 700 });
  const m = MODELS.find((x) => x.id === model)!;
  const n = places[0].nowIndex;
  const nowSky = skyAt(places, n);
  const hours = [0, 3, 6, 9, 12, 15].map((k) => n + k).filter((i) => i < places[0].hourly.time.length);
  const meanAt = (f: (p: Place) => number | null | undefined) => { const vs = places.map(f).filter((x): x is number => typeof x === "number"); return vs.length ? vs.reduce((s, x) => s + x, 0) / vs.length : NaN; };
  const lo = Math.min(a.temp.now.min.v, a.temp.next24.min.v), hi = Math.max(a.temp.now.max.v, a.temp.next24.max.v);
  const Where = ({ s }: { s: Spot }) => (
    <button type="button" className="wa-where" onClick={() => go(s)} title={L(`Show on the map (${s.lat.toFixed(3)}, ${s.lon.toFixed(3)})`, `إظهار على الخريطة (${s.lat.toFixed(3)}، ${s.lon.toFixed(3)})`)}>{side(s)}</button>
  );
  const report = async () => {
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<p style="font:14px system-ui;margin:24px">${L("Preparing the report…", "يُجهَّز التقرير…")}</p>`);
    const img = map ? await snapshot(map) : null;
    w.document.open();
    w.document.write(reportHtml(a, bounds, { model: m.en, at, off, ar }, img, regions, aloft && aloft !== "err" ? aloft : null));
    w.document.close();
  };

  return (
    <section className="wt-card wa" aria-label={L("Weather analysis", "تحليل الطقس")} data-testid="wt-analysis" data-no-i18n>
      <header className="wt-card-head">
        <span className="wt-card-title"><b>{L("Weather analysis", "تحليل الطقس")}</b><small>{L(`This view · ${a.points} points`, `المنطقة الظاهرة · ${a.points} نقطة`)}</small></span>
        <small className="subtle num">{L("Updated", "حُدّث")} {at ? new Date(at).toLocaleTimeString(L("en-GB", "ar"), { hour: "2-digit", minute: "2-digit" }) : ""}</small>
        <button type="button" className="wt-x" onClick={onClose} aria-label={L("Close", "إغلاق")}><X size={15} /></button>
      </header>

      {/* the area now, as the weather card's "now": mean temperature large, the sky, the range; wind, humidity, pressure beside */}
      <div className="wt-now">
        <span className="wt-now-t num" dir="ltr">{f1(a.temp.now.mean)}<small>°C</small></span>
        <span className="wt-now-sky"><SkyIcon code={nowSky} size={40} /></span>
        <span className="wt-now-text"><b>{skyWords(nowSky)}</b><small className="num" dir="ltr">{L("H", "ع")} {f0(hi)}° {L("L", "د")} {f0(lo)}°</small></span>
        <dl className="wt-now-facts">
          <div title={a.wind.dominant ? L(`From the ${compass(a.wind.dominant.from)} (${a.wind.dominant.from}°), steadiness ${Math.round(a.wind.dominant.steadiness * 100)} %`, `من ${compass(a.wind.dominant.from, true)} (${a.wind.dominant.from}°)، الثبات ${Math.round(a.wind.dominant.steadiness * 100)} %`) : undefined}>
            <dt>{L("Wind", "الرياح")}</dt><dd className="num">{a.wind.dominant && <WindArrow dir={a.wind.dominant.from} />} {f0(a.wind.now.mean)} km/h</dd></div>
          <div><dt>{L("Humidity", "الرطوبة")}</dt><dd className="num">{f0(a.humidity.mean)}%</dd></div>
          {a.pressure && <div><dt>{L("Pressure", "الضغط")}</dt><dd className="num">{f0(a.pressure.now.mean)} hPa</dd></div>}
        </dl>
      </div>

      <ol className="wt-hours">
        {hours.map((i, k) => (
          <li key={i}>
            <small className="num" dir="ltr">{k === 0 ? L("Now", "الآن") : hhmm(places[0].hourly.time[i], off)}</small>
            <SkyIcon code={skyAt(places, i)} day={(() => { const h = Number(hhmm(places[0].hourly.time[i], off).slice(0, 2)); return h >= 6 && h < 18; })()} size={17} />
            <b className="num" dir="ltr">{f0(meanAt((p) => p.hourly.t[i]))}°</b>
          </li>
        ))}
      </ol>

      {/* each variable over the area as a low–high bar, the dot at the mean; the side of the highest is a link */}
      <ul className="wa-bars">
        <Bar name={L("Temperature", "الحرارة")} lo={a.temp.now.min.v} hi={a.temp.now.max.v} mean={a.temp.now.mean} unit="°" scaleLo={lo} scaleHi={hi} where={<Where s={a.temp.now.max} />} />
        <Bar name={L("Next 24 h", "خلال 24 س")} lo={a.temp.next24.min.v} hi={a.temp.next24.max.v} unit="°" scaleLo={lo} scaleHi={hi} where={<>{dayHour(a.temp.next24.max.time, off)} · <Where s={a.temp.next24.max} /></>} />
        <Bar name={L("Wind", "الرياح")} lo={a.wind.now.min.v} hi={Math.max(a.wind.now.max.v, a.wind.gust24?.v ?? 0)} mean={a.wind.now.mean} unit="" scaleLo={0} scaleHi={Math.max(30, a.wind.gust24?.v ?? 0, a.wind.now.max.v)} wind
          where={a.wind.gust24 ? <>{L("gust", "هبة")} {f0(a.wind.gust24.v)} · <Where s={a.wind.gust24} /></> : <Where s={a.wind.now.max} />} />
        <Bar name={L("Humidity", "الرطوبة")} lo={a.humidity.min.v} hi={a.humidity.max.v} mean={a.humidity.mean} unit="%" scaleLo={0} scaleHi={100} humid where={<Where s={a.humidity.max} />} />
      </ul>

      <dl className="wt-facts wt-facts--row">
        <div><dt>{L("Rain, next 24 h", "المطر، 24 س القادمة")}</dt><dd className="num">{a.rain.next24.max.v < 0.1 ? L("Dry", "جاف") : <>{f1(a.rain.next24.max.v)} mm</>}</dd>
          {a.rain.next24.max.v >= 0.1 && <small><Where s={a.rain.next24.max} /> · {Math.round(a.rain.next24.wetShare * 100)}%</small>}</div>
        <div><dt>{L("Last 24 h", "آخر 24 س")}</dt><dd className="num">{a.rain.past24.max.v < 0.1 ? "0 mm" : `${f1(a.rain.past24.max.v)} mm`}</dd></div>
        <div><dt>{L("Pressure, 24 h", "الضغط، 24 س")}</dt><dd className="num">{a.pressure ? `${a.pressure.change24.fall.v > -0.05 ? "+" : ""}${f1(Math.abs(a.pressure.change24.fall.v) >= Math.abs(a.pressure.change24.rise.v) ? a.pressure.change24.fall.v : a.pressure.change24.rise.v)} hPa` : "—"}</dd></div>
      </dl>

      <div className="wa-trend">
        <div className="wa-seg" role="group" aria-label={L("Trend, yesterday to tomorrow", "الاتجاه، من الأمس إلى الغد")}>
          {(["temp", "wind", "rain"] as Var[]).map((k) => (
            <button key={k} type="button" aria-pressed={v === k} onClick={() => setV(k)}>{k === "temp" ? L("Temperature", "الحرارة") : k === "wind" ? L("Wind", "الرياح") : L("Rain", "المطر")}</button>
          ))}
        </div>
        <Trend s={v === "temp" ? a.temp.series : v === "wind" ? a.wind.series : a.rain.series} now={a.nowTime} off={off} unit={v === "temp" ? "°C" : v === "wind" ? "km/h" : "mm/h"} bars={v === "rain"} />
      </div>

      {aloft && aloft !== "err" && (
        <div className="wa-sec">
          <h4>{L("Winds aloft", "الرياح في الأعلى")}</h4>
          <ul className="wa-aloft">
            <li><span>10 m</span><b className="num">{f0(a.wind.now.mean)} km/h</b>{a.wind.dominant && <small><WindArrow dir={a.wind.dominant.from} /> {compass(a.wind.dominant.from, ar)}</small>}</li>
            {aloft.levels.map((l) => (
              <li key={l.hPa} title={`${l.hPa} hPa`}><span className="num">{l.heightM ? `${(l.heightM / 1000).toFixed(1)} km` : `${l.hPa} hPa`}</span><b className="num">{f0(l.mean)} km/h</b>
                {l.dominant && <small><WindArrow dir={l.dominant.from} /> {compass(l.dominant.from, ar)}</small>}</li>
            ))}
          </ul>
          {aloft.shear != null && <p className="wa-note">{L(`At 5.5 km the wind is ${f0(Math.abs(aloft.shear))} km/h ${aloft.shear >= 0 ? "stronger" : "weaker"} than at 10 m.`, `على ارتفاع 5.5 كم الرياح ${aloft.shear >= 0 ? "أقوى" : "أضعف"} بـ ${f0(Math.abs(aloft.shear))} كم/س منها على 10 م.`)}</p>}
        </div>
      )}

      {regions && regions.length > 1 && (
        <div className="wa-sec">
          <h4>{L("By country", "حسب الدولة")}</h4>
          <ul className="wa-regions">
            {regions.slice(0, 6).map((r) => (
              <li key={r.name}><span>{r.name}</span><b className="num">{f0(r.tMean)}° <small>/ {f0(r.tMax)}°</small></b><small className="num">{f0(r.windMax)} km/h · {f1(r.rain24Max)} mm</small></li>
            ))}
          </ul>
        </div>
      )}

      <div className="wa-sec">
        <h4>{L("To watch", "للمتابعة")}</h4>
        {a.risks.length ? (
          <ul className="wa-risks">
            {a.risks.map((r, i) => (
              <li key={i} className={`lv${r.level}`} title={r.rule}>
                <span className={`wa-when ${r.when}`}>{r.when === "now" ? L("Now", "الآن") : L("Forecast", "متوقع")}</span>
                <b>{L(...RISK_NAME[r.kind])}</b>
                <span className="num">{r.kind === "pressure" && r.where.v > 0 ? "+" : ""}{f1(r.where.v)} {RISK_UNIT[r.kind]}</span>
                <Where s={r.where} />
                {r.where.time && <small>{dayHour(r.where.time, off)}</small>}
              </li>
            ))}
          </ul>
        ) : <p className="wa-calm">{L("Nothing above the thresholds in the next 24 hours.", "لا شيء فوق الحدود في الساعات الـ24 القادمة.")}</p>}
      </div>

      <div className="wa-acts">
        <button type="button" className="wa-ai" onClick={() => openAssistant(prompt(a, bounds, off))}><Sparkles size={14} aria-hidden />{L("Explain", "اشرح")}</button>
        <button type="button" className="wa-ai" onClick={report} data-testid="wt-analysis-report"><FileText size={14} aria-hidden />{L("Report", "تقرير")}</button>
      </div>
      <footer className="wt-src num">
        <span title={L("Past hours are the model's analysis, not station readings; later hours are forecast.", "الساعات الماضية من تحليل النموذج وليست قراءات محطات؛ اللاحقة توقعات.")}>
          {dayHour(a.from, off)} → {dayHour(a.to, off)}{a.missing.length ? L(` · missing: ${a.missing.join(", ")}`, ` · ناقص: ${a.missing.join("، ")}`) : ""}</span>
        <span>Open-Meteo · {L(m.en, m.ar)}</span>
      </footer>
    </section>
  );
}

/** One variable over the area: name, low, a bar from low to high on the row's scale (the dot at the mean), high. */
function Bar({ name, lo, hi, mean, unit, scaleLo, scaleHi, where, wind, humid }: {
  name: string; lo: number; hi: number; mean?: number; unit: string; scaleLo: number; scaleHi: number; where: React.ReactNode; wind?: boolean; humid?: boolean;
}) {
  const span = scaleHi - scaleLo || 1;
  const pc = (x: number) => `${Math.max(0, Math.min(100, ((x - scaleLo) / span) * 100)).toFixed(1)}%`;
  return (
    <li>
      <span className="wa-name">{name}</span>
      <span className="num wt-lo" dir="ltr">{f0(lo)}{unit}</span>
      <span className={`wt-range${wind ? " is-wind" : humid ? " is-humid" : ""}`} dir="ltr" aria-hidden>
        <i style={{ left: pc(lo), width: `calc(${pc(hi)} - ${pc(lo)})` }} />
        {mean != null && <b style={{ left: pc(mean) }} />}
      </span>
      <span className="num wt-hi" dir="ltr">{f0(hi)}{unit}</span>
      <small className="wa-at">{where}</small>
    </li>
  );
}

/** The area's mean as a line over its min–max band, yesterday → tomorrow, with a "now" line. */
function Trend({ s, now, off, unit, bars }: { s: Series; now: number; off: number; unit: string; bars: boolean }) {
  if (s.time.length < 2) return null;
  const W = 300, H = 96, P = 22;
  const lo = Math.min(...s.min, bars ? 0 : Infinity), hi = Math.max(...s.max, lo + (bars ? 0.5 : 1));
  const x = (t: number) => P + ((t - s.time[0]) / (s.time[s.time.length - 1] - s.time[0])) * (W - P - 4);
  const y = (v: number) => H - 14 - ((v - lo) / (hi - lo)) * (H - 22);
  const band = `M${s.time.map((t, i) => `${x(t)},${y(s.max[i])}`).join("L")}L${[...s.time].reverse().map((t, k) => `${x(t)},${y(s.min[s.time.length - 1 - k])}`).join("L")}Z`;
  const line = s.time.map((t, i) => `${i ? "L" : "M"}${x(t)},${y(s.mean[i])}`).join("");
  const nx = x(now);
  return (
    <svg className="wa-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={unit} style={{ direction: "ltr" }}>
      <text x={2} y={10} className="wa-ax">{f1(hi)}</text><text x={2} y={H - 14} className="wa-ax">{f1(lo)}</text>
      {bars ? s.time.map((t, i) => <rect key={t} x={x(t) - 2} y={y(s.max[i])} width={4} height={Math.max(0, y(lo) - y(s.max[i]))} className="wa-bar" />)
        : <><path d={band} className="wa-band" /><path d={line} className="wa-line" /></>}
      <line x1={nx} x2={nx} y1={4} y2={H - 12} className="wa-now" />
      <text x={nx} y={H - 2} textAnchor="middle" className="wa-ax">{L("now", "الآن")}</text>
      <text x={P} y={H - 2} className="wa-ax">{hhmm(s.time[0], off)}</text>
      <text x={W - 4} y={H - 2} textAnchor="end" className="wa-ax">{hhmm(s.time[s.time.length - 1], off)}</text>
      <text x={W - 4} y={10} textAnchor="end" className="wa-ax">{unit}</text>
    </svg>
  );
}

/** The analysis as numbers for the advisor to explain: it may interpret them, never add to them. */
function prompt(a: Analysis, b: Bounds, off: number): string {
  const s = (p: Spot) => `${p.v.toFixed(1)} at ${p.lat.toFixed(2)},${p.lon.toFixed(2)} (${sideOf(p, b)})${p.time ? ` ${dayHour(p.time, off)}` : ""}`;
  const lines = [
    L("Explain this weather analysis of the area on my map for my farm work. Use only these numbers (model data, Open-Meteo); do not add measurements or say an event happened unless it is listed as now.",
      "اشرح تحليل الطقس هذا للمنطقة الظاهرة على خريطتي لعمل مزرعتي. استخدم هذه الأرقام فقط (بيانات نموذج، Open-Meteo)؛ لا تضف قياسات ولا تقل إن حدثاً وقع إلا إذا ورد أنه الآن."),
    `Area ${b.south.toFixed(2)}–${b.north.toFixed(2)}N ${b.west.toFixed(2)}–${b.east.toFixed(2)}E, ${a.points} points, now ${dayHour(a.nowTime, off)}.`,
    `Temp now °C: min ${s(a.temp.now.min)}, max ${s(a.temp.now.max)}, mean ${a.temp.now.mean.toFixed(1)}. Next 24h max ${s(a.temp.next24.max)}.`,
    `Wind now km/h: mean ${a.wind.now.mean.toFixed(0)}, max ${s(a.wind.now.max)}${a.wind.dominant ? `, from ${a.wind.dominant.from}° steadiness ${Math.round(a.wind.dominant.steadiness * 100)}%` : ""}${a.wind.gust24 ? `; gust next 24h ${s(a.wind.gust24)}` : ""}.`,
    `Rain mm: last 24h max ${s(a.rain.past24.max)}; next 24h max ${s(a.rain.next24.max)}, mean ${a.rain.next24.mean.toFixed(1)}, ${Math.round(a.rain.next24.wetShare * 100)}% of area ≥1mm.`,
    a.pressure ? `Pressure hPa now ${a.pressure.now.min.v.toFixed(0)}–${a.pressure.now.max.v.toFixed(0)}; 24h change ${a.pressure.change24.fall.v.toFixed(1)} to ${a.pressure.change24.rise.v.toFixed(1)}.` : "Pressure: missing.",
    `Humidity % ${a.humidity.min.v.toFixed(0)}–${a.humidity.max.v.toFixed(0)}; clouds mean ${a.clouds.mean.toFixed(0)}%.`,
    a.risks.length ? `Flags: ${a.risks.map((r) => `${r.kind} (${r.when}, level ${r.level}, ${s(r.where)}, ${r.points} points; rule: ${r.rule})`).join("; ")}.` : "Flags: none above thresholds.",
  ];
  return lines.join("\n").slice(0, 1990);
}
