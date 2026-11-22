import { Download, FileDown, FileSpreadsheet, FileText, FileType2, Share2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Spinner, useToast } from "@/design-system/components";
import { download, type FieldT, type Prescription, type Season, type ZoneMapT } from "@/lib/api";
import { currentLang } from "@/lib/i18n";
import "@/features/fleet/fleet.css";
import { ShareReportModal } from "@/features/settings/ReportDelivery";
import { WeatherReportCard } from "./WeatherReport";
import { WeeklyBriefCard } from "./WeeklyBrief";
import { CutPlannerCard } from "./CutPlanner";
import { FarmRecordsCard } from "./FarmRecords";
import { SeasonCloseCard } from "./SeasonClose";

type Fmt = "pdf" | "docx" | "xlsx";
const FORMATS: { id: Fmt; icon: ReactNode; title: string; who: string }[] = [
  { id: "pdf", icon: <FileText size={20} />, title: "PDF", who: "To print or send — the field today, the season curve and what to do." },
  { id: "docx", icon: <FileType2 size={20} />, title: "Word", who: "For your agronomist — edit it and add a comment before sending." },
  { id: "xlsx", icon: <FileSpreadsheet size={20} />, title: "Excel", who: "Every number by date, zone and operation, with a live chart." },
];
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

export function ReportsTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id]);
  const rxs = useApi<Prescription[]>(`/fields/${field.id}/prescriptions`, [field.id]);
  const seasons = useApi<Season[]>("/seasons");
  const [fmt, setFmt] = useState<Fmt>("pdf");
  const [lang, setLang] = useState<"en" | "ar">(currentLang() === "ar" ? "ar" : "en");
  const [season, setSeason] = useState("");
  const [sharing, setSharing] = useState(false);
  const get = async (key: string, path: string, name: string, credits?: string) => {
    setBusy(key);
    try { await download(path, name); if (credits) toast(credits); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const safe = field.name.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  return (
    <div className="col gap-4">
      <WeeklyBriefCard field={field} />
      <CutPlannerCard field={field} />
      <FarmRecordsCard field={field} />
      <SeasonCloseCard field={field} />
      <section className="ov-card">
        <h3>Field report</h3>
        {can("reports:create") ? (
          <div className="sr">
            <div className="sr-formats" role="radiogroup" aria-label="Format">
              {FORMATS.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={fmt === f.id} className={`sr-fmt ${fmt === f.id ? "is-on" : ""}`} onClick={() => setFmt(f.id)}>
                  <span className={`sr-ic sr-ic--${f.id}`}>{f.icon}</span>
                  <span><b>{f.title}</b>{f.id === "pdf" && <em className="sr-rec">Recommended</em>}</span>
                </button>
              ))}
            </div>
            <div className="ir-form">
              <label className="ir-f"><span>Season</span>
                <select className="select" value={season} onChange={(e) => setSeason(e.target.value)}>
                  <option value="">Last 12 months</option>
                  {(seasons.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select></label>
              <label className="ir-f"><span>Language</span>
                <select className="select" value={lang} onChange={(e) => setLang(e.target.value as "en" | "ar")}>
                  <option value="ar">العربية</option><option value="en">English</option>
                </select></label>
            </div>
            <div className="row wrap" style={{ gap: 8 }}><Button variant="primary" icon={<FileDown size={15} />} loading={busy === "report"}
              onClick={() => get("report", `/fields/${field.id}/report?${new URLSearchParams({ format: fmt, lang, ...(season ? { season_id: season } : {}) }).toString()}`,
                `${safe}-report.${fmt}`, "Report generated (2 credits)")}>Download report</Button>
              <Button icon={<Share2 size={15} />} onClick={() => setSharing(true)}>Share link</Button></div>
            {sharing && <ShareReportModal title={`${field.name} — AgroSyntra`} onClose={() => setSharing(false)}
              body={{ kind: "field", field_id: field.id, format: fmt, lang, ...(season ? { season_id: season } : {}) }} />}
          </div>
        ) : <p className="subtle">Your role cannot generate reports.</p>}
      </section>
      <WeatherReportCard field={field} />
      <section className="ov-card">
        <h3>Boundary</h3>
        <div className="row wrap">
          <Button size="sm" icon={<Download size={14} />} loading={busy === "gj"} onClick={() => get("gj", `/fields/${field.id}/export?format=geojson`, `${safe}.geojson`)}>GeoJSON</Button>
          <Button size="sm" icon={<Download size={14} />} loading={busy === "shp"} onClick={() => get("shp", `/fields/${field.id}/export?format=shp`, `${safe}.zip`)}>Shapefile</Button>
        </div>
      </section>
      <section className="ov-card">
        <h3>Zone maps</h3>
        {zms.loading && !zms.data ? <Spinner /> : !zms.data?.length ? <p className="subtle">None yet.</p> : (
          <ul className="rep-list">
            {zms.data.map((z) => (
              <li key={z.id}>
                <span className="col" style={{ gap: 0 }}><b>{z.name}</b><span className="subtle">{date(z.created_at)} · {z.zones.length} zones</span></span>
                <span className="row">
                  {(["geojson", "csv", "shp"] as const).map((f) => (
                    <Button key={f} size="sm" variant="ghost" loading={busy === `${z.id}${f}`} onClick={() => get(`${z.id}${f}`, `/zone-maps/${z.id}/export?format=${f}`, `${z.name}.${f === "shp" ? "zip" : f}`)}>{f.toUpperCase()}</Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="ov-card">
        <h3>Prescription maps</h3>
        {rxs.loading && !rxs.data ? <Spinner /> : !rxs.data?.length ? <p className="subtle">None yet.</p> : (
          <ul className="rep-list">
            {rxs.data.map((r) => (
              <li key={r.id}>
                <span className="col" style={{ gap: 0 }}><b>{r.name}</b><span className="subtle">{date(r.application_date ?? r.created_at)}{r.summary.valid === false ? " · needs fixing" : ""}</span></span>
                <span className="row">
                  {(["shp", "geojson", "csv", "tif"] as const).map((f) => (
                    <Button key={f} size="sm" variant="ghost" disabled={r.summary.valid === false || !can("prescriptions:write")} loading={busy === `${r.id}${f}`}
                      onClick={() => get(`${r.id}${f}`, `/prescriptions/${r.id}/export?format=${f}`, `${r.name}.${f === "shp" ? "zip" : f}`, "Task map exported")}>{f === "tif" ? "GeoTIFF" : f.toUpperCase()}</Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
