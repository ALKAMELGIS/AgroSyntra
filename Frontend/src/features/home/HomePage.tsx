import { ValueRamp } from "@/features/fields/ValueRamp";
import { ArrowRight, Bell, FileUp, Map as MapIcon, PenTool, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FieldThumb } from "@/features/fields/FieldExplorer";
import { openAlerts } from "@/features/fields/AlertsBell";
import type { AlertT } from "@/features/fields/AlertsBell";
import type { FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import type { FieldWeather } from "@/lib/weather";
import { EtGlyph, HumidityGlyph, RainGlyph, SkyGlyph, SunArcGlyph, WindGlyph, skyOf } from "./WeatherGlyphs";
import "./home.css";

/**
 * Home — today's briefing for the farm: the day and the weather in one strip (with the spraying verdict), what to do
 * today in order (irrigation the water balance asks for, the weakest field, unread alerts), every field with its NDVI
 * and a status, and the latest alerts. Built for the morning look on a phone as much as for the office.
 */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** Sunrise / sunset (local clock time) for a place and day — NOAA solar equations, minute accuracy. */
function sunTimes(lat: number, lon: number, day = new Date()): { rise: Date; set: Date } | null {
  const rad = Math.PI / 180;
  const start = Date.UTC(day.getFullYear(), 0, 0);
  const n = Math.floor((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - start) / 864e5);
  const g = (2 * Math.PI / 365) * (n - 1);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const c = (Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl))) - Math.tan(lat * rad) * Math.tan(decl);
  if (c < -1 || c > 1) return null; // polar day / night
  const haDeg = Math.acos(c) / rad;
  const at = (minutesUtc: number) => new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) + minutesUtc * 6e4);
  return { rise: at(720 - 4 * (lon + haDeg) - eqt), set: at(720 - 4 * (lon - haDeg) - eqt) };
}
const hhmm = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });


type Water = { field_id: string; name?: string; status?: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; soil_water_pct?: number | null; net_mm?: number; gross_mm?: number; volume_m3?: number; pump_hours?: number | null; error?: string };
type Status = { key: "irrigate" | "soon" | "look" | "ok" | "none"; label: string };
type Todo = { key: string; tone: "act" | "plain"; title: string; why: string; action: string; to?: string; onClick?: () => void };

