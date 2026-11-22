import { FileSpreadsheet, FileText, Share2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { download } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { ShareReportModal } from "@/features/settings/ReportDelivery";
import { AuthImg } from "@/features/fields/tabs/ReportMaps";
import "./farm-month.css";

type Row = { id: string; name: string; crop_label: string; ndvi_text: string; water_text: string; alerts_text: string; why: string; status: "good" | "watch" | "alert"; map_url?: string | null };
type Month = { title: string; subtitle: string; lead: string; status: string; kpis: { label: string; value: string; sub: string; tone: string | null }[]; rows: Row[]; weather: string; h: Record<string, string> };
const strip = (s: string) => s.replace(/[⁦-⁩]/g, "");

/** Farm month: every field ranked by how much it needs the owner, with one reason each — read here, PDF or Excel. */
export function FarmMonthModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [lang, setLang] = useState<"en" | "ar">(currentLang() === "ar" ? "ar" : "en");
  const months = useMemo(() => {
    const out: { id: string; label: string }[] = [];
    const d = new Date();
    for (let i = 0; i < 12; i++) {
      const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
      out.push({ id: `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`, label: x.toLocaleDateString(lang === "ar" ? "ar" : "en-GB", { month: "long", year: "numeric" }) });
    }
    return out;
  }, [lang]);
  const [month, setMonth] = useState(months[0].id);
  const m = useApi<Month>(`/reports/farm-month?format=json&month=${month}&lang=${lang}`, [month, lang], { cache: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const get = async (fmt: "pdf" | "xlsx") => {
    setBusy(fmt);
    try { await download(`/reports/farm-month?format=${fmt}&month=${month}&lang=${lang}`, `AgroSyntra-farm-month-${month}.${fmt}`); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const v = m.data;
  return (
    <Modal title="Farm month" wide onClose={onClose}
      footer={<><Button variant="ghost" icon={<Share2 size={15} />} onClick={() => setSharing(true)}>Share link</Button>
        <Button icon={<FileSpreadsheet size={15} />} loading={busy === "xlsx"} onClick={() => get("xlsx")}>Excel</Button>
        <Button variant="primary" icon={<FileText size={15} />} loading={busy === "pdf"} onClick={() => get("pdf")}>PDF</Button></>}>
      <div className="fmm">
        <div className="fmm-bar">
          <select className="select" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            {months.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          <div className="wbf-lang" role="radiogroup" aria-label="Language">
            {(["ar", "en"] as const).map((l) => <button key={l} type="button" role="radio" aria-checked={lang === l} className={lang === l ? "is-on" : ""} onClick={() => setLang(l)}>{l === "ar" ? "عربي" : "EN"}</button>)}
          </div>
        </div>
        {!v ? (m.error ? <p className="subtle">{errorMessage(m.error)}</p> : <div className="fmm-wait"><Spinner /></div>) : (
          <div className="fmm-body" dir={lang === "ar" ? "rtl" : "ltr"} data-no-i18n>
            <p className={`fmm-lead is-${v.status}`}>{strip(v.lead)}</p>
            <dl className="fmm-kpis">
              {v.kpis.map((k) => <div key={k.label} className={k.tone ? `is-${k.tone}` : ""}><dt>{k.label}</dt><dd>{strip(k.value)}</dd><span>{strip(k.sub)}</span></div>)}
            </dl>
            <ol className="fmm-rows">
              {v.rows.map((r) => (
                <li key={r.id} className={`is-${r.status}`}>
                  <i aria-hidden />
                  <span className="fmm-name">{r.map_url ? <span className="fmm-map"><AuthImg path={r.map_url} alt="" /></span> : null}<span><b>{r.name}</b><small>{r.crop_label}</small></span></span>
                  <span className="fmm-why">{strip(r.why)}</span>
                  <span className="fmm-num"><small>NDVI</small><bdi dir="ltr">{strip(r.ndvi_text)}</bdi></span>
                  <span className="fmm-num"><small>{v.h.col_water}</small>{strip(r.water_text)}</span>
                </li>
              ))}
            </ol>
            <p className="fmm-wx"><b>{v.h.weather}</b> {strip(v.weather)}</p>
          </div>
        )}
      </div>
      {sharing && <ShareReportModal title={`AgroSyntra — ${v ? strip(v.subtitle) : "Farm month"}`} onClose={() => setSharing(false)} body={{ kind: "month", format: "pdf", lang }} />}
    </Modal>
  );
}
