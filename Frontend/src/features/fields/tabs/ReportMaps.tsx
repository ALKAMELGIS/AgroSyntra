import { useEffect, useState } from "react";
import { imageUrl, releaseImageUrl } from "@/lib/api";
import { date as formatDate } from "@/lib/format";
import "./report-maps.css";

export type ReportMap = { index: string; date: string; mean: number | null; url: string };
export type ZoneRow = {
  zone: number; area_ha: number; mean_value?: number | null; homogeneity_pct?: number | null; stable_pct?: number | null;
  ndvi_now?: number | null; ndvi_before?: number | null; d_ndvi?: number | null; ndmi_now?: number | null;
};
export type ReportZones = { name: string; n: number; colors: string[]; rows: ZoneRow[]; live: boolean; date: string | null; before: string | null; png: string | null };

const T = {
  maps: { en: "Maps of the field", ar: "خرائط الحقل" },
  zones: { en: "Zones compared", ar: "مقارنة المناطق" },
  zone: { en: "Zone", ar: "المنطقة" },
  area: { en: "Area", ar: "المساحة" },
  now: { en: "now", ar: "الآن" },
  change: { en: "Change", ar: "التغير" },
  level: { en: "Level", ar: "المستوى" },
  uniform: { en: "Uniform", ar: "التجانس" },
  stable: { en: "Stable", ar: "الثبات" },
  low: { en: "lowest", ar: "الأضعف" },
  high: { en: "highest", ar: "الأقوى" },
  since: { en: "since", ar: "منذ" },
  field: { en: "field", ar: "الحقل" },
  ha: { en: "ha", ar: "هكتار" },
} as const;
type Lang = "en" | "ar";
const t = (k: keyof typeof T, l: Lang) => T[k][l];
const f2 = (v: number | null | undefined, sign = false) => (v == null ? "—" : `${sign && v > 0 ? "+" : ""}${v.toFixed(2)}`);

export function AuthImg({ path, alt }: { path: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => undefined);
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src ? <img src={src} alt={alt} draggable={false} decoding="async" /> : <span className="rpm-ph" aria-hidden />;
}

/** The index pictures the report is built on: the image before, the latest one, and leaf moisture. */
export function ReportMapStrip({ maps, lang }: { maps: ReportMap[]; lang: Lang }) {
  if (!maps.length) return null;
  return (
    <div className="rpm">
      <h4 className="rpm-h">{t("maps", lang)}</h4>
      <div className="rpm-maps">
        {maps.map((m) => (
          <figure key={m.url}>
            <AuthImg path={m.url} alt={`${m.index.toUpperCase()} ${m.date}`} />
            <figcaption><b>{m.index.toUpperCase()}</b><span>{formatDate(m.date)}</span><span className="num">{t("field", lang)} {f2(m.mean)}</span></figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

/** The zone map and a table comparing the zones (live NDVI / NDMI per zone, or the zone map's own figures). */
export function ReportZoneTable({ zones, lang, focus = "ndvi" }: { zones: ReportZones | null | undefined; lang: Lang; focus?: "ndvi" | "ndmi" }) {
  if (!zones || !zones.rows.length) return null;
  const total = zones.rows.reduce((s, r) => s + (r.area_ha || 0), 0) || 1;
  const n = zones.rows.length;
  const cols = zones.live
    ? (focus === "ndmi" ? [["NDMI " + t("now", lang), "ndmi_now"], ["NDVI " + t("now", lang), "ndvi_now"], [t("change", lang), "d_ndvi"]] : [["NDVI " + t("now", lang), "ndvi_now"], [t("change", lang), "d_ndvi"], ["NDMI " + t("now", lang), "ndmi_now"]])
    : [[t("level", lang), "mean_value"], [t("uniform", lang), "homogeneity_pct"], [t("stable", lang), "stable_pct"]];
  const cell = (r: ZoneRow, k: string) => {
    const v = r[k as keyof ZoneRow] as number | null | undefined;
    if (k.endsWith("_pct")) return v == null ? "—" : `${Math.round(v)} %`;
    if (k === "d_ndvi") return <span className={v == null ? "" : v <= -0.03 ? "is-down" : v >= 0.03 ? "is-up" : ""}>{f2(v, true)}</span>;
    return f2(v);
  };
  return (
    <div className="rpm">
      <h4 className="rpm-h">{t("zones", lang)}{zones.live && zones.before && <small>{`NDVI ${t("since", lang)} ${formatDate(zones.before)}`}</small>}</h4>
      <div className="rpm-zones">
        {zones.png && <img className="rpm-zmap" src={zones.png} alt={zones.name} draggable={false} />}
        <div className="rpm-tw">
          <table className="rpm-t">
            <thead><tr><th>{t("zone", lang)}</th><th className="num">{t("area", lang)}</th>{cols.map(([h]) => <th key={h} className="num">{h}</th>)}</tr></thead>
            <tbody>
              {zones.rows.map((r) => (
                <tr key={r.zone}>
                  <td><i style={{ background: zones.colors[r.zone - 1] }} />{r.zone}{n > 1 && r.zone === 1 ? ` · ${t("low", lang)}` : n > 1 && r.zone === n ? ` · ${t("high", lang)}` : ""}</td>
                  <td className="num">{r.area_ha.toFixed(1)} {t("ha", lang)} <em>{Math.round((r.area_ha / total) * 100)} %</em></td>
                  {cols.map(([h, k]) => <td key={h} className="num">{cell(r, k)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
