import { askConfirm } from "@/design-system/confirm";
import {
  ArrowLeft, Battery, MoreHorizontal, Cable, ChevronRight, ClipboardCheck, FileBarChart, Fuel, Gauge, MapPin, Pause, Pencil, Play, Plus, Search, Timer, Tractor, Truck, Upload, User, X, Plane, Wheat, Wrench,
} from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { WorkspaceModes } from "@/features/fields/WorkspaceModes";
import { useSearchParams } from "react-router-dom";
import { Button, Modal, useToast } from "@/design-system/components";
import { Floating } from "@/design-system/Floating";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { WorkSessions, type WorkSessionT } from "./WorkSessions";
import "./fleet.css";
import { KINDS, STATUS_COLOR, STATUS_LABEL, ago, type FleetAssetT, type FleetLive, type FleetStatus, type TrackT } from "./types";
const FleetReport = lazy(() => import("./FleetReport").then((m) => ({ default: m.FleetReport })));
const ConnectionsModal = lazy(() => import("./ConnectionsModal").then((m) => ({ default: m.ConnectionsModal })));

const KIND_ICON: Record<string, ReactNode> = {
  tractor: <Tractor size={16} />, sprayer: <Tractor size={16} />, combine: <Wheat size={16} />, truck: <Truck size={16} />, pickup: <Truck size={16} />,
  drone: <Plane size={16} />, worker: <User size={16} />, implement: <Wrench size={16} />, other: <MapPin size={16} />,
};
const FILTERS: FleetStatus[] = ["working", "moving", "idle", "off", "offline"];
/** The three numbers at the top of the panel, each also a filter of the list. */
type Group = "work" | "idle" | "offline";
const GROUPS: Record<Group, FleetStatus[]> = { work: ["working", "moving"], idle: ["idle", "off"], offline: ["offline"] };
const GROUP_TILE: [Group, string, string][] = [["work", "At work", STATUS_COLOR.working], ["idle", "Idle", STATUS_COLOR.idle], ["offline", "Offline", STATUS_COLOR.offline]];
/** The ways to bring machines in, for the empty panel (each opens Connections). */
const SOURCES: [string, string][] = [["John Deere", "Operations Center"], ["Trimble", "Agriculture"], ["GPS tracker", "Traccar"], ["Phone or gateway", "send positions"]];
type Range = "today" | "yesterday" | "24h" | "7d";

function rangeOf(r: Range): [Date, Date] {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (r === "today") return [midnight, now];
  if (r === "yesterday") return [new Date(midnight.getTime() - 86_400_000), midnight];
  if (r === "7d") return [new Date(now.getTime() - 7 * 86_400_000), now];
  return [new Date(now.getTime() - 86_400_000), now];
}

export function statusLine(a: FleetAssetT): string {
  const l = a.last;
  if (a.status === "no_data") return "Waiting for the first position";
  if (a.status === "offline") return `Offline · ${ago(a.last_at)}`;
  const parts = [STATUS_LABEL[a.status]];
  if (l.field_name) parts.push(l.field_name);
  else if (a.field_name) parts.push(a.field_name);
  if (l.speed_kmh != null && (a.status === "working" || a.status === "moving")) parts.push(`${num(l.speed_kmh, 0)} km/h`);
  return parts.join(" · ");
}

/**
 * Fleet panel (replaces the field list while /fleet is open). Live list → machine detail with the track of a period,
 * work per field (time, distance, area covered with the implement width) and a replay on the shared map.
 */
