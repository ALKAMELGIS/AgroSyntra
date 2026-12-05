import type { Map as MlMap } from "maplibre-gl";
import { Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { openAssistant } from "@/features/assistant/Assistant";
import { analyse, compass, sideOf, type Analysis, type Risk, type Series, type Spot } from "./analysis";
import type { ModelId, Place } from "./openMeteo";
import { MODELS } from "./openMeteo";
import { L } from "./WeatherCards";

type Bounds = { west: number; south: number; east: number; north: number };
type Var = "temp" | "wind" | "rain";
const ar = () => L("en", "ar") === "ar";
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

/**
 * Weather analysis of the area on the map: where it is hottest, windiest and wettest, when, how strong, how it changes
 * over yesterday → tomorrow, and what to watch (now vs forecast, each with its rule). Computed from the layer's own model
 * grid; a spot is a button that flies the map there. "Explain" asks the advisor to read the same numbers.
 */
export function WeatherAnalysis({ map, places, bounds, model, at, onClose }: {
  map: MlMap | null; places: Place[]; bounds: Bounds; model: ModelId; at?: number; onClose: () => void;
}) {
  const a = useMemo(() => analyse(places), [places]);
  const [v, setV] = useState<Var>("temp");
  if (!a) return null;
  const off = places[0]?.utcOffset ?? 0;
  const side = (s: Spot) => sideOf(s, bounds, ar());
  const go = (s: Spot) => map?.flyTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 9), duration: 700 });
  const Where = ({ s, text }: { s: Spot; text: string }) => (
    <button type="button" className="wa-where" onClick={() => go(s)} title={L(`Show on the map (${s.lat.toFixed(3)}, ${s.lon.toFixed(3)})`, `إظهار على الخريطة (${s.lat.toFixed(3)}، ${s.lon.toFixed(3)})`)}>{text}</button>
  );
  const m = MODELS.find((x) => x.id === model)!;
  const explain = () => openAssistant(prompt(a, bounds, off));

  return (
    <section className="wt-card wa" aria-label={L("Weather analysis", "تحليل الطقس")} data-testid="wt-analysis" data-no-i18n>
      <header className="wt-card-head">
        <span className="wt-card-title"><b>{L("Weather analysis", "تحليل الطقس")}</b>
          <small>{L(`This view · ${a.points} model points · ${dayHour(a.from, off)} → ${dayHour(a.to, off)}`, `المنطقة الظاهرة · ${a.points} نقطة نموذج · ${dayHour(a.from, off)} ← ${dayHour(a.to, off)}`)}</small></span>
        <button type="button" className="wt-x" onClick={onClose} aria-label={L("Close", "إغلاق")}><X size={15} /></button>
      </header>

      <h4>{L("Now", "الآن")} <small className="num">{hhmm(a.nowTime, off)}</small></h4>
      <dl className="wa-rows">
        <div><dt>{L("Temperature", "الحرارة")}</dt><dd className="num">{f0(a.temp.now.min.v)}–{f0(a.temp.now.max.v)} °C <small>{L("mean", "المتوسط")} {f1(a.temp.now.mean)}</small>
          <span>{L("hottest", "الأحرّ")} <Where s={a.temp.now.max} text={side(a.temp.now.max)} /> · {L("coolest", "الأبرد")} <Where s={a.temp.now.min} text={side(a.temp.now.min)} /></span></dd></div>
        <div><dt>{L("Wind", "الرياح")}</dt><dd className="num">{f0(a.wind.now.mean)} km/h <small>{L("max", "الأقصى")} {f0(a.wind.now.max.v)}</small>
          {a.wind.dominant && <span>{L("from", "من")} {compass(a.wind.dominant.from, ar())} ({a.wind.dominant.from}°) · {L("steadiness", "الثبات")} {Math.round(a.wind.dominant.steadiness * 100)}% · {L("strongest", "الأقوى")} <Where s={a.wind.now.max} text={side(a.wind.now.max)} /></span>}</dd></div>
        <div><dt>{L("Humidity", "الرطوبة")}</dt><dd className="num">{f0(a.humidity.min.v)}–{f0(a.humidity.max.v)} % <small>{L("clouds", "الغيوم")} {f0(a.clouds.mean)} %</small></dd></div>
        {a.pressure && <div><dt>{L("Pressure", "الضغط")}</dt><dd className="num">{f0(a.pressure.now.min.v)}–{f0(a.pressure.now.max.v)} hPa
          <span>{L("24 h change", "التغير في 24 س")} {f1(a.pressure.change24.fall.v)} … {a.pressure.change24.rise.v > 0 ? "+" : ""}{f1(a.pressure.change24.rise.v)} hPa</span></dd></div>}
      </dl>

      <h4>{L("Next 24 hours", "الساعات الـ24 القادمة")}</h4>
      <dl className="wa-rows">
        <div><dt>{L("Highest", "الأعلى")}</dt><dd className="num">{f0(a.temp.next24.max.v)} °C <span>{dayHour(a.temp.next24.max.time, off)} · <Where s={a.temp.next24.max} text={side(a.temp.next24.max)} /></span></dd></div>
        {a.wind.gust24 && <div><dt>{L("Strongest gust", "أقوى هبة")}</dt><dd className="num">{f0(a.wind.gust24.v)} km/h <span>{dayHour(a.wind.gust24.time, off)} · <Where s={a.wind.gust24} text={side(a.wind.gust24)} /></span></dd></div>}
        <div><dt>{L("Rain", "المطر")}</dt><dd className="num">{a.rain.next24.max.v < 0.1 ? L("dry everywhere", "جاف في كل مكان")
          : <>{L("up to", "حتى")} {f1(a.rain.next24.max.v)} mm <small>{L("mean", "المتوسط")} {f1(a.rain.next24.mean)} · {Math.round(a.rain.next24.wetShare * 100)}% {L("of the area ≥ 1 mm", "من المنطقة ≥ 1 مم")}</small>
            <span>{L("wettest", "الأكثر مطراً")} <Where s={a.rain.next24.max} text={side(a.rain.next24.max)} />{a.rain.peakHour && <> · {L("peak", "الذروة")} {f1(a.rain.peakHour.v)} mm/h {dayHour(a.rain.peakHour.time, off)}</>}</span></>}</dd></div>
        <div><dt>{L("Last 24 h", "آخر 24 ساعة")}</dt><dd className="num">{a.rain.past24.max.v < 0.1 ? L("no rain", "لا مطر") : <>{L("rain up to", "مطر حتى")} {f1(a.rain.past24.max.v)} mm</>}</dd></div>
      </dl>

      <div className="wa-trend">
        <div className="wa-seg" role="group" aria-label={L("Trend", "الاتجاه")}>
          {(["temp", "wind", "rain"] as Var[]).map((k) => (
            <button key={k} type="button" aria-pressed={v === k} onClick={() => setV(k)}>{k === "temp" ? L("Temperature", "الحرارة") : k === "wind" ? L("Wind", "الرياح") : L("Rain", "المطر")}</button>
          ))}
        </div>
        <Trend s={v === "temp" ? a.temp.series : v === "wind" ? a.wind.series : a.rain.series} now={a.nowTime} off={off} unit={v === "temp" ? "°C" : v === "wind" ? "km/h" : "mm/h"} bars={v === "rain"} />
      </div>

      <h4>{L("To watch", "للمتابعة")}</h4>
      {a.risks.length ? (
        <ul className="wa-risks">
          {a.risks.map((r, i) => (
            <li key={i} className={`lv${r.level}`} title={r.rule}>
              <span className={`wa-when ${r.when}`}>{r.when === "now" ? L("Now", "الآن") : L("Forecast", "متوقع")}</span>
              <b>{L(...RISK_NAME[r.kind])}</b>
              <span className="num">{r.kind === "pressure" && r.where.v > 0 ? "+" : ""}{r.kind === "thunder" && r.where.v >= 95 && r.where.v < 100 ? L("storm in the model", "عاصفة في النموذج") : `${f1(r.where.v)} ${RISK_UNIT[r.kind]}`}</span>
              <Where s={r.where} text={`${side(r.where)}${r.points > 1 ? L(` · ${r.points} points`, ` · ${r.points} نقاط`) : ""}`} />
              {r.where.time && <small>{dayHour(r.where.time, off)}</small>}
            </li>
          ))}
        </ul>
      ) : <p className="wa-calm">{L("Nothing above the thresholds in the next 24 hours.", "لا شيء فوق الحدود في الساعات الـ24 القادمة.")}</p>}

      <footer className="wa-foot">
        <button type="button" className="wa-ai" onClick={explain}><Sparkles size={14} aria-hidden />{L("Explain this analysis", "اشرح هذا التحليل")}</button>
        <small>{L(`Open-Meteo · ${m.en} · updated ${at ? new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}. Past hours are the model's analysis, not station readings; later hours are forecast.`,
          `Open-Meteo · ${m.ar} · حُدّث ${at ? new Date(at).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }) : ""}. الساعات الماضية من تحليل النموذج وليست قراءات محطات؛ اللاحقة توقعات.`)}
          {a.missing.length ? L(` Missing: ${a.missing.join(", ")}.`, ` ناقص: ${a.missing.join("، ")}.`) : ""}</small>
      </footer>
    </section>
  );
}

/** The view's mean as a line over its min–max band, yesterday → tomorrow, with a "now" line. */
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
    <svg className="wa-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${unit}`} style={{ direction: "ltr" }}>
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
