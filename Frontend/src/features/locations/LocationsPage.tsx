import { ArrowDown, ArrowUp, Download, MapPin, MapPinned, Minus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Button, Select, Stat, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { download, type Farm } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./locations.css";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

type Row = {
  field_id: string; location_id: string | null; name: string; farm: string; greenhouse: string | null; crop: string; area_ha: number; bbox: number[];
  ndvi: number | null; ndvi_date: string | null; ndvi_change_30d: number | null;
  outlook: { available?: boolean; slope_per_week?: number | null; ndvi_in_14_days?: number | null; reason?: string };
  alerts_14d: number; sensors: number; sensors_silent: number; late_work: number; next_work: { kind: string; date: string } | null;
  cost_this_year: Record<string, number> | null; advice_waiting: number; advice_outcomes: number; advice_worked: number; attention: string[];
};
type Data = { rows: Row[]; totals: { locations: number; area_ha: number; attention: number; ndvi_mean: number | null } };

const REASON: Record<string, [string, string]> = {
  alerts: ["Alerts", "تنبيهات"], silent_sensor: ["Silent sensor", "حساس صامت"], late_work: ["Late work", "عمل متأخر"],
  ndvi_falling: ["Vegetation falling", "الغطاء ينخفض"], outlook_down: ["Trend down", "اتجاه هابط"], advice_waiting: ["Advice waiting", "توصية بانتظارك"],
};
type SortKey = "location_id" | "name" | "ndvi" | "ndvi_change_30d" | "attention";
const fmt = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString(currentLang() === "ar" ? "ar" : "en", { minimumFractionDigits: d, maximumFractionDigits: d }));

/**
 * Every field and greenhouse side by side by Location ID: the satellite trend, what needs attention and why, and a way
 * to each place on the map. Places needing attention come first; the table sorts by any of its main columns.
 */
