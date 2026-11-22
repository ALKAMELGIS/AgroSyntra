import { FileSpreadsheet, FileText, Flag } from "lucide-react";
import { useState } from "react";
import { Button, useToast } from "@/design-system/components";
import { download, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./season-close.css";

type Tile = { label: string; value: string; sub: string; tone: "good" | "watch" | null };
type Close = {
  title: string; subtitle: string; status: "good" | "watch" | "nodata"; headline: string; why: string; tiles: Tile[];
  changes: { title: string; why: string }[]; compare: { label: string; t_ha: number; kind: "this" | "target" | "history" | "peer" }[];
  h: Record<string, string>; closed: boolean;
};

/** Season close: how this field did against its target, its earlier seasons and the farm's other fields, and three
    changes for next season taken from the season's own numbers. */
export function SeasonCloseCard({ field }: { field: FieldT }) {
  const ar = currentLang() === "ar";
  const lang = ar ? "ar" : "en";
  const { can } = useAuth();
  const toast = useToast();
  const c = useApi<Close>(`/fields/${field.id}/records/season?lang=${lang}`, [field.id, lang]);
  const [busy, setBusy] = useState<string | null>(null);
  const v = c.data;
  if (!v) return null;
  const get = async (fmt: "pdf" | "xlsx") => {
    setBusy(fmt);
    try { await download(`/fields/${field.id}/records/season?format=${fmt}&lang=${lang}`, `${field.name}-season-close.${fmt}`); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const top = Math.max(1, ...v.compare.map((x) => x.t_ha));
  return (
    <section className="ov-card scl" data-no-i18n>
      <header className="scl-head">
        <span className="scl-mark" aria-hidden><Flag size={16} /></span>
        <div><h3>{v.title}</h3><p>{v.subtitle}</p></div>
      </header>
      <div className={`scl-verdict is-${v.status}`}><b>{v.headline}</b><p>{v.why}</p></div>
      {v.status !== "nodata" && (
        <dl className="scl-tiles">
          {v.tiles.map((k) => <div key={k.label} className={k.tone ? `is-${k.tone}` : ""}><dt>{k.label}</dt><dd className="num">{k.value}</dd><span>{k.sub}</span></div>)}
        </dl>
      )}
      {v.changes.length > 0 && (
        <div className="scl-block">
          <h4>{v.h.h_changes}</h4>
          <ol className="scl-changes">{v.changes.map((x, i) => <li key={i}><span>{i + 1}</span><div><b>{x.title}</b><p>{x.why}</p></div></li>)}</ol>
        </div>
      )}
      {v.compare.length >= 2 && (
        <div className="scl-block">
          <h4>{v.h.h_compare}</h4>
          <ul className="scl-bars">
            {v.compare.map((x, i) => (
              <li key={i} className={`is-${x.kind}`}><span className="scl-lab">{x.label}</span><span className="scl-track"><i style={{ width: `${(x.t_ha / top) * 100}%` }} /></span><b className="num">{x.t_ha.toFixed(1)}</b></li>
            ))}
          </ul>
        </div>
      )}
      {can("reports:create") && (
        <footer className="scl-act">
          <Button icon={<FileText size={15} />} loading={busy === "pdf"} onClick={() => get("pdf")}>PDF</Button>
          <Button variant="ghost" icon={<FileSpreadsheet size={15} />} loading={busy === "xlsx"} onClick={() => get("xlsx")}>Excel</Button>
        </footer>
      )}
    </section>
  );
}
