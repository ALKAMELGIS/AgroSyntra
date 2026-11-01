import { Check, Clock, ExternalLink, Map as MapIcon, Tractor, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Spinner, useToast } from "@/design-system/components";
import { trackSegments, type TrackT } from "@/features/fleet/types";
import { OP_KINDS, type WorkSessionT } from "@/features/fleet/WorkSessions";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

type S = WorkSessionT & { coverage: GeoJSON.Geometry | null };
type Filter = "all" | "todo" | "recorded";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dur = (m: number) => { const r = Math.round(m); return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h ${r % 60} min`; };
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/** Field page: which machine worked this field and when (from fleet tracking), with the worked strips on the map. */
export function MachineryPage({ field, compact, initialSel, onShowMap }: {
  field: FieldT; compact?: boolean; initialSel?: string; onShowMap?: (sessionId?: string) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const { setLayers } = useWorkspace();
  const list = useApi<S[]>(`/fleet/sessions?field_id=${field.id}&status=all&limit=200`, [field.id]);
  const [filter, setFilter] = useState<Filter>("all");
  const [sel, setSel] = useState<string | null>(initialSel ?? null);
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const all = useMemo(() => (list.data ?? []).filter((s) => s.status !== "dismissed" || filter === "all"), [list.data, filter]);
  const shown = useMemo(() => all.filter((s) => filter === "all" || (filter === "todo" ? s.status === "suggested" || s.status === "open" : s.status === "recorded")), [all, filter]);
  const selS = shown.find((s) => s.id === sel) ?? null;
  const track = useApi<TrackT>(selS ? `/fleet/assets/${selS.asset_id}/track?from=${encodeURIComponent(selS.started_at)}&to=${encodeURIComponent(selS.ended_at)}` : null, [selS?.id]);

  // map: worked strips of the listed sessions in each machine's colour; the selected one with its driven track
  useEffect(() => {
    const feats = (selS ? [selS] : shown).filter((s) => s.coverage)
      .map((s) => ({ type: "Feature" as const, properties: { id: s.id, color: s.asset_color }, geometry: s.coverage! }));
    setLayers({ machinery: { coverage: { type: "FeatureCollection", features: feats }, track: selS && track.data ? trackSegments(track.data) : null } });
  }, [shown, selS, track.data, setLayers]);
  useEffect(() => () => setLayers({ machinery: null }), [setLayers]);
  const pick = (id: string) => { if (onShowMap) onShowMap(id); else setSel(sel === id ? null : id); }; // wide page → open beside the map

  const act = async (s: S, what: "record" | "dismiss") => {
    setBusy(`${s.id}:${what}`);
    try {
      if (what === "record") { await api(`/fleet/sessions/${s.id}/record`, { body: { kind: kinds[s.id] ?? s.operation_kind } }); toast("Operation recorded"); }
      else await api(`/fleet/sessions/${s.id}/dismiss`, { method: "POST" });
      void list.reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };

  const recorded = all.filter((s) => s.status === "recorded");
  const totalH = all.filter((s) => s.status !== "dismissed").reduce((a, s) => a + s.work_min / 60, 0);
  const machines = new Set(all.filter((s) => s.status !== "dismissed").map((s) => s.asset_id)).size;
  const todo = all.filter((s) => s.status === "suggested").length;
  const groups: [string, S[]][] = [];
  for (const s of shown) {
    const k = dayKey(s.started_at);
    const g = groups.find(([gk]) => gk === k);
    if (g) g[1].push(s); else groups.push([k, [s]]);
  }

  return (
    <div className={`mp ${compact ? "mp--compact" : ""}`}>
      <div className="mp-kpis num">
        <div><small>Machine hours</small><b>{totalH.toFixed(1)} <em>h</em></b></div>
        <div><small>Machines</small><b>{machines}</b></div>
        <div><small>Work sessions</small><b>{all.filter((s) => s.status !== "dismissed").length}</b></div>
        <div><small>Recorded as operations</small><b>{recorded.length}</b></div>
      </div>
      <div className="mp-bar">
      <div className="nt-seg" role="tablist" aria-label="Show">
        {([["all", "All"], ["todo", todo ? `To record (${todo})` : "To record"], ["recorded", "Recorded"]] as [Filter, string][]).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => { setFilter(k); setSel(null); }}>{l}</button>
        ))}
      </div>
      {onShowMap && shown.some((x) => x.coverage) && <Button size="sm" icon={<MapIcon size={14} />} onClick={() => onShowMap()}>Show on map</Button>}
      </div>
      {list.loading && !list.data && <Spinner />}
      {list.data && !shown.length && (
        <div className="mp-empty">
          <Tractor size={26} />
          <b>No machine work recorded here yet</b>
          <p>Connect your machines or GPS trackers in Fleet — every time one works this field it appears here with its time, area covered and track.</p>
          <Button size="sm" onClick={() => nav("/fleet")}>Open Fleet</Button>
        </div>
      )}
      {groups.map(([k, ss]) => (
        <section key={k} className="mp-day">
          <p className="fl-h">{new Date(ss[0].started_at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
          {ss.map((s) => (
            <div key={s.id} className={`mp-item ${sel === s.id ? "is-sel" : ""} mp-item--${s.status}`} onClick={() => pick(s.id)}
              role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") pick(s.id); }}>
              <span className="mp-rail" style={{ background: s.asset_color }} />
              <div className="mp-body">
                <div className="mp-row">
                  <b data-no-i18n>{s.asset_name}</b>
                  <span className="mp-time num">{hhmm(s.started_at)}–{hhmm(s.ended_at)}</span>
                  <span className="grow" />
                  {s.status === "open" && <span className="ws-live"><Clock size={12} /> Working now</span>}
                  {s.status === "recorded" && <span className="ir-chip ir-chip--ok">{cap(s.operation_kind)}</span>}
                  {s.status === "suggested" && <span className="ir-chip ir-chip--soon">To record</span>}
                  {s.status === "dismissed" && <span className="ir-chip ir-chip--off">Dismissed</span>}
                </div>
                <p className="ws-meta num"><span>{dur(s.work_min)}</span><span>{num(s.distance_km, 1)} km</span>
                  {s.covered_ha != null && <span>{num(s.covered_ha, 1)} ha ({num(s.covered_pct ?? 0, 0)}%)</span>}</p>
                {sel === s.id && (
                  <div className="ws-actions" onClick={(e) => e.stopPropagation()}>
                    {s.status === "suggested" && can("operations:write") && (
                      <>
                        <select className="select" aria-label="Operation type" value={kinds[s.id] ?? s.operation_kind} onChange={(e) => setKinds({ ...kinds, [s.id]: e.target.value })}>
                          {OP_KINDS.map((o) => <option key={o} value={o}>{cap(o)}</option>)}
                        </select>
                        <Button size="sm" variant="ghost" icon={<X size={14} />} loading={busy === `${s.id}:dismiss`} onClick={() => act(s, "dismiss")}>Dismiss</Button>
                        <Button size="sm" variant="primary" icon={<Check size={14} />} loading={busy === `${s.id}:record`} onClick={() => act(s, "record")}>Record</Button>
                      </>
                    )}
                    <span className="grow" />
                    {track.loading && <Spinner />}
                    <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => nav(`/fleet/${s.asset_id}`)}>Machine</Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
