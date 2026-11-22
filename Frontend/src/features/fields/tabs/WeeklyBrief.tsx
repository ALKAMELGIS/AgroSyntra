import { CalendarClock, Copy, Droplets, FileSpreadsheet, FileText, Share2, SprayCan, Sprout, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Spinner, useToast } from "@/design-system/components";
import { download, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { ShareReportModal } from "@/features/settings/ReportDelivery";
import { ReportMapStrip, ReportZoneTable, type ReportMap, type ReportZones } from "./ReportMaps";
import "./weekly-brief.css";

type Task = { n: number; when: string; text: string; why: string; figure: string; tone: "water" | "risk" | "watch" | "ok" | null };
type Tile = { label: string; value: string; sub: string; tone: "good" | "watch" | null };
type Day = { date: string; day: string; dom: number; tmax: number | null; tmin: number | null; rain: number | null; et0: number | null; spray_hours: number; spray: string | null };
type Brief = {
  title: string; subtitle: string; field: string; meta: string; status: "good" | "watch" | "alert" | "nodata"; status_label: string; headline: string; why: string;
  tasks: Task[]; tiles: Tile[]; week_rows: Day[]; image_caption: string; sources: string; whatsapp: string; h: Record<string, string>; maps?: ReportMap[]; zones?: ReportZones | null;
};

const ICON: Record<string, ReactNode> = { water: <Droplets size={15} />, ok: <SprayCan size={15} />, risk: <TriangleAlert size={15} />, watch: <TriangleAlert size={15} /> };
const strip = (s: string) => s.replace(/[⁦-⁩]/g, "");

/** The weekly field brief, read in the app: the verdict, this week's tasks, the field now and the next 7 days —
    the same words as the PDF, the e-mail and the WhatsApp message. */
export function WeeklyBriefCard({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const [lang, setLang] = useState<"en" | "ar">(currentLang() === "ar" ? "ar" : "en");
  const b = useApi<Brief>(`/fields/${field.id}/brief?lang=${lang}`, [field.id, lang], { cache: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const safe = field.name.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  const get = async (fmt: "pdf" | "xlsx") => {
    setBusy(fmt);
    try { await download(`/fields/${field.id}/brief?format=${fmt}&lang=${lang}`, `${safe}-weekly-brief.${fmt}`); toast("Brief generated (2 credits)"); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const copy = async () => {
    const text = strip(b.data?.whatsapp ?? "");
    try { await navigator.clipboard.writeText(text); toast("Copied — paste it in WhatsApp"); } catch { toast(text); }
  };
  const v = b.data;
  return (
    <section className="ov-card wbf" dir={lang === "ar" ? "rtl" : "ltr"} lang={lang}>
      <header className="wbf-top">
        <span className="wbf-mark" aria-hidden><CalendarClock size={16} /></span>
        <div className="wbf-titles"><h3 data-no-i18n>{v ? strip(v.title) : lang === "ar" ? "الموجز الأسبوعي للحقل" : "Weekly field brief"}</h3>
          {v && <p data-no-i18n>{strip(v.subtitle)}</p>}</div>
        <div className="wbf-lang" role="radiogroup" aria-label="Language">
          {(["ar", "en"] as const).map((l) => <button key={l} type="button" role="radio" aria-checked={lang === l} className={lang === l ? "is-on" : ""} onClick={() => setLang(l)}>{l === "ar" ? "عربي" : "EN"}</button>)}
        </div>
      </header>

      {!v ? (b.error ? <p className="subtle">{errorMessage(b.error)}</p> : <div className="wbf-wait"><Spinner /></div>) : (
        <div className="wbf-body" data-no-i18n>
          <div className={`wbf-verdict is-${v.status}`}>
            <span className="wbf-dot" aria-hidden />
            <div><b>{strip(v.headline)}</b><p>{strip(v.why)}</p></div>
            <span className="wbf-pill">{v.status_label}</span>
          </div>

          <ol className="wbf-tasks">
            {v.tasks.map((x) => (
              <li key={x.n} className={x.tone ? `is-${x.tone}` : ""}>
                <span className="wbf-n">{x.n}</span>
                <span className="wbf-when">{strip(x.when)}</span>
                <span className="wbf-what"><b>{x.tone && ICON[x.tone]}{strip(x.text)}</b><small>{strip(x.why)}</small></span>
                {x.figure && <span className="wbf-fig">{strip(x.figure)}</span>}
              </li>
            ))}
          </ol>

          <dl className="wbf-tiles">
            {v.tiles.map((k) => (
              <div key={k.label} className={k.tone ? `is-${k.tone}` : ""}>
                <dt>{k.label === v.tiles[0].label && <Sprout size={13} />}{strip(k.label)}</dt>
                <dd>{strip(k.value)}</dd>
                <span>{strip(k.sub)}</span>
              </div>
            ))}
          </dl>

          {v.week_rows.length > 0 && (
            <div className="wbf-week" role="table" aria-label={v.h.next7}>
              {v.week_rows.map((d) => (
                <div key={d.date} role="row" className={d.spray ? "is-spray" : ""}>
                  <span className="wbf-d">{d.day}<em>{d.dom}</em></span>
                  <b className="num">{d.tmax != null ? Math.round(d.tmax) : "—"}°</b>
                  <span className="num wbf-lo">{d.tmin != null ? Math.round(d.tmin) : "—"}°</span>
                  <span className={`num wbf-rain${(d.rain ?? 0) >= 1 ? " is-wet" : ""}`}>{(d.rain ?? 0).toFixed(0)} {lang === "ar" ? "مم" : "mm"}</span>
                  <i className="wbf-spray" title={d.spray ? `${d.spray_hours} h` : undefined} />
                </div>
              ))}
            </div>
          )}
          <ReportMapStrip maps={v.maps ?? []} lang={lang} />
          <ReportZoneTable zones={v.zones} lang={lang} />
          <p className="wbf-src">{strip(v.sources)}</p>
        </div>
      )}

      {can("reports:create") && v && (
        <footer className="wbf-actions">
          <Button variant="primary" icon={<FileText size={15} />} loading={busy === "pdf"} onClick={() => get("pdf")}>PDF</Button>
          <Button icon={<FileSpreadsheet size={15} />} loading={busy === "xlsx"} onClick={() => get("xlsx")}>Excel</Button>
          <Button icon={<Copy size={15} />} onClick={copy}>WhatsApp text</Button>
          <Button variant="ghost" icon={<Share2 size={15} />} onClick={() => setSharing(true)}>Share link</Button>
          <Link className="wbf-every" to="/settings?s=reports">Send every Sunday</Link>
        </footer>
      )}
      {sharing && <ShareReportModal title={`${field.name} — ${v ? strip(v.title) : "Weekly field brief"}`} onClose={() => setSharing(false)}
        body={{ kind: "brief", field_id: field.id, format: "pdf", lang }} />}
    </section>
  );
}
