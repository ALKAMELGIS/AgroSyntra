import { Download, FileDown } from "lucide-react";
import { useState } from "react";
import { Button, Spinner, useToast } from "@/design-system/components";
import { download, type FieldT, type Prescription, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

export function ReportsTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id]);
  const rxs = useApi<Prescription[]>(`/fields/${field.id}/prescriptions`, [field.id]);
  const get = async (key: string, path: string, name: string, credits?: string) => {
    setBusy(key);
    try { await download(path, name); if (credits) toast(credits); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const safe = field.name.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  return (
    <div className="col gap-4">
      <section className="ov-card">
        <h3>Field report (PDF)</h3>
        <p className="subtle">Latest indices, zones, soil results and recommendations for this field.</p>
        {can("reports:create")
          ? <Button variant="primary" icon={<FileDown size={15} />} loading={busy === "pdf"} onClick={() => get("pdf", `/fields/${field.id}/report.pdf`, `${safe}-report.pdf`, "Report generated (2 credits)")}>Download report</Button>
          : <p className="subtle">Your role cannot generate reports.</p>}
      </section>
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
