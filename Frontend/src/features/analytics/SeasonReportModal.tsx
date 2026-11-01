import { FileSpreadsheet, FileText, FileType2, Download, Share2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Modal, useToast } from "@/design-system/components";
import { download, type Season } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { ShareReportModal } from "@/features/settings/ReportDelivery";

type Fmt = "pdf" | "docx" | "xlsx";
const FORMATS: { id: Fmt; icon: ReactNode; title: string; who: string }[] = [
  { id: "pdf", icon: <FileText size={20} />, title: "PDF", who: "For owners — print it or send it on WhatsApp. Summary on page one, a page per field." },
  { id: "docx", icon: <FileType2 size={20} />, title: "Word", who: "For your agronomist or consultant — edit it and add comments before sending." },
  { id: "xlsx", icon: <FileSpreadsheet size={20} />, title: "Excel", who: "For the office — every number, with filters, per field and per zone." },
];
const pkey = (crop: string) => `ags.cropPrice.${crop.toLowerCase() || "any"}`;
const readPrice = (crop: string) => { try { return Number(localStorage.getItem(pkey(crop))) || 0; } catch { return 0; } };

/** Season report for owners and farmers: PDF (recommended), Word or Excel, in English or Arabic. */
export function SeasonReportModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const seasons = useApi<Season[]>("/seasons");
  const vra = useApi<{ crops: string[] }>("/analytics/vra");
  const [season, setSeason] = useState("");
  const [fmt, setFmt] = useState<Fmt>("pdf");
  const [lang, setLang] = useState<"en" | "ar">(currentLang() === "ar" ? "ar" : "en");
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  useEffect(() => { if (vra.data) setPrices(Object.fromEntries(vra.data.crops.map((c) => [c, readPrice(c)]))); }, [vra.data]);

  const go = async () => {
    setBusy(true);
    try {
      Object.entries(prices).forEach(([c, v]) => { try { if (v > 0) localStorage.setItem(pkey(c), String(v)); } catch { /* storage blocked */ } });
      const p = Object.entries(prices).filter(([, v]) => v > 0).map(([k, v]) => `${encodeURIComponent(k)}:${v}`).join(",");
      const q = new URLSearchParams({ format: fmt, lang, ...(season ? { season_id: season } : {}), ...(p ? { prices: decodeURIComponent(p) } : {}) });
      const s = seasons.data?.find((x) => x.id === season)?.name ?? "all-seasons";
      await download(`/reports/season?${q.toString()}`, `AgroSyntra-season-report-${s.replace(/[^\w-]+/g, "-")}.${fmt}`);
      toast("Report downloaded");
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };

  return (
    <Modal title="Season report" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button icon={<Share2 size={15} />} onClick={() => setSharing(true)}>Share link</Button>
        <Button variant="primary" icon={<Download size={15} />} loading={busy} onClick={go}>Download</Button></>}>
      {sharing && <ShareReportModal title="Season report — AgroSyntra" onClose={() => setSharing(false)}
        body={{ kind: "season", format: fmt, lang, ...(season ? { season_id: season } : {}), prices: Object.fromEntries(Object.entries(prices).filter(([, v]) => v > 0)) }} />}
      <div className="sr">
        <p className="fc-intro">One clear report for the season: production, what the variable rate saved and earned, a traffic light per field and what to do next season.</p>
        <div className="sr-formats" role="radiogroup" aria-label="Format">
          {FORMATS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={fmt === f.id} className={`sr-fmt ${fmt === f.id ? "is-on" : ""}`} onClick={() => setFmt(f.id)}>
              <span className={`sr-ic sr-ic--${f.id}`}>{f.icon}</span>
              <span><b>{f.title}</b>{f.id === "pdf" && <em className="sr-rec">Recommended</em>}<small>{f.who}</small></span>
            </button>
          ))}
        </div>
        <div className="ir-form">
          <label className="ir-f"><span>Season</span>
            <select className="select" value={season} onChange={(e) => setSeason(e.target.value)}>
              <option value="">All seasons (latest harvest per field)</option>
              {(seasons.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="ir-f"><span>Language</span>
            <select className="select" value={lang} onChange={(e) => setLang(e.target.value as "en" | "ar")}>
              <option value="ar">العربية</option><option value="en">English</option>
            </select></label>
        </div>
        {(vra.data?.crops.length ?? 0) > 0 && (
          <div className="sr-prices">
            <span className="subtle">Crop prices per tonne (for the money figures)</span>
            {vra.data!.crops.map((c) => (
              <label key={c} className="vr-price"><span>{c}</span>
                <input className="input num" type="number" min={0} step={10} value={prices[c] || ""} placeholder="—" onChange={(e) => setPrices({ ...prices, [c]: Number(e.target.value) })} /></label>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