export function FleetPanel({ live, selectedId, onSelect, onTrack, onPlayhead, onFocus }: {
  live: FleetLive | undefined; selectedId: string | null; onSelect: (id: string | null) => void;
  onTrack: (t: TrackT | null, upto?: number) => void; onPlayhead: (p: { lon: number; lat: number; heading: number | null } | null) => void;
  onFocus: (bbox: [number, number, number, number]) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [peek, setPeek] = useState(false); // phone bottom sheet: collapsed to its header
  const [report, setReport] = useState(false);
  const [sp, setSp] = useSearchParams();
  const workOpen = sp.get("work") === "1";
  const setWorkOpen = (v: boolean) => { const n = new URLSearchParams(sp); if (v) n.set("work", "1"); else n.delete("work"); setSp(n, { replace: true }); };
  const sessions = useApi<WorkSessionT[]>("/fleet/sessions");
  const sessRef = useRef(sessions.reloadSilent);
  sessRef.current = sessions.reloadSilent;
  const reloadSessions = () => sessRef.current();
  useEffect(() => { // the panel re-renders with every live update: keep one steady 60 s timer
    const t = setInterval(() => { if (document.visibilityState === "visible") void sessRef.current(); }, 60_000);
    return () => clearInterval(t);
  }, []);
  const toRecord = (sessions.data ?? []).filter((x) => x.status === "suggested").length;
  const working = (sessions.data ?? []).filter((x) => x.status === "open").length;
  const [filter, setFilter] = useState<Group | "">("");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [conns, setConns] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const assets = live?.assets ?? [];
  const sel = assets.find((a) => a.id === selectedId) ?? null;
  const list = useMemo(() => assets
    .filter((a) => (!filter || GROUPS[filter].includes(a.status as FleetStatus)) && (!q.trim() || `${a.name} ${a.make} ${a.model} ${a.last.field_name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => FILTERS.indexOf(a.status as FleetStatus) - FILTERS.indexOf(b.status as FleetStatus) || a.name.localeCompare(b.name)), [assets, filter, q]);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("fleet");
    if (p === "connected") { toast("Connected — machines will appear after the first sync"); setConns(true); }
    else if (p && p.startsWith("oauth")) { toast("Sign-in with the provider didn't complete — try Connect again", true); setConns(true); }
  }, [toast]);

  const grab = <button type="button" className="fl-grab" aria-label={peek ? "Expand panel" : "Collapse panel"} onClick={() => setPeek(!peek)}><span /></button>;
  if (sel) return <AssetDetail a={sel} grab={grab} peek={peek} onBack={() => onSelect(null)} onTrack={onTrack} onPlayhead={onPlayhead} onFocus={onFocus} />;
  return (
    <aside className="wx-explorer fl" aria-label="Fleet" data-sheet={peek ? "peek" : "open"}>
      {grab}
      <header className="wx-explorer-head">
        <WorkspaceModes />
        <div className="row between fl-head">
          <strong className="wx-explorer-title">Fleet</strong>
          <div className="row" style={{ gap: 6 }} ref={menuRef}>
            <button type="button" className="wx-icon-btn" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
            <Floating anchor={menuRef} open={menu} onClose={() => setMenu(false)} align="end" className="wx-pop" label="Fleet">
              <button type="button" role="menuitem" onClick={() => { setMenu(false); setReport(true); }}><FileBarChart size={15} /> Work report</button>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); setConns(true); }}><Cable size={15} /> Connections</button>
            </Floating>
            {can("fields:write") && <button type="button" className="fl-add" title="Add machine" aria-label="Add machine" onClick={() => setAddOpen(true)}><Plus size={18} /></button>}
          </div>
        </div>
        {assets.length > 0 && (
          <>
            <span className="fl-live"><i aria-hidden />{`Live · ${assets.length} machine${assets.length === 1 ? "" : "s"}`}{live ? ` · updated ${ago(live.server_time)}` : ""}</span>
            <div className="fl-tiles" role="tablist" aria-label="Status">
              {GROUP_TILE.map(([g, label, color]) => (
                <button key={g} type="button" role="tab" aria-selected={filter === g} onClick={() => setFilter(filter === g ? "" : g)}>
                  <span><i style={{ background: color }} />{label}</span>
                  <b className="num">{GROUPS[g].reduce((n, st) => n + (live?.counts[st] ?? 0), 0)}</b>
                </button>
              ))}
            </div>
            <div className="wx-search">
              <Search size={15} aria-hidden />
              <input placeholder="Search machines or fields" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search machines" />
              {q && <button type="button" className="wx-search-clear" aria-label="Clear search" onClick={() => setQ("")}><X size={14} /></button>}
            </div>
          </>
        )}
        {(toRecord > 0 || working > 0) && (
          <button type="button" className={`fl-work ${toRecord ? "has-todo" : ""}`} onClick={() => setWorkOpen(true)}>
            <ClipboardCheck size={16} />
            <span>{toRecord > 0 ? `${toRecord} finished work session${toRecord > 1 ? "s" : ""} to record` : `${working} machine${working > 1 ? "s" : ""} working in fields`}</span>
            <ChevronRight size={15} />
          </button>
        )}
      </header>
      <div className="fl-list">
        {!assets.length && (
          <div className="fl-empty">
            <span className="fl-empty-ic"><Tractor size={30} /></span>
            <b>Bring your machines onto the map</b>
            <p>Connect a source once; every machine then shows on the fields map with its status.</p>
            <div className="fl-sources">
              {SOURCES.map(([n, d]) => (
                <button key={n} type="button" onClick={() => setConns(true)}><b>{n}</b><span>{d}</span><ChevronRight size={15} className="wx-flip" aria-hidden /></button>
              ))}
            </div>
          </div>
        )}
        {list.map((a) => (
          <button key={a.id} type="button" className="fl-row" onClick={() => onSelect(a.id)}>
            <span className="fl-ic" style={{ color: a.color, background: `color-mix(in srgb, ${a.color} 14%, transparent)` }}>{KIND_ICON[a.kind] ?? KIND_ICON.other}
              <i style={{ background: STATUS_COLOR[a.status] }} /></span>
            <span className="fl-txt"><b className="truncate">{a.name}</b><small className="truncate">{statusLine(a)}</small></span>
            <span className="fl-meta num">
              {a.last.fuel_pct != null && <span title="Fuel"><Fuel size={12} /> {num(a.last.fuel_pct, 0)}%</span>}
              {a.last.fuel_pct == null && a.last.battery != null && <span title="Battery"><Battery size={12} /> {num(a.last.battery, 0)}%</span>}
              <small>{a.connection}</small>
            </span>
          </button>
        ))}
      </div>
      {conns && <Suspense fallback={null}><ConnectionsModal onClose={() => setConns(false)} /></Suspense>}
      {workOpen && <WorkSessions items={sessions.data ?? []} loading={sessions.loading} onClose={() => setWorkOpen(false)} onChanged={() => void reloadSessions()}
        onShow={(id) => { setWorkOpen(false); onSelect(id); }} />}
      {report && <Suspense fallback={null}><FleetReport onClose={() => setReport(false)} onSelect={(id) => onSelect(id)} /></Suspense>}
      {addOpen && <AssetModal onClose={() => setAddOpen(false)} onSaved={(a) => { setAddOpen(false); onSelect(a.id); }} />}
    </aside>
  );
}

function AssetDetail({ a, grab, peek, onBack, onTrack, onPlayhead, onFocus }: {
  a: FleetAssetT; grab: ReactNode; peek: boolean; onBack: () => void; onTrack: (t: TrackT | null, upto?: number) => void;
  onPlayhead: (p: { lon: number; lat: number; heading: number | null } | null) => void; onFocus: (bbox: [number, number, number, number]) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const [range, setRange] = useState<Range>("today");
  const [from, to] = useMemo(() => rangeOf(range), [range]); // eslint-disable-line react-hooks/exhaustive-deps
  const tr = useApi<TrackT>(`/fleet/assets/${a.id}/track?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`, [a.id, range]);
  const [edit, setEdit] = useState(false);
  const [play, setPlay] = useState<{ i: number; on: boolean; speed: number } | null>(null);
  const timer = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pts = tr.data?.points ?? [];

  // map: track + coverage; refresh when a live position arrives for "today"
  useEffect(() => { onTrack(tr.data ?? null); }, [tr.data, onTrack]);
  useEffect(() => () => { onTrack(null); onPlayhead(null); }, [onTrack, onPlayhead]);
  useEffect(() => {
    if (range !== "today" && range !== "24h") return;
    const t = setInterval(() => tr.reloadSilent(), 30_000);
    return () => clearInterval(t);
  }, [range, tr]);
  useEffect(() => {
    if (!pts.length) { if (a.last.lon != null) onFocus([a.last.lon - 0.004, a.last.lat! - 0.003, a.last.lon + 0.004, a.last.lat! + 0.003]); return; }
    const xs = pts.map((p) => p.lon), ys = pts.map((p) => p.lat);
    onFocus([Math.min(...xs) - 0.001, Math.min(...ys) - 0.001, Math.max(...xs) + 0.001, Math.max(...ys) + 0.001]);
  }, [tr.data?.from, tr.data?.points.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // replay: walk the points in time (×speed), drawing the track so far
  useEffect(() => {
    if (!play?.on || !pts.length) return;
    let last = performance.now();
    let simT = new Date(pts[play.i].t).getTime();
    let i = play.i;
    const step = (now: number) => {
      simT += (now - last) * play.speed;
      last = now;
      while (i < pts.length - 1 && new Date(pts[i + 1].t).getTime() <= simT) i++;
      onPlayhead({ lon: pts[i].lon, lat: pts[i].lat, heading: pts[i].h });
      onTrack(tr.data ?? null, i);
      if (i >= pts.length - 1) { setPlay((p) => p && { ...p, i, on: false }); return; }
      setPlay((p) => (p && p.i !== i ? { ...p, i } : p));
      timer.current = requestAnimationFrame(step);
    };
    timer.current = requestAnimationFrame(step);
    return () => { if (timer.current) cancelAnimationFrame(timer.current); };
  }, [play?.on, play?.speed]); // eslint-disable-line react-hooks/exhaustive-deps
  const scrub = (i: number) => {
    setPlay((p) => ({ i, on: false, speed: p?.speed ?? 60 }));
    onPlayhead({ lon: pts[i].lon, lat: pts[i].lat, heading: pts[i].h });
    onTrack(tr.data ?? null, i);
  };
  const stopReplay = () => { setPlay(null); onPlayhead(null); onTrack(tr.data ?? null); };

  const importFile = async (f: File) => {
    const form = new FormData();
    form.append("file", f);
    try { const r = await api<{ stored: number }>(`/fleet/assets/${a.id}/import`, { form }); toast(`${r.stored} positions imported`); setRange("7d"); tr.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const recordOp = async (fieldId: string, coveredHa: number | null) => {
    try {
      await api("/operations", { body: { field_id: fieldId, kind: a.kind === "sprayer" ? "spraying" : a.kind === "combine" ? "harvest" : "other", status: "done",
        completed_date: to.toISOString().slice(0, 10), area_ha: coveredHa ?? undefined, notes: `Recorded from ${a.name} (fleet tracking)` } });
      toast("Operation recorded");
    } catch (e) { toast(errorMessage(e), true); }
  };
  const s = tr.data?.stats;
  const l = a.last;
  return (
    <aside className="wx-explorer fl fl--detail" aria-label={a.name} data-sheet={peek ? "peek" : "open"}>
      {grab}
      <header className="wx-explorer-head">
        <button type="button" className="fl-back" onClick={onBack}><ArrowLeft size={15} /> Fleet</button>
        <div className="fl-title">
          <span className="fl-ic fl-ic--lg" style={{ color: a.color, background: `color-mix(in srgb, ${a.color} 14%, transparent)` }}>{KIND_ICON[a.kind] ?? KIND_ICON.other}</span>
          <div className="col" style={{ gap: 1, minWidth: 0 }}>
            <strong className="truncate">{a.name}</strong>
            <small className="subtle truncate">{[a.make, a.model].filter(Boolean).join(" ") || KINDS.find(([k]) => k === a.kind)?.[1]} · {a.connection}</small>
          </div>
          {can("fields:write") && <button type="button" className="wx-icon-btn" aria-label="Edit machine" title="Edit machine" onClick={() => setEdit(true)}><Pencil size={15} /></button>}
        </div>
        <div className="fl-live">
          <span className="fl-status" style={{ background: `color-mix(in srgb, ${STATUS_COLOR[a.status]} 16%, transparent)`, color: STATUS_COLOR[a.status] }}>
            <i style={{ background: STATUS_COLOR[a.status] }} />{STATUS_LABEL[a.status]}</span>
          <span className="num">{l.speed_kmh != null ? `${num(l.speed_kmh, 0)} km/h` : "—"}</span>
          {l.field_name && <span className="truncate"><MapPin size={12} /> {l.field_name}</span>}
          <span className="subtle">{ago(a.last_at)}</span>
        </div>
        {(l.fuel_pct != null || l.engine_hours != null || l.battery != null) && (
          <div className="fl-live fl-live--sub num">
            {l.fuel_pct != null && <span><Fuel size={12} /> {num(l.fuel_pct, 0)}%</span>}
            {l.engine_hours != null && <span><Timer size={12} /> {num(l.engine_hours, 0)} h</span>}
            {l.battery != null && <span><Battery size={12} /> {num(l.battery, 0)}%</span>}
          </div>
        )}
      </header>
      <div className="fl-body">
        <div className="nt-seg fl-range" role="tablist" aria-label="Period">
          {(["today", "yesterday", "24h", "7d"] as Range[]).map((r) => (
            <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => { stopReplay(); setRange(r); }}>
              {r === "today" ? "Today" : r === "yesterday" ? "Yesterday" : r === "24h" ? "24 h" : "7 days"}
            </button>
          ))}
        </div>
        {tr.loading && <span className="spinner" />}
        {s && (
          <>
            <div className="fl-kpis">
              <div><small>Distance</small><strong className="num">{num(s.distance_km, 1)} <span>km</span></strong></div>
              <div><small>Moving</small><strong className="num">{Math.floor(s.moving_min / 60)}h {s.moving_min % 60}m</strong></div>
              <div><small>Idle</small><strong className="num">{Math.floor(s.idle_min / 60)}h {s.idle_min % 60}m</strong></div>
              <div><small>Avg speed</small><strong className="num">{s.avg_moving_kmh != null ? num(s.avg_moving_kmh, 1) : "—"} <span>km/h</span></strong></div>
            </div>
            {pts.length > 1 && (
              <div className="fl-replay">
                <button type="button" className="fl-play" aria-label={play?.on ? "Pause" : "Replay"} onClick={() => setPlay((p) => ({ i: p && p.i < pts.length - 1 ? p.i : 0, on: !(p?.on), speed: p?.speed ?? 60 }))}>
                  {play?.on ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <input type="range" min={0} max={pts.length - 1} value={play?.i ?? pts.length - 1} onChange={(e) => scrub(Number(e.target.value))} aria-label="Replay position" />
                <select className="select fl-speed" value={play?.speed ?? 60} onChange={(e) => setPlay((p) => ({ i: p?.i ?? 0, on: p?.on ?? false, speed: Number(e.target.value) }))} aria-label="Replay speed">
                  {[10, 60, 300, 900].map((x) => <option key={x} value={x}>×{x}</option>)}
                </select>
                <span className="num fl-clock">{new Date(pts[play?.i ?? pts.length - 1].t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                {play && <button type="button" className="wx-icon-btn" aria-label="Stop replay" onClick={stopReplay}><X size={14} /></button>}
              </div>
            )}
            <div className="fl-legend"><span>Speed</span><i className="fl-ramp" /><span className="num">0 → 25 km/h</span><i className="fl-lift" /><span>Implement raised</span></div>
            <h4 className="fl-h">Work by field</h4>
            {!tr.data!.fields.length && <p className="subtle fl-note">No time inside your fields in this period.</p>}
            {tr.data!.fields.map((f) => (
              <div key={f.field_id} className="fl-field">
                <div className="col" style={{ gap: 1, minWidth: 0 }}>
                  <b className="truncate">{f.name}</b>
                  <small className="num">{Math.floor(f.minutes / 60)}h {f.minutes % 60}m · {num(f.distance_km, 1)} km{f.covered_ha != null ? ` · ${num(f.covered_ha, 1)} ha (${num(f.covered_pct, 0)}%)` : ""}</small>
                </div>
                {can("operations:write") && <button type="button" className="fl-op" onClick={() => recordOp(f.field_id, f.covered_ha)}>Record as operation</button>}
              </div>
            ))}
            {!a.implement_width_m && tr.data!.fields.length > 0 && <p className="subtle fl-note"><Gauge size={12} /> Set the implement width (Edit machine) to see the area covered.</p>}
          </>
        )}
        {can("fields:write") && (
          <button type="button" className="nt-offsave" onClick={() => fileRef.current?.click()}>
            <Upload size={15} /><span>Import a track (GPX or CSV) for this machine</span>
            <input ref={fileRef} type="file" accept=".gpx,.csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
          </button>
        )}
      </div>
      {edit && <AssetModal asset={a} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); tr.reload(); }} />}
    </aside>
  );
}

export function AssetModal({ asset, fieldId, onClose, onSaved }: { asset?: FleetAssetT; fieldId?: string; onClose: () => void; onSaved: (a: FleetAssetT) => void }) {
  const toast = useToast();
  const fields = useApi<FieldT[]>("/fields", []);
  const [v, setV] = useState({ name: asset?.name ?? "", kind: asset?.kind ?? "tractor", make: asset?.make ?? "", model: asset?.model ?? "",
    color: asset?.color ?? "#167046", implement_width_m: asset?.implement_width_m ?? "" as number | "", active: asset?.active ?? true,
    geofence: asset?.geofence ?? true, field_id: asset ? asset.field_id ?? "" : fieldId ?? "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...v, field_id: v.field_id || null, implement_width_m: v.implement_width_m === "" ? (asset ? 0 : null) : Number(v.implement_width_m) };
      const r = asset ? await api<FleetAssetT>(`/fleet/assets/${asset.id}`, { method: "PATCH", body }) : await api<FleetAssetT>("/fleet/assets", { body });
      onSaved(r);
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!asset || !(await askConfirm(`Delete ${asset.name} and its position history?`))) return;
    try { await api(`/fleet/assets/${asset.id}`, { method: "DELETE" }); onSaved(asset); window.history.back(); } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title={asset ? "Edit machine" : "Add machine"} onClose={onClose}
      footer={<>{asset && <Button variant="ghost" onClick={del}>Delete</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!v.name.trim()} onClick={save}>Save</Button></>}>
      <div className="ir-form">
        <label className="ir-f ir-f--wide"><span>Name</span><input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. JD 8R 410, Pickup 3" /></label>
        <label className="ir-f"><span>Type</span><select className="select" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value, geofence: ["tractor", "sprayer", "combine", "implement", "drone"].includes(e.target.value) })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="ir-f ir-f--wide"><span>Field</span>
          <select className="select" value={v.field_id} onChange={(e) => setV({ ...v, field_id: e.target.value })} aria-label="Field of this machine">
            <option value="">No field</option>
            {(fields.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <small>The field it works in; it shows on that field's page</small></label>
        <label className="ir-f"><span>Colour</span><input className="input" type="color" value={v.color} onChange={(e) => setV({ ...v, color: e.target.value })} /></label>
        <label className="ir-f"><span>Make</span><input className="input" value={v.make} onChange={(e) => setV({ ...v, make: e.target.value })} placeholder="John Deere, Case IH…" /></label>
        <label className="ir-f"><span>Model</span><input className="input" value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} /></label>
        <label className="ir-f"><span>Implement / working width</span>
          <span className="als-in"><input className="input num" type="number" min={0} step={0.5} value={v.implement_width_m} onChange={(e) => setV({ ...v, implement_width_m: e.target.value === "" ? "" : Number(e.target.value) })} /><em>m</em></span>
          <small>Used to compute the area covered</small></label>
        <label className="ir-f"><span>Alert when it leaves the farm</span>
          <select className="select" value={v.geofence ? "1" : "0"} onChange={(e) => setV({ ...v, geofence: e.target.value === "1" })}>
            <option value="1">On</option><option value="0">Off</option></select>
          <small>Usually on for field machinery, off for road vehicles</small></label>
        {asset && <label className="ir-f"><span>Tracking</span><select className="select" value={v.active ? "1" : "0"} onChange={(e) => setV({ ...v, active: e.target.value === "1" })}><option value="1">Active</option><option value="0">Paused (ignore new positions)</option></select></label>}
        {!asset && <p className="subtle ir-f--wide" style={{ margin: 0, fontSize: 12 }}>Machines from connected sources are added automatically. Add one by hand to import GPX/CSV tracks for it.</p>}
      </div>
    </Modal>
  );
}
