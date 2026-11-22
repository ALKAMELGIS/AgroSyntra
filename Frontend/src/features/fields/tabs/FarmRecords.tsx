import { ClipboardPen, Droplets, FileSpreadsheet, FileText, SprayCan } from "lucide-react";
import { useState } from "react";
import { Button, useToast } from "@/design-system/components";
import { download, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { QuickLog } from "../QuickLog";
import { ReportZoneTable, type ReportZones } from "./ReportMaps";
import "./farm-records.css";

type Water = { need_mm: number; applied_mm: number; ratio: number | null; gross_m3: number; irrigations: number; start: string; weeks: { week: string; need: number; applied: number }[]; zones?: ReportZones | null };
type Spray = { rows: { date: string; product: string; kind: string }[]; harvest_from: string | null };

/** The field's own records as reports: water use (need vs applied) and the spray record, with one-tap logging. */
export function FarmRecordsCard({ field }: { field: FieldT }) {
  const ar = currentLang() === "ar";
  const L = (en: string, a: string) => (ar ? a : en);
  const { can } = useAuth();
  const toast = useToast();
  const water = useApi<Water>(`/fields/${field.id}/records/water`, [field.id]);
  const spray = useApi<Spray>(`/fields/${field.id}/records/spray`, [field.id]);
  const [log, setLog] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const lang = ar ? "ar" : "en";
  const get = async (rec: "water" | "spray", fmt: "pdf" | "xlsx") => {
    setBusy(`${rec}${fmt}`);
    try { await download(`/fields/${field.id}/records/${rec}?format=${fmt}&lang=${lang}`, `${field.name}-${rec === "water" ? "water-use" : "spray-record"}.${fmt}`); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const w = water.data, s = spray.data;
  const pct = w?.ratio != null ? Math.round(w.ratio * 100) : null;
  const tone = !w || !w.irrigations ? "" : pct! < 80 ? "is-watch" : pct! > 115 ? "is-watch" : "is-good";
  const top = Math.max(1, ...(w?.weeks.slice(-10) ?? []).flatMap((x) => [x.need, x.applied]));
  const reload = () => { water.reload(); spray.reload(); };
  return (
    <section className="ov-card frc">
      <header className="frc-head">
        <div><h3>{L("Farm records", "سجلات المزرعة")}</h3><p>{L("What was done on this field, turned into reports", "ما نُفّذ في هذا الحقل، كتقارير")}</p></div>
        {can("operations:write") && <Button icon={<ClipboardPen size={15} />} onClick={() => setLog(true)}>{L("Log work", "سجّل عملاً")}</Button>}
      </header>
      <div className="frc-grid" data-no-i18n>
        <article className="frc-item">
          <h4><Droplets size={15} />{L("Irrigation and water use", "الري واستهلاك الماء")}</h4>
          {!w ? <p className="frc-wait">…</p> : !w.irrigations ? (
            <p className="frc-empty">{L(`The crop needed ${Math.round(w.need_mm)} mm since sowing. Log irrigations to compare.`, `احتاج المحصول ${Math.round(w.need_mm)} مم منذ الزراعة. سجّل الريات لتظهر المقارنة.`)}</p>
          ) : (
            <>
              <p className={`frc-big ${tone}`}><b className="num">{pct} %</b><span>{L(`${Math.round(w.applied_mm)} of ${Math.round(w.need_mm)} mm needed · ${w.irrigations} irrigations`, `${Math.round(w.applied_mm)} من ${Math.round(w.need_mm)} مم · ${w.irrigations} ريات`)}</span></p>
              <div className="frc-bars" aria-hidden>
                {w.weeks.slice(-10).map((x) => <span key={x.week}><i style={{ height: `${(x.need / top) * 100}%` }} /><i className="is-applied" style={{ height: `${(x.applied / top) * 100}%` }} /></span>)}
              </div>
            </>
          )}
          <div className="frc-act">
            <Button size="sm" icon={<FileText size={14} />} loading={busy === "waterpdf"} onClick={() => get("water", "pdf")}>PDF</Button>
            <Button size="sm" variant="ghost" icon={<FileSpreadsheet size={14} />} loading={busy === "waterxlsx"} onClick={() => get("water", "xlsx")}>Excel</Button>
          </div>
        </article>
        <article className="frc-item">
          <h4><SprayCan size={15} />{L("Spray and application record", "سجل الرش والمعاملات")}</h4>
          {!s ? <p className="frc-wait">…</p> : !s.rows.length ? (
            <p className="frc-empty">{L("No spray or fertiliser logged this season.", "لم يُسجَّل رش أو تسميد هذا الموسم.")}</p>
          ) : (
            <>
              <p className={`frc-big ${s.harvest_from ? "is-watch" : "is-good"}`}><b className="num">{s.rows.length}</b>
                <span>{s.harvest_from ? L(`applications · harvest allowed from ${new Date(s.harvest_from).toLocaleDateString()}`, `معاملات · الحصاد مسموح من ${new Date(s.harvest_from).toLocaleDateString("ar")}`) : L("applications · no waiting period open", "معاملات · لا فترة أمان مفتوحة")}</span></p>
              <ul className="frc-list">{s.rows.slice(0, 3).map((x, i) => <li key={i}><span className="num">{x.date.slice(5).replace("-", "/")}</span>{x.product}</li>)}</ul>
            </>
          )}
          <div className="frc-act">
            <Button size="sm" icon={<FileText size={14} />} loading={busy === "spraypdf"} onClick={() => get("spray", "pdf")}>PDF</Button>
            <Button size="sm" variant="ghost" icon={<FileSpreadsheet size={14} />} loading={busy === "sprayxlsx"} onClick={() => get("spray", "xlsx")}>Excel</Button>
          </div>
        </article>
      </div>
      {w?.zones && <div className="frc-zones" data-no-i18n><ReportZoneTable zones={w.zones} lang={lang} focus="ndmi" /></div>}
      {log && <QuickLog field={field} onClose={() => setLog(false)} onSaved={reload} />}
    </section>
  );
}
