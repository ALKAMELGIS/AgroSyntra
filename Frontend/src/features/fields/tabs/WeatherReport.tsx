import { FileDown, FileSpreadsheet, FileText, FileType2, Share2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button, Spinner, useToast } from "@/design-system/components";
import { DateRangePicker, ymd, type RangePreset } from "@/design-system/DatePicker";
import { download, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { ShareReportModal } from "@/features/settings/ReportDelivery";
import "@/features/fleet/fleet.css";

/**
 * Weather report for any period of a field: pick the days (past, the coming 15 days or both), the weather elements
 * and the format; the server draws a chart per element and adds advice on weather, irrigation, the crop, the soil
 * and diseases.
 */
type Element = { key: string; en: string; ar: string; unit: string; unit_ar: string; what_en: string; what_ar: string; default: boolean };
type Catalog = { elements: Element[]; max_days: number; ahead_days: number };
type Fmt = "pdf" | "docx" | "xlsx";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const day = (n: number) => ymd(new Date(Date.now() + n * 864e5));
const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;

export function WeatherReportCard({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const cat = useApi<Catalog>("/weather-report/elements");
  const ahead = cat.data?.ahead_days ?? 15;
  const presets: RangePreset[] = useMemo(() => [
    { label: L("Last 7 days", "آخر 7 أيام"), range: () => [day(-6), day(0)] },
    { label: L("Last 30 days", "آخر 30 يوماً"), range: () => [day(-29), day(0)] },
    { label: L("Last 30 days and next 7", "آخر 30 يوماً والأيام السبعة القادمة"), range: () => [day(-29), day(7)] },
    { label: L(`Next ${ahead} days`, `الأيام الـ${ahead} القادمة`), range: () => [day(0), day(ahead)] },
    { label: L("Last 12 months", "آخر 12 شهراً"), range: () => [day(-364), day(0)] },
    { label: L("Last year", "السنة الماضية"), range: () => { const y = new Date().getFullYear() - 1; return [`${y}-01-01`, `${y}-12-31`]; } },
  ], [ahead]);
  const [range, setRange] = useState<[string, string]>(() => [day(-29), day(7)]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [fmt, setFmt] = useState<Fmt>("pdf");
  const [lang, setLang] = useState<"en" | "ar">(currentLang() === "ar" ? "ar" : "en");
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const els = cat.data?.elements ?? [];
  const chosen = picked ?? els.filter((e) => e.default).map((e) => e.key);
  const toggle = (k: string) => setPicked(chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]);
  const n = span(range[0], range[1]);
  const tooLong = cat.data ? n > cat.data.max_days : false;
  const ok = chosen.length > 0 && !tooLong;
  const ar = currentLang() === "ar";
  const formats: { id: Fmt; icon: ReactNode; title: string }[] = [
    { id: "pdf", icon: <FileText size={20} />, title: "PDF" },
    { id: "docx", icon: <FileType2 size={20} />, title: "Word" },
    { id: "xlsx", icon: <FileSpreadsheet size={20} />, title: "Excel" },
  ];
  const q = new URLSearchParams({ start: range[0], end: range[1], format: fmt, lang, elements: chosen.join(",") });
  const get = async () => {
    setBusy(true);
    try {
      await download(`/fields/${field.id}/weather-report?${q.toString()}`, `${field.name.replace(/[^\p{L}\p{N}_-]+/gu, "_")}-weather-${range[0]}-${range[1]}.${fmt}`);
      toast(L("Weather report ready (2 credits)", "تقرير الطقس جاهز (رصيدان)"));
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  if (!can("reports:create")) return null;
  return (
    <section className="ov-card wr">
      <div className="wr-head">
        <h3>{L("Weather report", "تقرير الطقس")}</h3>
        <p className="subtle">{L("Any period: past days, the coming 15 days, or both. A chart for each element you pick, and advice on irrigation, the crop, the soil and diseases.",
          "أي فترة: أيام مضت، أو الأيام الـ15 القادمة، أو الاثنان. رسم بياني لكل عنصر تختاره، ونصائح في الري والمحصول والتربة والأمراض.")}</p>
      </div>

      <div className="wr-row">
        <span className="wr-label">{L("Period", "الفترة")}</span>
        <DateRangePicker value={range} onChange={(r) => setRange(r)} presets={presets} max={day(ahead)} />
        <span className="subtle num" data-no-i18n>{L(`${n} days`, `${n} يوماً`)}{range[1] > day(0) ? L(" · includes forecast", " · تشمل توقعات") : ""}</span>
      </div>
      {tooLong && <p className="wr-warn" role="alert">{L("A report covers up to five years: pick a shorter period.", "التقرير يغطي حتى خمس سنوات: اختر فترة أقصر.")}</p>}

      <div className="wr-row wr-row--top">
        <span className="wr-label">{L("Elements", "العناصر")}</span>
        <div className="wr-els-wrap">
          {cat.loading && !cat.data ? <Spinner /> : (
            <div className="wr-els" role="group" aria-label={L("Weather elements", "عناصر الطقس")}>
              {els.map((e) => (
                <label key={e.key} className={`wr-el ${chosen.includes(e.key) ? "is-on" : ""}`} title={ar ? e.what_ar : e.what_en}>
                  <input type="checkbox" checked={chosen.includes(e.key)} onChange={() => toggle(e.key)} />
                  <span data-no-i18n>{ar ? e.ar : e.en}</span>
                  <small className="num" data-no-i18n>{ar ? e.unit_ar : e.unit}</small>
                </label>
              ))}
            </div>
          )}
          <div className="wr-quick">
            <button type="button" onClick={() => setPicked(null)}>{L("The essentials", "الأساسية")}</button>
            <button type="button" onClick={() => setPicked(els.map((e) => e.key))}>{L("All", "الكل")}</button>
            <button type="button" onClick={() => setPicked([])}>{L("None", "لا شيء")}</button>
            <span className="subtle" data-no-i18n>{L(`${chosen.length} chosen`, `${chosen.length} مختارة`)}</span>
          </div>
        </div>
      </div>

      <div className="wr-row">
        <span className="wr-label">{L("Format", "الصيغة")}</span>
        <div className="sr-formats wr-formats" role="radiogroup" aria-label={L("Format", "الصيغة")}>
          {formats.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={fmt === f.id} className={`sr-fmt ${fmt === f.id ? "is-on" : ""}`} onClick={() => setFmt(f.id)}>
              <span className={`sr-ic sr-ic--${f.id}`}>{f.icon}</span><span><b>{f.title}</b></span>
            </button>
          ))}
        </div>
        <label className="wr-lang"><span className="sr-only">{L("Language", "اللغة")}</span>
          <select className="select" value={lang} onChange={(e) => setLang(e.target.value as "en" | "ar")} aria-label={L("Report language", "لغة التقرير")}>
            <option value="ar">العربية</option><option value="en">English</option>
          </select></label>
      </div>

      <div className="wr-actions">
        <Button variant="primary" icon={<FileDown size={15} />} loading={busy} disabled={!ok} onClick={get}>{L("Download report", "تنزيل التقرير")}</Button>
        <Button icon={<Share2 size={15} />} disabled={!ok} onClick={() => setSharing(true)}>{L("Share link", "رابط مشاركة")}</Button>
        {!chosen.length && <span className="wr-warn">{L("Pick at least one element", "اختر عنصراً واحداً على الأقل")}</span>}
      </div>
      {sharing && <ShareReportModal title={`${L("Weather report", "تقرير الطقس")} · ${field.name}`} onClose={() => setSharing(false)}
        body={{ kind: "weather", field_id: field.id, start: range[0], end: range[1], elements: chosen, format: fmt, lang }} />}
    </section>
  );
}
