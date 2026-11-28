import { askConfirm } from "@/design-system/confirm";
import maplibregl from "@/gis/maplibre";
import { ArrowLeft, ExternalLink, Eye, EyeOff, KeyRound, MapPin, MoreVertical, RadioTower, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceModes } from "@/features/fields/WorkspaceModes";
import { useSearchParams } from "react-router-dom";
import { Alert, Button, Field, Input, Modal, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, num, relTime } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { Readings, type Station } from "./readings";
import "./sensors.css";

type Conn = { id: string; provider: string; account: string; key_hint: string; status: "ok" | "error"; last_error: string | null; last_sync_at: string | null };
type Overview = { connections: Conn[]; stations: Station[] };
type Series = { key: string; kind: string | null; name: string; unit: string; agg: string; channel: number | null; depth: string | null; values: (number | null)[] };
type StationData = { dates: string[]; series: Series[]; group: string; period: string };

const PERIODS = [["24h", "24 h"], ["7d", "7 days"], ["30d", "30 days"], ["90d", "90 days"]] as const;

export type SensorsOverview = Overview;

/**
 * Sensors tool of the fields workspace (replaces the field list while /sensors is open, like Fleet): the connection,
 * the stations and one station's readings. The stations themselves are drawn on the shared map by <SensorPins>.
 */