export default function HomePage() {
  const { org } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const fields = useApi<FieldT[]>("/fields", []);
  const list = useMemo(() => (fields.data ?? []).filter((f) => f.status !== "archived"), [fields.data]);
  const first = useMemo(() => [...list].sort((a, b) => b.area_ha - a.area_ha)[0], [list]); // weather at the largest field
  const wx = useApi<FieldWeather>(first ? `/fields/${first.id}/weather` : null, [first?.id]);
  const alerts = useApi<{ items: AlertT[]; unread: number }>("/alerts?limit=4", []);
  const water = useApi<Water[]>(list.length ? "/irrigation/overview" : null, [list.length]);
  const now = new Date();
  const hits = q.trim() ? list.filter((f) => `${f.name} ${f.crops[0]?.crop ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const total = list.reduce((s, f) => s + f.area_ha, 0);
  const withNdvi = list.filter((f) => f.latest_ndvi != null);
  const ndviArea = withNdvi.reduce((s, f) => s + f.area_ha, 0);
  const avgNdvi = ndviArea > 0 ? withNdvi.reduce((s, f) => s + (f.latest_ndvi as number) * f.area_ha, 0) / ndviArea : null;
  const lastImage = withNdvi.map((f) => f.latest_ndvi_date ?? "").sort().pop();
  const shortDate = (s: string) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short" });

  const waterBy = useMemo(() => new globalThis.Map((water.data ?? []).filter((w) => !w.error).map((w) => [w.field_id, w])), [water.data]);
  const weakest = useMemo(() => [...withNdvi].sort((a, b) => (a.latest_ndvi as number) - (b.latest_ndvi as number))[0], [withNdvi]);
  const statusOf = (f: FieldT): Status => {
    const w = waterBy.get(f.id);
    if (w?.status === "irrigate_now" || w?.status === "stress") return { key: "irrigate", label: L("Irrigate", "اسقِ") };
    if (w?.status === "irrigate_soon") return { key: "soon", label: L("Irrigate soon", "ري قريباً") };
    if (f.latest_ndvi != null && f.latest_ndvi < 0.4) return { key: "look", label: L("Look", "افحص") };
    if (f.latest_ndvi != null || w) return { key: "ok", label: L("On track", "جيد") };
    return { key: "none", label: "—" };
  };
  // most urgent first: irrigation, then irrigation soon, then the weak, then the rest by name
  const rank = { irrigate: 0, soon: 1, look: 2, ok: 3, none: 4 } as const;
  const rows = [...list].sort((a, b) => rank[statusOf(a).key] - rank[statusOf(b).key] || (a.latest_ndvi ?? 9) - (b.latest_ndvi ?? 9));

  // what to do today, in order — only what the data says
  const todo: Todo[] = [];
  for (const f of list) {
    const w = waterBy.get(f.id);
    if (w && (w.status === "irrigate_now" || w.status === "stress")) todo.push({ key: `w${f.id}`, tone: "act", title: L(`Irrigate ${f.name}`, `اسقِ ${f.name}`),
      why: w.soil_water_pct != null ? L(`The root zone is at ${num(w.soil_water_pct, 0)}% of its water`, `المنطقة الجذرية عند ${num(w.soil_water_pct, 0)}% من مائها`) : L("The water balance asks for water", "موازنة الماء تطلب الري"),
      action: L("Plan irrigation", "خطّط للري"), to: `/fields/${f.id}?tab=irrigation` });
  }
  for (const f of list) {
    const w = waterBy.get(f.id);
    if (w?.status === "irrigate_soon") todo.push({ key: `s${f.id}`, tone: "plain", title: L(`Irrigation soon on ${f.name}`, `ري قريب: ${f.name}`),
      why: w.soil_water_pct != null ? L(`Root zone at ${num(w.soil_water_pct, 0)}%`, `المنطقة الجذرية ${num(w.soil_water_pct, 0)}%`) : "", action: L("See the plan", "عرض الخطة"), to: `/fields/${f.id}?tab=irrigation` });
  }
  if (weakest && (weakest.latest_ndvi as number) < 0.4) todo.push({ key: `n${weakest.id}`, tone: "plain", title: L(`Visit ${weakest.name}`, `زُر ${weakest.name}`),
    why: L(`NDVI ${num(weakest.latest_ndvi, 2)}, the lowest on the farm`, `NDVI ${num(weakest.latest_ndvi, 2)}، الأدنى في المزرعة`), action: L("Plant check", "فحص النبات"), to: "/assistant/camera" });
  if (alerts.data?.unread) todo.push({ key: "alerts", tone: "plain", title: L(`Read ${alerts.data.unread} alerts`, `اقرأ ${alerts.data.unread} تنبيهاً`),
    why: alerts.data.items[0]?.title ?? "", action: L("Open alerts", "افتح التنبيهات"), onClick: openAlerts });
  const todoShown = todo.slice(0, 3);

  const c = wx.data?.current;
  const d = wx.data?.daily;
  const loc = wx.data?.location ?? (first ? { lat: first.centroid[1], lon: first.centroid[0] } : null);
  const sun = loc ? sunTimes(loc.lat, loc.lon) : null;
  const night = sun ? now < sun.rise || now > sun.set : false;
  const sprayNow = wx.data?.spray_windows?.find((w) => new Date(w.time) >= now);
  const today = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });

  return (
    <div className="hm">
      <header className="hm-head">
        <div className="hm-hello">
          <div>
            <p className="num">{org?.org_name ? <bdi data-no-i18n>{org.org_name}</bdi> : null}{list.length ? ` · ${list.length} ${L(list.length === 1 ? "field" : "fields", list.length === 1 ? "حقل" : "حقول")} · ${ha(total, 0)}` : ""}</p>
            <h1 className="num">{L(`Today, ${today}`, `اليوم، ${today}`)}</h1>
          </div>
          <div className="hm-head-acts">
            <Link to="/fields?draw=1" className="btn btn-secondary"><Plus size={16} aria-hidden />Add a field</Link>
            <Link to="/fields" className="btn btn-primary"><MapIcon size={16} aria-hidden />Open the field map</Link>
          </div>
          <button type="button" className="hm-bell" onClick={openAlerts} aria-label={`Notifications${alerts.data?.unread ? `, ${alerts.data.unread} unread` : ""}`}>
            <Bell size={20} />{!!alerts.data?.unread && <span className="num">{alerts.data.unread > 99 ? "99+" : alerts.data.unread}</span>}
          </button>
        </div>
        {list.length > 0 && (
          <div className="hm-search-wrap">
            <label className="hm-search">
              <Search size={17} aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fields" aria-label="Search fields or crops" />
            </label>
            {hits.length > 0 && (
              <ul className="hm-hits" role="listbox">
                {hits.map((f) => <li key={f.id}><button type="button" onClick={() => nav(`/fields?pick=${f.id}`)}><FieldThumb field={f} size={28} /><b>{f.name}</b><span className="num">{ha(f.area_ha, 1)}</span></button></li>)}
              </ul>
            )}
          </div>
        )}
      </header>

      <div className="hm-body">
        {first && (
          <section className={`hm-wxbar is-${c ? skyOf(c.cloud_cover ?? 0, c.precipitation, night) : "sun"}`} aria-label="Today's weather">
            <div className="hm-wx-now">
              <span className="hm-wx-sky"><SkyGlyph sky={c ? skyOf(c.cloud_cover ?? 0, c.precipitation, night) : "sun"} /></span>
              <b className="num">{c ? `${Math.round(c.temperature_2m)}°` : "—"}</b>
              <span className="num">{d ? L(`H ${Math.round(d.temperature_2m_max[0])}° · L ${Math.round(d.temperature_2m_min[0])}°`, `العظمى ${Math.round(d.temperature_2m_max[0])}° · الصغرى ${Math.round(d.temperature_2m_min[0])}°`) : ""}<small>{first.name}</small></span>
            </div>
            <dl className="hm-wx-stats">
              <div className="hm-wx-stat is-hum"><span className="hm-wx-g"><HumidityGlyph pct={c?.relative_humidity_2m ?? 0} /></span>
                <span><dt>Humidity</dt><dd className="num">{c ? `${Math.round(c.relative_humidity_2m)}%` : "—"}</dd></span></div>
              <div className="hm-wx-stat is-rain"><span className="hm-wx-g"><RainGlyph mm={d?.precipitation_sum[0] ?? 0} /></span>
                <span><dt>Rain today</dt><dd className="num">{d ? `${num(d.precipitation_sum[0], 1)} ${L("mm", "مم")}` : "—"}</dd></span></div>
              <div className="hm-wx-stat is-wind"><span className="hm-wx-g"><WindGlyph ms={c ? c.wind_speed_10m / 3.6 : 0} /></span>
                <span><dt>Wind</dt><dd className="num">{c ? `${num(c.wind_speed_10m / 3.6, 1)} ${L("m/s", "م/ث")}` : "—"}</dd></span></div>
              <div className="hm-wx-stat is-et"><span className="hm-wx-g"><EtGlyph mm={d?.et0_fao_evapotranspiration?.[0] ?? 0} /></span>
                <span><dt>ET₀</dt><dd className="num">{d?.et0_fao_evapotranspiration ? `${num(d.et0_fao_evapotranspiration[0], 1)} ${L("mm", "مم")}` : "—"}</dd></span></div>
              {sun && <div className="hm-wx-stat is-sunarc"><span className="hm-wx-g"><SunArcGlyph rise={sun.rise} set={sun.set} now={now} /></span>
                <span><dt>{L("Sun", "الشمس")}</dt><dd className="num">{hhmm(sun.rise)} – {hhmm(sun.set)}</dd></span></div>}
            </dl>
            {sprayNow && <span className={`hm-spray ${sprayNow.suitable ? "is-ok" : ""}`}><i aria-hidden />{sprayNow.suitable ? L("Spraying OK now", "الرش مناسب الآن") : L("No spraying now", "لا رش الآن")}</span>}
          </section>
        )}

        {fields.data && list.length === 0 && (
          <section className="hm-start" aria-labelledby="hm-start-t">
            <div className="hm-start-main">
              <span className="hm-start-badge">Getting started</span>
              <h2 id="hm-start-t">Add your first field.<span>The satellite does the rest.</span></h2>
              <p>Draw its boundary on the map or import a file. NDVI and every other reading arrive by themselves with each clear Sentinel-2 pass.</p>
              <div className="hm-start-acts">
                <Link className="btn btn-primary" to="/fields?draw=1"><PenTool size={16} aria-hidden />Draw on the map</Link>
                <Link className="btn btn-secondary" to="/fields?import=1"><FileUp size={16} aria-hidden />Import a file</Link>
              </div>
              <div className="hm-start-formats" data-no-i18n aria-label="KML, GeoJSON, Shapefile (.zip), GeoPackage">
                <span>KML</span><span>GeoJSON</span><span>Shapefile .zip</span><span>GeoPackage</span>
              </div>
              <ol className="hm-steps" aria-label="Three steps">
                <li className="is-now"><b className="num" aria-hidden>1</b><span>Field</span></li>
                <li><b className="num" aria-hidden>2</b><span>Satellite readings</span></li>
                <li><b className="num" aria-hidden>3</b><span>Alerts</span></li>
              </ol>
            </div>
            <figure className="hm-start-look">
              <img src={`${process.env.AGS_BASE_URL}home/ndvi-example.webp`} alt="" loading="lazy" />
              <figcaption>Example — NDVI of a pivot farm after the first image</figcaption>
            </figure>
          </section>
        )}

        {list.length > 0 && (
          <div className="hm-grid">
            <div className="hm-col">
              <section className="hm-card hm-todo" aria-labelledby="hm-todo-t">
                <h2 id="hm-todo-t">{L("What to do", "ماذا تفعل")}</h2>
                {todoShown.length ? (
                  <ol>
                    {todoShown.map((t, i) => (
                      <li key={t.key} className={`hm-task${t.tone === "act" ? " is-act" : ""}`}>
                        <b className="hm-task-n num" aria-hidden>{i + 1}</b>
                        <span className="hm-task-t"><b>{t.title}</b>{t.why && <small>{t.why}</small>}</span>
                        {t.to ? <Link to={t.to} className="hm-task-btn">{t.action}</Link> : <button type="button" className="hm-task-btn" onClick={t.onClick}>{t.action}</button>}
                      </li>
                    ))}
                  </ol>
                ) : !water.data && water.loading ? <div className="hm-loading" aria-busy="true"><span className="spinner" /></div>
                  : <p className="hm-calm">{L("Nothing needs you today. Your fields look fine.", "لا شيء يحتاجك اليوم. حقولك بحالة جيدة.")}</p>}
              </section>

              <section className="hm-card hm-alerts">
                <div className="hm-sec-head"><h2>Latest alerts</h2><button type="button" onClick={openAlerts} aria-label="All notifications"><ArrowRight size={16} /></button></div>
                {(alerts.data?.items ?? []).length ? (
                  <ul>
                    {alerts.data!.items.slice(0, 3).map((a) => (
                      <li key={a.id}>
                        <button type="button" onClick={() => (a.field_id ? nav(`/fields/${a.field_id}`) : openAlerts())} className={`hm-alert is-${a.severity}`}>
                          <span className="hm-alert-dot" aria-hidden />
                          <span className="hm-alert-t"><b>{a.title}</b><small>{a.field_name ? `${a.field_name} · ` : ""}{shortDate(a.created_at)}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : !alerts.data ? <div className="hm-loading" aria-busy="true"><span className="spinner" /></div>
                  : <p className="hm-calm">{list.length ? "No alerts — your fields look fine." : "Alerts about your fields will appear here."}</p>}
              </section>
            </div>

            <div className="hm-col hm-col--r">
            <section className="hm-card hm-mine" aria-labelledby="hm-mine-t">
              <div className="hm-sec-head">
                <h2 id="hm-mine-t">{L("Fields", "الحقول")}</h2>
                <span className="hm-sub num">{avgNdvi != null ? `${L("average NDVI", "متوسط NDVI")} ${num(avgNdvi, 2)}` : ""}{lastImage ? ` · ${L("image", "صورة")} ${shortDate(lastImage)}` : ""}</span>
              </div>
              <div className="hm-ftable" role="table" aria-label={L("Fields, most urgent first", "الحقول، الأكثر إلحاحاً أولاً")}>
                <div className="hm-frow hm-frow--head" role="row">
                  <span role="columnheader" className="hm-col-pic" /><span role="columnheader">{L("Field", "الحقل")}</span><span role="columnheader">NDVI</span><span role="columnheader">{L("Status", "الحالة")}</span>
                </div>
                {rows.slice(0, 12).map((f) => {
                  const s = statusOf(f);
                  return (
                    <Link key={f.id} to={`/fields?pick=${f.id}`} className="hm-frow" role="row">
                      <span role="cell" className="hm-col-pic"><FieldThumb field={f} size={40} /></span>
                      <span role="cell" className="hm-fname"><b className="truncate">{f.name}</b><small className="truncate num">{f.crops[0]?.crop ?? L("No crop", "بلا محصول")} · {ha(f.area_ha, 1)}{f.latest_ndvi != null && <span className="hm-ndvi-m"> · NDVI {num(f.latest_ndvi, 2)}</span>}</small></span>
                      <span role="cell" className="hm-fndvi">
                        {f.latest_ndvi != null ? <><ValueRamp ix="ndvi" v={f.latest_ndvi} /><b className="num">{num(f.latest_ndvi, 2)}</b></>
                          : <span className="subtle">—</span>}
                      </span>
                      <span role="cell"><span className={`hm-chip is-${s.key}`}>{s.label}</span></span>
                    </Link>
                  );
                })}
                {list.length > 12 && <Link to="/manage" className="hm-fmore">{`All ${list.length} fields`} <ArrowRight size={14} /></Link>}
              </div>
            </section>
            <div className="hm-pair">
              <WaterWeek rows={(water.data ?? []).filter((w) => !w.error)} loading={water.loading && !water.data} />
              <CropArea list={list} />
            </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The water the irrigated fields need over the next seven days (FAO-56 balance): volume, pump time and per field. */
function WaterWeek({ rows, loading }: { rows: Water[]; loading: boolean }) {
  const vol = rows.reduce((a, w) => a + (w.volume_m3 ?? 0), 0);
  const hours = rows.reduce((a, w) => a + (w.pump_hours ?? 0), 0);
  const max = Math.max(1, ...rows.map((w) => w.gross_mm ?? 0));
  return (
    <section className="hm-card hm-water" aria-labelledby="hm-water-t">
      <div className="hm-sec-head"><h2 id="hm-water-t">{L("Water this week", "ماء هذا الأسبوع")}</h2><span className="hm-sub">{L("next 7 days", "الأيام السبعة القادمة")}</span></div>
      {loading ? <div className="hm-loading" aria-busy="true"><span className="spinner" /></div> : rows.length ? (
        <>
          <div className="hm-water-tot">
            <span><b className="num">{num(vol, 0)}</b> {L("m³", "م³")}</span>
            {hours > 0 && <span><b className="num">{num(hours, 1)}</b> {L("pump hours", "ساعة ضخ")}</span>}
          </div>
          <ul className="hm-bars">
            {rows.map((w) => (
              <li key={w.field_id}>
                <span className="truncate">{w.name}</span>
                <i className="hm-fbar"><i style={{ width: `${Math.max(3, ((w.gross_mm ?? 0) / max) * 100)}%`, background: "#3F7FBF" }} /></i>
                <b className="num">{num(w.gross_mm ?? 0, 0)} {L("mm", "مم")}</b>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="hm-calm">{L("No irrigated fields yet.", "لا توجد حقول مروية بعد.")}</p>}
    </section>
  );
}

/** How the farm's area splits between crops (this season's crop of each field). */
function CropArea({ list }: { list: FieldT[] }) {
  const by = new globalThis.Map<string, number>();
  for (const f of list) { const k = f.crops[0]?.crop ?? L("No crop", "بلا محصول"); by.set(k, (by.get(k) ?? 0) + f.area_ha); }
  const rows = [...by.entries()].sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, [, v]) => a + v, 0) || 1;
  const pal = ["#1E6B47", "#5FA552", "#A6C98C", "#C9B458", "#8A958D", "#D3BA97"];
  return (
    <section className="hm-card hm-crops" aria-labelledby="hm-crops-t">
      <div className="hm-sec-head"><h2 id="hm-crops-t">{L("Area by crop", "المساحة حسب المحصول")}</h2><span className="hm-sub num">{ha(total, 0)}</span></div>
      <span className="hm-stack" aria-hidden>{rows.map(([k, v], i) => <i key={k} style={{ flex: v, background: pal[i % pal.length] }} />)}</span>
      <ul className="hm-legend">
        {rows.map(([k, v], i) => (
          <li key={k}><i style={{ background: pal[i % pal.length] }} /><span className="truncate">{k}</span><b className="num">{ha(v, 1)}</b><small className="num">{Math.round((v / total) * 100)}%</small></li>
        ))}
      </ul>
    </section>
  );
}