export default function LocationsPage() {
  const nav = useNavigate();
  const toast = useToast();
  const farms = useApi<Farm[]>("/farms", []);
  const [farm, setFarm] = useState("");
  const data = useApi<Data>(`/locations${farm ? `?farm_id=${farm}` : ""}`, [farm]);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "attention", dir: -1 });
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (data.data?.rows ?? []).filter((r) => (!only || r.attention.length) && (!s || [r.location_id ?? "", r.name, r.crop, r.farm].some((v) => v.toLowerCase().includes(s))));
    const val = (r: Row): number | string => (sort.key === "attention" ? r.attention.length : sort.key === "location_id" ? (r.location_id ?? "") : sort.key === "name" ? r.name : (r[sort.key] ?? -9));
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || (a.location_id ?? "").localeCompare(b.location_id ?? ""); });
  }, [data.data, q, only, sort]);
  const th = (key: SortKey, label: string, num = false) => (
    <th className={num ? "num" : undefined} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="lc-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === "name" || key === "location_id" ? 1 : -1 }))}>
        {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
      </button>
    </th>
  );
  const exportXlsx = () => download(`/locations/export?lang=${currentLang() === "ar" ? "ar" : "en"}${farm ? `&farm_id=${farm}` : ""}`, "locations.xlsx").catch((e) => toast(errorMessage(e), true));
  const t = data.data?.totals;
  return (
    <div className="page lc-page" data-no-i18n>
      <PageHeader title={L("Locations", "المواقع")} icon={<MapPinned size={22} />}
        sub={L("Every field and greenhouse by Location ID: its trend, what needs attention and why", "كل حقل وبيت محمي برمز موقعه: اتجاهه، وما يحتاج انتباهاً ولماذا")}
        actions={<Button icon={<Download size={16} />} disabled={!data.data?.rows.length} onClick={() => void exportXlsx()}>Excel</Button>} />
      {data.error ? <Alert tone="error">{errorMessage(data.error)}</Alert> : (
        <>
          <div className="grid grid-4">
            <Stat label={L("Locations", "المواقع")} value={t ? t.locations : "—"} />
            <Stat label={L("Area", "المساحة")} value={t ? `${fmt(t.area_ha, 0)} ${L("ha", "هـ")}` : "—"} />
            <Stat label={L("Need attention", "تحتاج انتباهاً")} value={t ? t.attention : "—"} />
            <Stat label={L("NDVI, area-weighted", "NDVI مرجّح بالمساحة")} value={t ? fmt(t.ndvi_mean) : "—"} />
          </div>
          <div className="lc-tools">
            <label className="lc-search"><Search size={15} aria-hidden /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Location ID, name, crop", "الرمز، الاسم، المحصول")} aria-label={L("Search locations", "ابحث في المواقع")} /></label>
            {(farms.data?.length ?? 0) > 1 && <Select aria-label={L("Farm", "المزرعة")} value={farm} onChange={(e) => setFarm(e.target.value)} options={[{ value: "", label: L("All farms", "كل المزارع") }, ...(farms.data ?? []).map((f) => ({ value: f.id, label: f.name }))]} />}
            <button type="button" className="lc-only" aria-pressed={only} onClick={() => setOnly((v) => !v)}>{L("Needs attention only", "ما يحتاج انتباهاً فقط")}</button>
          </div>
          <div className="lc-table-wrap">
            <table className="lc-table">
              <thead><tr>
                {th("location_id", L("Location ID", "رمز الموقع"))}{th("name", L("Name", "الاسم"))}
                <th>{L("Crop", "المحصول")}</th>
                {th("ndvi", "NDVI", true)}{th("ndvi_change_30d", L("30 days", "30 يوماً"), true)}
                <th className="num" title={L("Straight-line trend of the last 45 days' clear images, shown only when it is clear", "اتجاه خطي لصور آخر 45 يوماً الصافية، يظهر فقط حين يكون واضحاً")}>{L("In 14 days", "بعد 14 يوماً")}</th>
                {th("attention", L("Needs attention", "يحتاج انتباهاً"))}
                <th><span className="sr-only">{L("Map", "الخريطة")}</span></th>
              </tr></thead>
              <tbody>
                {!data.data && <tr><td colSpan={8}><div className="sn-skel" /></td></tr>}
                {data.data && rows.length === 0 && <tr><td colSpan={8} className="subtle">{data.data.rows.length ? L("Nothing matches.", "لا نتائج مطابقة.") : L("No fields yet.", "لا توجد حقول بعد.")}</td></tr>}
                {rows.map((r) => {
                  const ch = r.ndvi_change_30d, o = r.outlook;
                  return (
                    <tr key={r.field_id} className={r.attention.length ? "is-attn" : undefined}>
                      <td><b className="lc-loc" dir="ltr">{r.location_id ?? "—"}</b></td>
                      <td><span className="lc-name">{r.name}</span>{(r.greenhouse || r.farm) && <small className="subtle">{[r.greenhouse, r.farm].filter(Boolean).join(" · ")}</small>}</td>
                      <td>{r.crop || <span className="subtle">—</span>}</td>
                      <td className="num">{fmt(r.ndvi)}</td>
                      <td className={`num ${ch != null && ch <= -0.05 ? "lc-down" : ch != null && ch >= 0.05 ? "lc-up" : ""}`}>{ch == null ? "—" : `${ch > 0 ? "+" : ""}${fmt(ch)}`}</td>
                      <td className="num" title={o.available ? undefined : o.reason}>{o.available ? <span className="lc-out">{(o.slope_per_week ?? 0) > 0.005 ? <ArrowUp size={12} aria-hidden /> : (o.slope_per_week ?? 0) < -0.005 ? <ArrowDown size={12} aria-hidden /> : <Minus size={12} aria-hidden />}{fmt(o.ndvi_in_14_days)}</span> : <span className="subtle">—</span>}</td>
                      <td>{r.attention.length ? <span className="lc-tags">{r.attention.map((k) => <span key={k} className={`lc-tag k-${k}`}>{L(...(REASON[k] ?? [k, k]))}</span>)}</span> : <span className="subtle">{L("All clear", "لا شيء")}</span>}</td>
                      <td><button type="button" className="lc-map" onClick={() => nav(`/fields/${r.field_id}`)} aria-label={L(`Open ${r.name}`, `افتح ${r.name}`)} title={L("Open the field", "افتح الحقل")}><MapPin size={15} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
