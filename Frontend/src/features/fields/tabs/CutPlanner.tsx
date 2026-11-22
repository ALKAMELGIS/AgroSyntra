import { FileSpreadsheet, FileText, Scissors } from "lucide-react";
import { useState } from "react";
import { Button, useToast } from "@/design-system/components";
import { download, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { QuickLog } from "../QuickLog";
import "./cut-planner.css";

type Cut = { date: string; amount: number | null; unit: string; per_ha: number | null; unit_ha: string; interval_days?: number; interval_gdd?: number | null };
type Plan = {
  forage: boolean; status: "good" | "watch" | "nodata"; headline: string; why: string; today: string; last_cut: string | null; eta: string | null;
  since_days: number | null; since_gdd: number | null; progress: number | null; target: { by: string; gdd: number | null; days: number | null; n: number } | null;
  dry: { start: string; end: string } | null; dry_any: { start: string; end: string } | null; beyond_forecast?: boolean; cuts: Cut[];
  regrowth: { ndvi: number; before_cut: number | null; share: number | null; points: { date: string; mean: number }[] } | null;
  yield: { mean: number; unit: string; n: number } | null; this_year: number; last_year_to_date: number; forecast: { date: string }[];
};

const day = (s: string) => new Date(`${s}T00:00:00`).getTime();
const dm = (s: string, ar: boolean) => new Date(`${s}T00:00:00`).toLocaleDateString(ar ? "ar" : "en-GB", { day: "numeric", month: "short" });

/** Forage cut planner: the next cut from this field's own regrowth, the drying window and the cuts of the season.
    Shown for alfalfa / Rhodes grass fields, or wherever a cut has been logged. */
export function CutPlannerCard({ field }: { field: FieldT }) {
  const ar = currentLang() === "ar";
  const lang = ar ? "ar" : "en";
  const L = (en: string, a: string) => (ar ? a : en);
  const { can } = useAuth();
  const toast = useToast();
  const p = useApi<Plan>(`/fields/${field.id}/records/cuts?lang=${lang}`, [field.id, lang]);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState(false);
  const v = p.data;
  if (!v || (!v.forage && !v.cuts.length)) return null;
  const get = async (fmt: "pdf" | "xlsx") => {
    setBusy(fmt);
    try { await download(`/fields/${field.id}/records/cuts?format=${fmt}&lang=${lang}`, `${field.name}-cut-planner.${fmt}`); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };

  // the regrowth track: last cut → suggested cut, with today and the drying window on it
  let track = null;
  if (v.last_cut && v.eta) {
    const a = day(v.last_cut), b = Math.max(day(v.eta), day(v.today)) + 4 * 86400000;
    const pos = (s: string) => Math.max(0, Math.min(100, ((day(s) - a) / (b - a)) * 100));
    const dry = v.dry ?? (v.beyond_forecast ? null : v.dry_any);
    track = (
      <div className="cpl-track" aria-hidden>
        <div className="cpl-bar">
          <i className="cpl-grown" style={{ width: `${pos(v.today)}%` }} />
          {dry && <i className="cpl-dry" style={{ insetInlineStart: `${pos(dry.start)}%`, width: `${Math.max(2, pos(dry.end) - pos(dry.start) + 3)}%` }} />}
          <i className="cpl-eta" style={{ insetInlineStart: `${pos(v.eta)}%` }} />
          <i className="cpl-now" style={{ insetInlineStart: `${pos(v.today)}%` }} />
        </div>
        <div className="cpl-ticks">
          <span>{L("Cut", "حشّة")} {dm(v.last_cut, ar)}</span>
          <span>{L("Today", "اليوم")}</span>
          <span>{L("Next", "التالية")} {dm(v.eta, ar)}</span>
        </div>
      </div>
    );
  }
  const pts = v.regrowth?.points ?? [];
  const spark = pts.length >= 2 ? (() => {
    const a = day(pts[0].date), b = day(pts[pts.length - 1].date) || a + 1;
    const xy = pts.map((q) => `${((day(q.date) - a) / Math.max(b - a, 1)) * 100},${40 - q.mean * 40}`).join(" ");
    return <svg className="cpl-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden><polyline points={xy} /></svg>;
  })() : null;

  return (
    <section className="ov-card cpl" data-no-i18n>
      <header className="cpl-head">
        <span className="cpl-mark" aria-hidden><Scissors size={16} /></span>
        <div><h3>{L("Cut planner", "مخطط الحشّ")}</h3><p>{L("When to cut, and whether the hay will dry", "متى تحشّ، وهل سيجفّ الدريس")}</p></div>
      </header>
      <div className={`cpl-verdict is-${v.status}`}><b>{v.headline}</b><p>{v.why}</p></div>
      {track}
      <dl className="cpl-figs">
        <div><dt>{L("Since the last cut", "منذ آخر حشّة")}</dt><dd className="num">{v.since_days != null ? `${v.since_days} ${L("days", "يوماً")}` : "—"}</dd>
          <span>{v.since_gdd != null ? `${Math.round(v.since_gdd)} ${L("°C·d", "°م·يوم")}` : ""}</span></div>
        <div><dt>{L("Drying window", "نافذة التجفيف")}</dt><dd className={v.dry ? "is-good" : v.forecast.length && !v.beyond_forecast ? "is-watch" : ""}>{v.dry ? dm(v.dry.start, ar) : v.beyond_forecast ? L("later", "لاحقاً") : v.dry_any ? dm(v.dry_any.start, ar) : L("none in forecast", "لا توجد")}</dd>
          <span>{v.beyond_forecast && !v.dry ? L("beyond the forecast", "بعد مدى التوقعات") : L("3 dry days in a row", "3 أيام جافة متتالية")}</span></div>
        <div><dt>{L("Regrowth (NDVI)", "إعادة النمو (NDVI)")}</dt><dd className="num">{v.regrowth?.share != null ? `${Math.round(v.regrowth.share * 100)} %` : v.regrowth ? v.regrowth.ndvi.toFixed(2) : "—"}</dd>
          {spark ?? <span>{L("of the level before the cut", "من مستواه قبل الحشّ")}</span>}</div>
        <div>{v.yield ? <><dt>{L("Yield per cut", "الإنتاج لكل حشّة")}</dt><dd className="num">{v.yield.mean.toFixed(1)}</dd><span>{ar ? ({ "bales/ha": "بالة/هكتار", "t/ha": "طن/هكتار", "t DM/ha": "طن م.ج/هكتار" } as Record<string, string>)[v.yield.unit] ?? v.yield.unit : v.yield.unit} · {v.yield.n} {L("cuts", "حشّات")}</span></>
          : <><dt>{L("Cuts this year", "حشّات هذا العام")}</dt><dd className="num">{v.this_year}</dd><span>{L(`${v.last_year_to_date} by now last year`, `${v.last_year_to_date} حتى الآن العام الماضي`)}</span></>}</div>
      </dl>
      <footer className="cpl-act">
        {can("operations:write") && <Button variant={v.last_cut ? undefined : "primary"} icon={<Scissors size={15} />} onClick={() => setLog(true)}>{L("Log a cut", "سجّل حشّة")}</Button>}
        {can("reports:create") && <>
          <Button icon={<FileText size={15} />} loading={busy === "pdf"} onClick={() => get("pdf")}>PDF</Button>
          <Button variant="ghost" icon={<FileSpreadsheet size={15} />} loading={busy === "xlsx"} onClick={() => get("xlsx")}>Excel</Button>
        </>}
      </footer>
      {log && <QuickLog field={field} initialKind="cut" onClose={() => setLog(false)} onSaved={() => p.reload()} />}
    </section>
  );
}
