import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, Moon, Navigation, Snowflake, Sun, type LucideIcon } from "lucide-react";
import { currentLang } from "@/lib/i18n";
import { hourAt, SKY_WORDS, skyOf, type Place, type Sky } from "./openMeteo";
import { diseaseFor, etc, frostRisk, heatRisk, kcFromNdvi, riskClass, spray, sprayUntil, type Hour } from "./rules";

export const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const ltr = (s: string) => `⁦${s}⁩`;
const ICON: Record<Sky, LucideIcon> = { clear: Sun, partly: CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: Snowflake, storm: CloudLightning };
export function SkyIcon({ code, day = true, size = 18 }: { code: number; day?: boolean; size?: number }) {
  const k = skyOf(code);
  const I = k === "clear" && !day ? Moon : ICON[k];
  return <I size={size} aria-hidden />;
}
export const skyWords = (code: number) => { const w = SKY_WORDS[skyOf(code)]; return L(w[0], w[1]); };
const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString(currentLang() === "ar" ? "ar" : "en", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—");
export const deg = (v: number) => ltr(`${fmt(v)}°`);
export const kmh = (v: number) => ltr(`${fmt(v)} ${L("km/h", "كم/س")}`);
export const mm = (v: number, d = 1) => ltr(`${fmt(v, d)} ${L("mm", "مم")}`);
/** Local clock time of the place. */
export const clock = (p: Place, t: number) => new Date((t + p.utcOffset) * 1000).toISOString().slice(11, 16);
export const dayName = (p: Place, t: number, i: number) => i === 0 ? L("Today", "اليوم") : i === 1 ? L("Tomorrow", "غداً")
  : new Date((t + p.utcOffset) * 1000).toLocaleDateString(currentLang() === "ar" ? "ar" : "en-GB", { weekday: "short", timeZone: "UTC" });

/** Wind arrow pointing where the wind blows to (meteorological direction is where it comes from). */
export const WindArrow = ({ dir }: { dir: number }) => <Navigation size={13} aria-hidden style={{ transform: `rotate(${dir + 180 - 45}deg)` }} className="wt-arrow" />;

/** Index of today in the daily rows and the hours of daily row d. */
export const todayIndex = (p: Place) => { let k = 0; p.daily.time.forEach((t, i) => { if (t <= p.current.time) k = i; }); return k; };
export function hoursOfDay(p: Place, d: number): Hour[] {
  const a = p.daily.time[d], b = a + 86400;
  const out: Hour[] = [];
  p.hourly.time.forEach((t, i) => { if (t >= a && t < b) out.push(hourAt(p, i)); });
  return out;
}

/** "Good until 16:00" / "Marginal: wind 18 km/h" / "Do not spray: rain". */
export function sprayText(p: Place): { score: number; text: string } {
  const hours = p.hourly.time.map((_, i) => hourAt(p, i));
  const i = p.nowIndex;
  const v = spray(hours[i]);
  const until = sprayUntil(hours, i);
  const untilTxt = until < hours.length ? ` ${L("until", "حتى")} ${ltr(clock(p, p.hourly.time[until]))}` : "";
  const h = hours[i];
  const why = v.reason === "rain" ? L("rain", "مطر") : v.reason === "wind" ? `${L("wind", "رياح")} ${kmh(h.wind)}` : v.reason === "gusts" ? `${L("gusts", "هبات")} ${kmh(h.gust ?? 0)}`
    : v.reason === "heat" || v.reason === "warm" ? deg(h.t) : v.reason === "calm" ? L("almost no wind (drift, inversion)", "رياح شبه معدومة (انجراف، انقلاب حراري)") : "";
  if (v.score === 0) return { score: 0, text: `${L("Good", "مناسب")}${untilTxt}` };
  if (v.score === 0.5) return { score: 0.5, text: `${L("Marginal", "حدّي")}: ${why}${untilTxt}` };
  return { score: 1, text: `${L("Do not spray", "لا ترش")}: ${why}${untilTxt}` };
}

const RISK_WORDS = { low: ["Low", "منخفض"], mild: ["Mild", "خفيف"], high: ["High", "مرتفع"], severe: ["Severe", "شديد"] } as const;
export const riskWord = (v: number) => { const w = RISK_WORDS[riskClass(v)]; return L(w[0], w[1]); };

export type Risk = { kind: "heat" | "frost" | "rain" | "disease"; day: string; v: number; text: string; rule: string };
/** Risks of the next 3 days: heat, frost, heavy rain and the crop's disease model, each with its day. */
export function risks3(p: Place, crop: string | null): Risk[] {
  const out: Risk[] = [];
  const model = diseaseFor(crop);
  const d0 = todayIndex(p);
  for (let k = 0; k < 3; k++) {
    const d = d0 + k;
    if (d >= p.daily.time.length) break;
    const hours = hoursOfDay(p, d), prev = d > 0 ? hoursOfDay(p, d - 1) : undefined;
    const day = dayName(p, p.daily.time[d], k);
    const heat = Math.max(0, ...hours.map((h) => heatRisk(h.t)));
    const frost = Math.max(0, ...hours.map((h) => frostRisk(h.t)));
    const rain = p.daily.rain[d];
    const dis = hours.length ? model.day(hours, prev?.length ? prev : undefined) : 0;
    if (heat >= 0.25) out.push({ kind: "heat", day, v: heat, text: `${L("Heat", "حرارة")} ${deg(p.daily.tmax[d])}`, rule: L("Heat stress: (T − 30) / 10", "الإجهاد الحراري: (الحرارة − 30) / 10") });
    if (frost >= 0.25) out.push({ kind: "frost", day, v: frost, text: `${L("Frost", "صقيع")} ${deg(p.daily.tmin[d])}`, rule: L("Frost: (4 − T) / 4", "الصقيع: (4 − الحرارة) / 4") });
    if (rain >= 10) out.push({ kind: "rain", day, v: rain >= 25 ? 1 : 0.5, text: `${L("Heavy rain", "مطر غزير")} ${mm(rain, 0)}`, rule: L("Heavy rain: ≥ 10 mm a day (≥ 25 mm severe)", "مطر غزير: ≥ 10 مم في اليوم (≥ 25 مم شديد)") });
    if (dis >= 0.5) out.push({ kind: "disease", day, v: dis, text: `${L(model.en, model.ar)}: ${dis >= 1 ? L("infection likely", "إصابة محتملة") : L("watch", "مراقبة")}`, rule: L(model.ruleEn, model.ruleAr) });
  }
  return out;
}

/** Crop water use today: ET₀ (today) × Kc from the field's latest clear NDVI. */
export function waterToday(p: Place, ndvi: number | null, ha: number) {
  const et0 = p.daily.et0[todayIndex(p)] ?? 0;
  if (ndvi == null) return { et0, kc: null as number | null, mm: null as number | null, m3: null as number | null };
  const kc = kcFromNdvi(ndvi);
  const w = etc(et0, kc, ha);
  return { et0, kc, mm: w.mm, m3: w.m3 };
}

export const rainNext = (p: Place, hours: number) => p.hourly.rain.slice(p.nowIndex + 1, p.nowIndex + 1 + hours).reduce((s, v) => s + v, 0);

/** "Now" block shared by the field card and the point card, laid out as a phone's weather card: the temperature large
 *  with the sky and today's high / low under it, the sky icon at the corner, feels-like, humidity and wind beside. */
export function NowBlock({ p }: { p: Place }) {
  const c = p.current;
  const d0 = todayIndex(p);
  return (
    <div className="wt-now">
      <span className="wt-now-t num" dir="ltr">{fmt(c.t, 1)}<small>°C</small></span>
      <span className="wt-now-sky"><SkyIcon code={c.code} day={c.isDay} size={40} /></span>
      <span className="wt-now-text">
        <b>{skyWords(c.code)}</b>
        <small className="num" dir="ltr">{L("H", "ع")} {fmt(p.daily.tmax[d0])}° {L("L", "د")} {fmt(p.daily.tmin[d0])}°</small>
      </span>
      <dl className="wt-now-facts">
        <div><dt>{L("Feels like", "المحسوسة")}</dt><dd className="num">{deg(c.feels)}</dd></div>
        <div><dt>{L("Humidity", "الرطوبة")}</dt><dd className="num">{ltr(`${fmt(c.rh)}%`)}</dd></div>
        <div title={L("Wind at 10 m; the arrow points where it blows", "الرياح على 10 م؛ السهم باتجاه هبوبها")}><dt>{L("Wind", "الرياح")}</dt><dd className="num"><WindArrow dir={c.dir} /> {kmh(c.wind)}</dd></div>
      </dl>
    </div>
  );
}

/** The next hours as columns: the time (the first is "Now"), the sky, the temperature. */
export function HoursRow({ p, n }: { p: Place; n: number }) {
  const idx = Array.from({ length: n }, (_, k) => p.nowIndex + k).filter((i) => i < p.hourly.time.length);
  return (
    <ol className="wt-hours">
      {idx.map((i, k) => (
        <li key={i} title={p.hourly.rain[i] >= 0.1 ? mm(p.hourly.rain[i]) : undefined}>
          <small className="num" dir="ltr">{k === 0 ? L("Now", "الآن") : clock(p, p.hourly.time[i])}</small>
          <SkyIcon code={p.hourly.code[i]} day={(() => { const h = Number(clock(p, p.hourly.time[i]).slice(0, 2)); return h >= 6 && h < 18; })()} size={17} />
          <b className="num" dir="ltr">{fmt(p.hourly.t[i])}°</b>
        </li>
      ))}
    </ol>
  );
}

/** The next days: name, sky, low, a bar from the day's low to its high on the scale of all the days shown (cool blue
 *  to warm orange), today's bar marked with the temperature now, high. Rain and ET₀ in each row's tooltip. */
export function DaysRows({ p, n }: { p: Place; n: number }) {
  const d0 = todayIndex(p);
  const rows = Array.from({ length: n }, (_, k) => d0 + k).filter((d) => d < p.daily.time.length);
  const lo = Math.min(...rows.map((d) => p.daily.tmin[d])), hi = Math.max(...rows.map((d) => p.daily.tmax[d])), span = hi - lo || 1;
  const pc = (v: number) => `${(((v - lo) / span) * 100).toFixed(1)}%`;
  return (
    <ul className="wt-days">
      {rows.map((d, k) => (
        <li key={d} title={`${L("Rain", "مطر")} ${mm(p.daily.rain[d])} · ET₀ ${mm(p.daily.et0[d])}`}>
          <span className="wt-day">{dayName(p, p.daily.time[d], k)}</span>
          <SkyIcon code={p.daily.code[d]} size={16} />
          <span className="num wt-lo" dir="ltr">{fmt(p.daily.tmin[d])}°</span>
          <span className="wt-range" dir="ltr" aria-hidden>
            <i style={{ left: pc(p.daily.tmin[d]), width: `calc(${pc(p.daily.tmax[d])} - ${pc(p.daily.tmin[d])})` }} />
            {k === 0 && <b style={{ left: pc(Math.min(Math.max(p.current.t, p.daily.tmin[d]), p.daily.tmax[d])) }} />}
          </span>
          <span className="num wt-hi" dir="ltr">{fmt(p.daily.tmax[d])}°</span>
        </li>
      ))}
    </ul>
  );
}

export const fmtNum = fmt;
export const ltrText = ltr;
