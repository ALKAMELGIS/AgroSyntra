import { useMemo, useState } from "react";
import { currentLang } from "@/lib/i18n";
import { date, num } from "@/lib/format";

/** One day of the root-zone water balance (FAO-56), as the irrigation plan sends it. */
export type WaterDay = { date: string; soil_water_pct: number; forecast: boolean };

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const WAVE = "M0 6 Q 18.75 0 37.5 6 T 75 6 T 112.5 6 T 150 6 T 187.5 6 T 225 6 T 262.5 6 T 300 6 V12 H0Z";

/** Water rising to `pct` with a moving surface, the irrigation line across it. */
function Water({ pct, line }: { pct: number; line: number }) {
  return (
    <>
      <div className="wp-water" style={{ height: `${clamp(pct)}%` }}>
        <svg className="wp-surf" viewBox="0 0 300 12" preserveAspectRatio="none" aria-hidden><path d={WAVE} /></svg>
      </div>
      <div className="wp-line" style={{ bottom: `${clamp(line)}%` }} aria-hidden />
    </>
  );
}

/** Design C1 (Dec 2026): the field as a centre pivot filled to the root zone's real share of water, its arm turning and
 *  dropping water while the field is under the irrigation line; a tank with the figure; the week as small tanks — a tap
 *  on a day fills the pivot and the tank to that day. */
export function WaterPivot({ name, days, today, line, tawMm, status, irrigate, onPlan }: {
  name: string; days: WaterDay[]; today: string; line: number; tawMm: number; status: { label: string; tone: string };
  irrigate: boolean; onPlan?: () => void;
}) {
  const idxToday = Math.max(0, days.findIndex((d) => d.date === today));
  const [pick, setPick] = useState<string | null>(null);
  const cur = days.find((d) => d.date === pick) ?? days[idxToday];
  const pct = Math.round(clamp(cur?.soil_water_pct ?? 0));
  const mm = (pct / 100) * tawMm;

  // under the line since: the first day of the current run below it, up to today
  const since = useMemo(() => {
    let i = idxToday;
    if (!days[i] || days[i].soil_water_pct >= line) return null;
    while (i > 0 && days[i - 1].soil_water_pct < line) i--;
    return days[i].date;
  }, [days, idxToday, line]);
  const empty = days.find((d, i) => i > idxToday && d.soil_water_pct <= 1)?.date ?? null;
  const fill = Math.max(0, tawMm - ((days[idxToday]?.soil_water_pct ?? 0) / 100) * tawMm);

  // six small tanks: three past days, today, two forecast days (spread over what the plan holds)
  const strip = useMemo(() => {
    const past = days.slice(0, idxToday), next = days.slice(idxToday + 1);
    const step = (a: WaterDay[], n: number, fromEnd: boolean) => {
      if (a.length <= n) return a;
      const out: WaterDay[] = [];
      for (let k = n; k >= 1; k--) out.push(a[fromEnd ? a.length - 1 - Math.round(((k - 1) * (a.length - 1)) / Math.max(1, n - 1)) : Math.round(((n - k) * (a.length - 1)) / Math.max(1, n - 1))]);
      return fromEnd ? out : out;
    };
    const p = step(past, 3, true).sort((a, b) => a.date.localeCompare(b.date));
    const f = step(next, 2, false).sort((a, b) => a.date.localeCompare(b.date));
    return [...p, ...(days[idxToday] ? [days[idxToday]] : []), ...f];
  }, [days, idxToday]);

  const short = (d: string) => date(d).replace(/,?\s*\d{4}$/, "");
  const dayLabel = (d: string) => (d === today ? L("Today", "اليوم") : short(d));
  return (
    <section className={`wp${irrigate ? " is-dry" : ""}`} aria-label={L("Water in the root zone", "الماء في المنطقة الجذرية")}>
      <div className="wp-pivot" role="img" aria-label={L(`${name}: ${pct}% of the root zone's water`, `${name}: ${pct}% من ماء المنطقة الجذرية`)}>
        <Water pct={pct} line={line} />
        <div className="wp-arm" aria-hidden>{irrigate && <><i /><i /><i /></>}</div>
        <span className="wp-hub" aria-hidden />
      </div>
      <div className="wp-body">
        <div className="wp-head">
          <b>{name} · {pick && pick !== today ? short(pick) : L("water today", "الماء اليوم")}</b>
          <span className={`wp-pill is-${status.tone}`}>● {status.label}</span>
        </div>
        <div className="wp-now">
          <div className="wp-tank"><Water pct={pct} line={line} /></div>
          <div className="wp-fig num">{pct}%<small>{L(`${num(mm, 0)} of ${num(tawMm, 0)} mm in the root zone`, `${num(mm, 0)} من ${num(tawMm, 0)} مم في المنطقة الجذرية`)}</small></div>
        </div>
        <p className="wp-note">
          {since ? <>{L("Under the", "تحت خط")} {line}% {L("line since", "منذ")} <b>{short(since)}</b></> : <>{L("Above the", "فوق خط")} {line}% {L("line", "")}</>}
          {empty && <> · {L("empty around", "يفرغ نحو")} <b>{short(empty)}</b></>}
          {" · "}{L("a full irrigation is", "الرية الكاملة")} <b className="num">{num(fill, 0)} {L("mm", "مم")}</b>
        </p>
        {onPlan && <button type="button" className="wp-go" onClick={onPlan}>{L("Log irrigation", "سجّل رية")}</button>}
        <div className="wp-days" role="tablist" aria-label={L("Days", "الأيام")}>
          {strip.map((d) => {
            const v = Math.round(clamp(d.soil_water_pct));
            return (
              <button key={d.date} type="button" role="tab" aria-selected={(pick ?? today) === d.date}
                className={`wp-day${d.date === today ? " is-today" : ""}${d.forecast ? " is-fc" : ""}${v <= 1 ? " is-empty" : ""}`}
                onClick={() => setPick(d.date === today ? null : d.date)}>
                <span className="wp-mini"><Water pct={v} line={line} /></span>
                <b className="num">{v}%</b><small>{dayLabel(d.date)}</small>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