export function SensorsPanel({ ov, fields, onFocus }: { ov: { data?: Overview; error?: unknown; reload: () => unknown }; fields: FieldT[]; onFocus: (lon: number, lat: number) => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [connect, setConnect] = useState(false);
  const [params, setParams] = useSearchParams();
  const sel = params.get("station");
  const setSel = (id: string | null) => setParams(id ? { station: id } : {}, { replace: true });
  const [busy, setBusy] = useState(false);
  const [peek, setPeek] = useState(false); // phone bottom sheet: collapsed to its header
  const [menu, setMenu] = useState(false);
  const admin = can("org:manage");
  const conn = ov.data?.connections[0];
  const stations = ov.data?.stations ?? [];
  const station = stations.find((s) => s.id === sel) ?? null;

  const syncNow = async () => {
    if (!conn) return;
    setBusy(true);
    try { const r = await api<{ stations: number }>(`/sensors/connections/${conn.id}/sync`, { method: "POST" }); toast(`${r.stations} station${r.stations === 1 ? "" : "s"} updated`); void ov.reload(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    if (!conn || !(await askConfirm(`Disconnect FieldClimate (${conn.account})? Its stations disappear from AgroSyntra; nothing changes in FieldClimate.`, { confirmLabel: "Disconnect" }))) return;
    try { await api(`/sensors/connections/${conn.id}`, { method: "DELETE" }); setSel(null); toast("FieldClimate disconnected"); void ov.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };

  useEffect(() => { if (station?.lat != null && station.lon != null) onFocus(station.lon, station.lat); }, [station?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <aside className="wx-explorer fl sn-panel" aria-label="Sensors" data-sheet={peek ? "peek" : "open"}>
        <button type="button" className="fl-grab" aria-label={peek ? "Expand panel" : "Collapse panel"} onClick={() => setPeek(!peek)}><span /></button>
        <header className="wx-explorer-head">
          <WorkspaceModes />
          <div className="row between">
            <div className="col" style={{ gap: 0 }}>
              <strong className="wx-explorer-title">Sensors</strong>
              <span className="subtle num">{stations.length} stations · METOS</span>
            </div>
          </div>
        </header>
        {ov.error ? <div className="sn-pad"><Alert tone="error">{errorMessage(ov.error as Error)}</Alert></div>
          : !ov.data ? <div className="sn-pad"><div className="sn-skel" /><div className="sn-skel" /><div className="sn-skel" /></div>
          : !conn ? (
            <div className="sn-empty">
              <span className="sn-empty-ico"><RadioTower size={26} /></span>
              <h2>Connect FieldClimate</h2>
              <p>Link your FieldClimate account to see METOS stations here.</p>
              {admin ? <Button variant="primary" onClick={() => setConnect(true)}>Connect</Button>
                : <small className="subtle">Ask an owner or admin of your organization to connect it.</small>}
            </div>
          ) : station ? (
            <StationDetail station={station} fields={fields} write={can("fields:write")} onBack={() => setSel(null)} onChanged={() => void ov.reload()} />
          ) : (
            <>
              <div className="sn-conn">
                <span className={`sn-dot ${conn.status === "ok" ? "is-ok" : "is-err"}`} />
                <span className="sn-conn-text"><b className="truncate">FieldClimate · {conn.account}</b>
                  <small className="subtle">{conn.last_sync_at ? `Updated ${relTime(conn.last_sync_at)}` : "Not synced yet"}</small></span>
                <button type="button" className="sn-icon" aria-label="Sync stations now" title="Sync stations now" disabled={busy} onClick={() => void syncNow()}><RefreshCw size={16} className={busy ? "spin" : ""} /></button>
                {admin && <div className="sn-menu-wrap">
                  <button type="button" className="sn-icon" aria-label="Connection options" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreVertical size={16} /></button>
                  {menu && <div className="sn-menu" role="menu" onMouseLeave={() => setMenu(false)}>
                    <button type="button" role="menuitem" onClick={() => { setMenu(false); setConnect(true); }}><KeyRound size={14} /> Replace API keys</button>
                    <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(false); void disconnect(); }}><Trash2 size={14} /> Disconnect</button>
                  </div>}
                </div>}
              </div>
              {conn.status === "error" && conn.last_error && <div className="sn-pad"><Alert tone="error">{conn.last_error}</Alert></div>}
              {!stations.length ? (
                <div className="sn-empty sn-empty--small"><p>This FieldClimate account has no stations yet.</p></div>
              ) : (
                <ul className="sn-list">
                  {stations.map((s) => (
                    <li key={s.id}>
                      <button type="button" className="sn-item" onClick={() => setSel(s.id)}>
                        <span className="sn-item-top">
                          <span className={`sn-dot ${s.online ? "is-ok" : "is-off"}`} title={s.online ? "Reporting" : "Not reporting"} />
                          <b className="truncate">{s.name}</b>
                          <small className="subtle">{s.last_communication ? relTime(s.last_communication) : "—"}</small>
                        </span>
                        <span className="sn-item-sub subtle truncate">{[s.device, s.field_name ? `Field: ${s.field_name}` : "No field nearby"].filter(Boolean).join(" · ")}</span>
                        <Readings l={s.latest} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
      </aside>
      {connect && <ConnectDialog replacing={!!conn} onClose={() => setConnect(false)} onDone={() => { setConnect(false); void ov.reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ pins on the workspace map
/** The stations as pins on the shared workspace map (every mode): status dot + air temperature; a click opens the station. */
export function SensorPins({ map, stations, selected, onSelect }: { map: maplibregl.Map | null; stations: Station[]; selected: string | null; onSelect: (id: string) => void }) {
  const markers = useRef<maplibregl.Marker[]>([]);
  useEffect(() => {
    markers.current.forEach((x) => x.remove());
    markers.current = [];
    if (!map) return;
    markers.current = stations.filter((s) => s.lat != null && s.lon != null).map((s) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = `sn-pin ${s.online ? "is-ok" : "is-off"} ${s.id === selected ? "is-sel" : ""}`;
      node.setAttribute("aria-label", `${s.name}${s.latest.air_temp_c != null ? `, ${num(s.latest.air_temp_c, 1)}°` : ""}`);
      node.title = [s.name, s.field_name].filter(Boolean).join(" · ");
      node.innerHTML = `<span class="sn-pin-dot"></span>${s.latest.air_temp_c != null ? `<span class="sn-pin-val">${num(s.latest.air_temp_c, 0)}°</span>` : ""}`;
      node.addEventListener("click", (e) => { e.stopPropagation(); onSelect(s.id); });
      return new maplibregl.Marker({ element: node, anchor: "left" }).setLngLat([s.lon!, s.lat!]).addTo(map);
    });
    return () => { markers.current.forEach((x) => x.remove()); markers.current = []; };
  }, [map, stations, selected, onSelect]);
  return null;
}

// ------------------------------------------------------------------ connect
function ConnectDialog({ replacing, onClose, onDone }: { replacing: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [pub, setPub] = useState("");
  const [priv, setPriv] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ connection: { account: string }; sync: { stations?: number } }>("/sensors/fieldclimate", { body: { public_key: pub.trim(), private_key: priv.trim() } });
      toast(`FieldClimate connected · ${r.sync.stations ?? 0} station${r.sync.stations === 1 ? "" : "s"}`);
      onDone();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={replacing ? "Replace FieldClimate API keys" : "Connect FieldClimate"} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={pub.trim().length < 8 || priv.trim().length < 8} onClick={() => void go()}>{replacing ? "Save keys" : "Connect"}</Button>
    </>}>
      <p className="subtle">AgroSyntra reads your METOS stations and their measurements from FieldClimate with an API key pair. It never changes anything in FieldClimate.</p>
      <ol className="sn-steps">
        <li>Sign in to <a href="https://ng.fieldclimate.com" target="_blank" rel="noreferrer">FieldClimate <ExternalLink size={12} /></a>.</li>
        <li>Open the user menu → <b>API services</b> and create a key pair (HMAC).</li>
        <li>Paste the public and the private key here.</li>
      </ol>
      {err && <Alert tone="error">{err}</Alert>}
      <Field label="Public key"><Input value={pub} onChange={(e) => setPub(e.target.value)} autoComplete="off" spellCheck={false} placeholder="e.g. 7a3f…" /></Field>
      <Field label="Private key" hint="Stored encrypted; only used to sign requests to FieldClimate.">
        <div className="sn-secret">
          <Input type={show ? "text" : "password"} value={priv} onChange={(e) => setPriv(e.target.value)} autoComplete="new-password" spellCheck={false} />
          <button type="button" className="sn-icon" aria-label={show ? "Hide private key" : "Show private key"} onClick={() => setShow((s) => !s)}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
        </div>
      </Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ one station
function StationDetail({ station: s, fields, write, onBack, onChanged }: { station: Station; fields: FieldT[]; write: boolean; onBack: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [period, setPeriod] = useState<string>("7d");
  const d = useApi<StationData>(`/sensors/stations/${s.id}/data?period=${period}`, [s.id, period]);
  const setField = async (v: string) => {
    try { await api(`/sensors/stations/${s.id}`, { method: "PATCH", body: { field_id: v || null } }); onChanged(); toast(v ? "Station linked to the field" : "Field set automatically"); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const charts = useMemo(() => (d.data?.series ?? []).filter((x) => x.kind !== "battery" && x.values.some((v) => v != null)), [d.data]);
  return (
    <div className="sn-detail">
      <button type="button" className="sn-back" onClick={onBack}><ArrowLeft size={15} /> All stations</button>
      <div className="sn-detail-head">
        <span className={`sn-dot ${s.online ? "is-ok" : "is-off"}`} />
        <h2 className="truncate">{s.name}</h2>
      </div>
      <p className="subtle sn-detail-meta">{[s.device, `ID ${s.external_id}`, s.altitude_m != null ? `${num(s.altitude_m, 0)} m` : null].filter(Boolean).join(" · ")}<br />
        {s.last_communication ? `Last data ${dateTime(s.last_communication)}` : "No data received yet"}</p>
      <Readings l={s.latest} />
      <label className="sn-field"><MapPin size={14} /><span>Field</span>
        <select value={s.field_link === "manual" ? s.field_id ?? "" : ""} disabled={!write} onChange={(e) => void setField(e.target.value)} aria-label="Field of this station">
          <option value="">{s.field_link === "auto" && s.field_name ? `Automatic · ${s.field_name}` : "Automatic (nearest field)"}</option>
          {fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      <div className="sn-periods" role="tablist" aria-label="Period">
        {PERIODS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>{label}</button>)}
      </div>
      {d.error ? <Alert tone="error">{errorMessage(d.error)}</Alert> : !d.data ? <><div className="sn-skel sn-skel--chart" /><div className="sn-skel sn-skel--chart" /></>
        : !charts.length ? <p className="subtle">No measurements in this period.</p>
        : charts.map((x) => <MiniChart key={x.key} s={x} dates={d.data!.dates} daily={d.data!.group === "daily"} />)}
    </div>
  );
}

const KIND_COLOR: Record<string, string> = { air_temp: "#E8590C", rh: "#1C7ED6", rain: "#1971C2", wind: "#5F3DC4", solar: "#F59F00", leaf_wetness: "#2B8A3E", soil_moisture: "#0B7285", soil_temp: "#A61E4D", dew_point: "#3B5BDB", et0: "#2F9E44" };

function MiniChart({ s, dates, daily }: { s: Series; dates: string[]; daily: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 300, H = 92, P = { l: 30, r: 6, t: 8, b: 16 };
  const vals = s.values;
  const ok = vals.filter((v): v is number => v != null);
  const bars = s.kind === "rain" || s.agg === "sum";
  let lo = Math.min(...ok), hi = Math.max(...ok);
  if (bars) lo = 0;
  if (hi - lo < 1e-6) { hi += 1; if (!bars) lo -= 1; }
  const x = (i: number) => P.l + (vals.length < 2 ? 0 : (i / (vals.length - 1)) * (W - P.l - P.r));
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const color = KIND_COLOR[s.kind ?? ""] ?? "var(--accent)";
  let path = "";
  vals.forEach((v, i) => { if (v == null) return; path += `${path && vals[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
  const bw = Math.max(1, (W - P.l - P.r) / Math.max(1, vals.length) - 1);
  const total = bars ? ok.reduce((a, b) => a + b, 0) : null;
  const lastV = [...vals].reverse().find((v) => v != null);
  const label = (d: string) => (daily ? d.slice(5, 10) : d.slice(5, 16).replace(" ", " "));
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - P.l) / (W - P.l - P.r)) * (vals.length - 1));
    setHover(i >= 0 && i < vals.length ? i : null);
  };
  const hv = hover != null ? vals[hover] : null;
  return (
    <figure className="sn-chart">
      <figcaption>
        <b>{s.name}{s.depth ? ` · ${s.depth}` : ""}</b>
        <span className="num">{hover != null ? `${label(dates[hover] ?? "")}: ${hv != null ? `${num(hv, 1)} ${s.unit}` : "—"}`
          : bars ? `Total ${num(total ?? 0, 1)} ${s.unit}` : lastV != null ? `Now ${num(lastV, 1)} ${s.unit}` : ""}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="sn-svg" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
        aria-label={`${s.name}: from ${num(lo, 1)} to ${num(hi, 1)} ${s.unit}`}>
        {[hi, (hi + lo) / 2, lo].map((v, i) => (
          <g key={i}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="sn-grid" /><text x={P.l - 4} y={y(v) + 3} className="sn-tick" textAnchor="end">{num(v, Math.abs(hi - lo) < 10 ? 1 : 0)}</text></g>
        ))}
        {bars ? vals.map((v, i) => v ? <rect key={i} x={x(i) - bw / 2} y={y(v)} width={bw} height={Math.max(0.5, y(0) - y(v))} rx={Math.min(2, bw / 2)} fill={color} /> : null)
          : <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        <text x={P.l} y={H - 3} className="sn-tick">{label(dates[0] ?? "")}</text>
        <text x={W - P.r} y={H - 3} className="sn-tick" textAnchor="end">{label(dates[dates.length - 1] ?? "")}</text>
        {hover != null && <g pointerEvents="none">
          <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} className="sn-cross" />
          {hv != null && !bars && <circle cx={x(hover)} cy={y(hv)} r={4} fill={color} stroke="var(--surface)" strokeWidth={2} />}
        </g>}
      </svg>
    </figure>
  );
}
