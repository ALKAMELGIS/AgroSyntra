import { ArrowRight, BellRing, Bell, FileUp, PenTool, Satellite, Cloud, CloudRain, CloudSun, ClipboardList, Droplets, Gauge, Layers, Leaf, Map as MapIcon, MapPin, Moon, Plus, RadioTower, Ruler, ScanLine, Search, Sun, Sunrise, Sunset, Wind } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FieldThumb } from "@/features/fields/FieldExplorer";
import { openAlerts } from "@/features/fields/AlertsBell";
import type { AlertT } from "@/features/fields/AlertsBell";
import type { FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha, ndviColor, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { FieldWeather } from "@/lib/weather";
import "./home.css";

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

function greeting(h: number) {
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function WeatherIcon({ cloud, rain, night, size = 54 }: { cloud: number; rain: number; night: boolean; size?: number }) {
  if (rain > 0.2) return <CloudRain size={size} className="hm-wx-ic hm-wx-ic--rain" />;
  if (cloud > 70) return <Cloud size={size} className="hm-wx-ic hm-wx-ic--cloud" />;
  if (night) return <Moon size={size} className="hm-wx-ic hm-wx-ic--moon" />;
  if (cloud > 25) return <CloudSun size={size} className="hm-wx-ic hm-wx-ic--sun" />;
  return <Sun size={size} className="hm-wx-ic hm-wx-ic--sun" />;
}

/**
 * Home — the farm at a glance on a phone (and a calm overview on larger screens): greeting, search, today's weather at
 * the farm with sunrise/sunset and a spraying hint, shortcuts, the fields with their latest vegetation, latest alerts.
 */
export default function HomePage() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const fields = useApi<FieldT[]>("/fields", []);
  const list = useMemo(() => (fields.data ?? []).filter((f) => f.status !== "archived"), [fields.data]);
  const first = useMemo(() => [...list].sort((a, b) => b.area_ha - a.area_ha)[0], [list]); // weather at the largest field
  const wx = useApi<FieldWeather>(first ? `/fields/${first.id}/weather` : null, [first?.id]);
  const alerts = useApi<{ items: AlertT[]; unread: number }>("/alerts?limit=4", []);
  const now = new Date();
  const name = (me?.user.full_name || "").split(" ")[0];
  const hits = q.trim() ? list.filter((f) => `${f.name} ${f.crops[0]?.crop ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const total = list.reduce((s, f) => s + f.area_ha, 0);
  // area-weighted average of each field's latest clear NDVI (fields without an image yet are left out)
  const withNdvi = list.filter((f) => f.latest_ndvi != null);
  const ndviArea = withNdvi.reduce((s, f) => s + f.area_ha, 0);
  const avgNdvi = ndviArea > 0 ? withNdvi.reduce((s, f) => s + (f.latest_ndvi as number) * f.area_ha, 0) / ndviArea : null;
  const lastImage = withNdvi.map((f) => f.latest_ndvi_date ?? "").sort().pop();
  const byNdvi = useMemo(() => [...list].sort((a, b) => (a.latest_ndvi ?? 9) - (b.latest_ndvi ?? 9)), [list]); // weakest first

  const c = wx.data?.current;
  const d = wx.data?.daily;
  const loc = wx.data?.location ?? (first ? { lat: first.centroid[1], lon: first.centroid[0] } : null);
  const sun = loc ? sunTimes(loc.lat, loc.lon) : null;
  const night = sun ? now < sun.rise || now > sun.set : false;
  const sprayNow = wx.data?.spray_windows?.find((w) => new Date(w.time) >= now);
  const sunPos = sun ? Math.min(1, Math.max(0, (now.getTime() - sun.rise.getTime()) / (sun.set.getTime() - sun.rise.getTime()))) : 0;

  return (
    <div className="hm">
      <header className="hm-hero">
        <div className="hm-hero-in">
          <div className="hm-hello">
            <div>
              <h1><span>Hello,</span> <b><span>{greeting(now.getHours())}</span>{name && <bdi className="hm-name" data-no-i18n>{name}</bdi>}</b></h1>
              <p className="num">{now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", year: "numeric" })}</p>
            </div>
            <div className="hm-head-acts">
              <Link to="/fields?draw=1" className="btn btn-secondary"><Plus size={16} aria-hidden />Add a field</Link>
              <Link to="/fields" className="btn btn-primary"><MapIcon size={16} aria-hidden />Open the field map</Link>
            </div>
            <button type="button" className="hm-bell" onClick={openAlerts} aria-label={`Notifications${alerts.data?.unread ? `, ${alerts.data.unread} unread` : ""}`}>
              <Bell size={20} />{!!alerts.data?.unread && <span className="num">{alerts.data.unread > 99 ? "99+" : alerts.data.unread}</span>}
            </button>
          </div>
          <label className="hm-search">
            <Search size={18} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fields or crops…" aria-label="Search fields or crops" />
          </label>
          {hits.length > 0 && (
            <ul className="hm-hits" role="listbox">
              {hits.map((f) => <li key={f.id}><button type="button" onClick={() => nav(`/fields/${f.id}`)}><FieldThumb field={f} size={28} /><b>{f.name}</b><span className="num">{ha(f.area_ha, 1)}</span></button></li>)}
            </ul>
          )}
        </div>
      </header>

      <div className="hm-body">
        {list.length > 0 && (
          <section className="hm-kpis" aria-label="Farm at a glance">
            <div className="hm-kpi"><span className="hm-kpi-ic hm-c1"><Layers size={18} /></span><span><small>Fields</small><b className="num">{list.length}</b></span></div>
            <div className="hm-kpi"><span className="hm-kpi-ic hm-c3"><Ruler size={18} /></span><span><small>Total area</small><b className="num">{ha(total, 0)}</b></span></div>
            <div className="hm-kpi"><span className="hm-kpi-ic hm-c1"><Leaf size={18} /></span>
              <span><small>Average NDVI</small><b className="num">{avgNdvi != null ? num(avgNdvi, 2) : "—"}</b>
                {lastImage && <em className="num">{`Latest image ${new Date(lastImage).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}</em>}</span></div>
            <button type="button" className="hm-kpi hm-kpi--btn" onClick={openAlerts}><span className="hm-kpi-ic hm-c5"><Bell size={18} /></span>
              <span><small>Unread alerts</small><b className="num">{alerts.data?.unread ?? "—"}</b></span></button>
          </section>
        )}
        <div className="hm-main">
        {fields.data && list.length === 0 && (
          <section className="hm-start" aria-labelledby="hm-start-t">
            <div className="hm-start-head">
              <span className="hm-start-badge">Getting started</span>
              <h2 id="hm-start-t">Set up your farm in three steps</h2>
              <p>Add the boundaries of your fields — AgroSyntra then follows every field from space and tells you where to look.</p>
            </div>
            <ol className="hm-steps">
              <li><span className="hm-step-ic hm-c1"><PenTool size={20} /></span><span><b>Add your fields</b><small>Draw them on the satellite map or import a KML, GeoJSON, Shapefile (.zip) or GeoPackage file.</small></span></li>
              <li><span className="hm-step-ic hm-c2"><Satellite size={20} /></span><span><b>Get the satellite indices</b><small>NDVI and the other indices arrive automatically from Sentinel-2 for every clear image.</small></span></li>
              <li><span className="hm-step-ic hm-c3"><BellRing size={20} /></span><span><b>Act on alerts</b><small>Weak zones, weather and spray windows, and work done by machines show up here.</small></span></li>
            </ol>
            <div className="hm-start-acts">
              <Link className="btn btn-primary" to="/fields?draw=1"><PenTool size={16} aria-hidden />Draw your first field</Link>
              <Link className="btn btn-secondary" to="/fields?import=1"><FileUp size={16} aria-hidden />Import boundaries</Link>
            </div>
          </section>
        )}
        {list.length > 0 && (
          <section className="hm-mine">
            <div className="hm-sec-head"><h2>My fields</h2><Link to="/manage">{`${list.length} · ${ha(total, 0)}`} <ArrowRight size={14} /></Link></div>
            <div className="hm-ftable" role="table" aria-label="Fields, weakest vegetation first">
              <div className="hm-frow hm-frow--head" role="row">
                <span role="columnheader">Field</span><span role="columnheader">Crop</span><span role="columnheader">Area</span><span role="columnheader">NDVI</span><span role="columnheader">Image</span>
              </div>
              {byNdvi.slice(0, 10).map((f) => (
                <Link key={f.id} to={`/fields/${f.id}`} className="hm-frow" role="row">
                  <span className="hm-fname" role="cell"><FieldThumb field={f} size={34} /><b className="truncate">{f.name}</b></span>
                  <span className="truncate subtle" role="cell">{f.crops[0]?.crop ?? "No crop"}</span>
                  <span className="num" role="cell">{ha(f.area_ha, 1)}</span>
                  <span className="hm-fndvi" role="cell">
                    {f.latest_ndvi != null ? (
                      <><i className="hm-fbar"><i style={{ width: `${Math.max(4, Math.min(100, (f.latest_ndvi / 0.9) * 100))}%`, background: ndviColor(f.latest_ndvi) }} /></i><b className="num">{num(f.latest_ndvi, 2)}</b></>
                    ) : <span className="subtle">—</span>}
                  </span>
                  <span className="subtle num" role="cell">{f.latest_ndvi_date ? new Date(f.latest_ndvi_date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "—"}</span>
                </Link>
              ))}
              {list.length > 10 && <Link to="/manage" className="hm-fmore">{`All ${list.length} fields`} <ArrowRight size={14} /></Link>}
            </div>
            <div className="hm-fields">
              {list.slice(0, 8).map((f) => (
                <Link key={f.id} to={`/fields/${f.id}`} className="hm-field">
                  <span className="hm-field-pic"><FieldThumb field={f} size={64} /></span>
                  <b className="truncate">{f.name}</b>
                  <span className="hm-field-meta num">{ha(f.area_ha, 1)}{f.crops[0]?.crop ? ` · ${f.crops[0].crop}` : ""}</span>
                  {f.latest_ndvi != null && <span className="hm-ndvi num">NDVI {num(f.latest_ndvi, 2)}</span>}
                </Link>
              ))}
            </div>
          </section>
        )}
        <section className="hm-short" aria-label="Shortcuts">
          <div className="hm-tiles">
            <Link to="/fields" className="hm-tile"><span className="hm-tile-ic hm-c1"><MapIcon size={22} /></span>Field map</Link>
            <Link to="/assistant/camera" className="hm-tile"><span className="hm-tile-ic hm-c2"><ScanLine size={22} /></span>Plant check</Link>
            <Link to="/operations" className="hm-tile"><span className="hm-tile-ic hm-c3"><ClipboardList size={22} /></span>Operations</Link>
            <Link to="/sensors" className="hm-tile"><span className="hm-tile-ic hm-c4"><RadioTower size={22} /></span>Sensors</Link>
          </div>
        </section>
        </div>
        <aside className="hm-side">
        <section className="hm-card hm-wx" aria-label="Today's weather">
          {first ? (
            <>
              <div className="hm-wx-top">
                <div>
                  <p className="hm-loc"><MapPin size={15} /> <span>{first.name}</span></p>
                  <div className="hm-temp num">{c ? `${Math.round(c.temperature_2m)}°` : "—"}<small>C</small></div>
                  {d && <p className="hm-hl num">H: {Math.round(d.temperature_2m_max[0])}° · L: {Math.round(d.temperature_2m_min[0])}°</p>}
                </div>
                {c && <WeatherIcon cloud={c.cloud_cover ?? 0} rain={c.precipitation} night={night} />}
              </div>
              <dl className="hm-wx-stats">
                <div><dt><Droplets size={14} /> Humidity</dt><dd className="num">{c ? `${Math.round(c.relative_humidity_2m)}%` : "—"}</dd></div>
                <div><dt><CloudRain size={14} /> Rain today</dt><dd className="num">{d ? `${num(d.precipitation_sum[0], 1)} mm` : "—"}</dd></div>
                <div><dt><Wind size={14} /> Wind</dt><dd className="num">{c ? `${num(c.wind_speed_10m, 0)} km/h` : "—"}</dd></div>
                <div><dt><Gauge size={14} /> ET₀</dt><dd className="num">{d?.et0_fao_evapotranspiration ? `${num(d.et0_fao_evapotranspiration[0], 1)} mm` : "—"}</dd></div>
              </dl>
              {sun && (
                <div className="hm-sun">
                  <span><Sunrise size={15} /><b className="num">{hhmm(sun.rise)}</b><small>Sunrise</small></span>
                  <svg viewBox="0 0 200 50" className="hm-arc" aria-hidden>
                    <path d="M6 46 Q100 -14 194 46" fill="none" />
                    {!night && <circle cx={6 + 188 * sunPos} cy={46 - 60 * sunPos * (1 - sunPos) * 2} r="6" />}
                  </svg>
                  <span className="hm-sun-r"><Sunset size={15} /><b className="num">{hhmm(sun.set)}</b><small>Sunset</small></span>
                </div>
              )}
              {sprayNow && <p className={`hm-tip ${sprayNow.suitable ? "is-ok" : ""}`}>{sprayNow.suitable ? "Good conditions for spraying in the next hours." : "Not a good time to spray — wind or rain expected."}</p>}
            </>
          ) : !fields.data ? (
            <div className="hm-loading" aria-busy="true"><span className="spinner" /></div>
          ) : (
            <div className="hm-empty"><span className="hm-step-ic hm-c2"><CloudSun size={20} /></span><p>Today's weather, sunrise and spray windows for your farm appear here once you add a field.</p></div>
          )}
        </section>
        <section className="hm-card hm-alerts">
          <div className="hm-sec-head"><h2>Latest alerts</h2><button type="button" onClick={openAlerts} aria-label="All notifications"><ArrowRight size={16} /></button></div>
          {(alerts.data?.items ?? []).length ? (
            <ul>
              {alerts.data!.items.slice(0, 4).map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => (a.field_id ? nav(`/fields/${a.field_id}`) : openAlerts())} className={`hm-alert is-${a.severity}`}>
                    <span className="hm-alert-dot" aria-hidden />
                    <span className="hm-alert-t"><b>{a.title}</b><small>{a.field_name ? `${a.field_name} · ` : ""}{new Date(a.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !alerts.data ? <div className="hm-loading" aria-busy="true"><span className="spinner" /></div>
            : <p className="subtle">{list.length ? "No alerts — your fields look fine." : "Alerts about your fields will appear here."}</p>}
          <Link to="/fields" className="btn btn-primary hm-cta">Open the field map</Link>
        </section>
        </aside>
      </div>
    </div>
  );
}
