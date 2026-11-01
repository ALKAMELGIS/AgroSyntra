import { Check, ClipboardCheck, Clock, X } from "lucide-react";
import { useState } from "react";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage } from "@/lib/hooks";

export type WorkSessionT = {
  id: string; asset_id: string; asset_name: string; asset_color: string; asset_kind: string; field_id: string; field_name: string;
  started_at: string; ended_at: string; work_min: number; distance_km: number; covered_ha: number | null; covered_pct: number | null;
  status: "open" | "suggested" | "recorded" | "dismissed"; operation_kind: string; operation_id: string | null;
};

export const OP_KINDS = ["tillage", "planting", "fertilizing", "spraying", "irrigation", "harvest", "scouting", "other"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dur = (m: number) => { const r = Math.round(m); return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h ${r % 60} min`; };
const when = (a: string, b: string) => {
  const s = new Date(a), e = new Date(b);
  const day = s.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${day} · ${t(s)}–${t(e)}`;
};

/** Machine work detected in fields → one click to record it as a done operation (or dismiss it). */
export function WorkSessions({ items, loading, onClose, onChanged, onShow }: {
  items: WorkSessionT[]; loading: boolean; onClose: () => void; onChanged: () => void; onShow: (assetId: string) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const done = items.filter((s) => s.status === "suggested");
  const open = items.filter((s) => s.status === "open");
  const write = can("operations:write");

  const act = async (s: WorkSessionT, what: "record" | "dismiss") => {
    setBusy(`${s.id}:${what}`);
    try {
      if (what === "record") {
        await api(`/fleet/sessions/${s.id}/record`, { body: { kind: kinds[s.id] ?? s.operation_kind } });
        toast(`Operation recorded on ${s.field_name}`);
      } else await api(`/fleet/sessions/${s.id}/dismiss`, { method: "POST" });
      onChanged();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const recordAll = async () => {
    setBusy("all");
    let n = 0;
    try {
      for (const s of done) { await api(`/fleet/sessions/${s.id}/record`, { body: { kind: kinds[s.id] ?? s.operation_kind } }); n++; }
      toast(`${n} operations recorded`);
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); onChanged(); }
  };

  const card = (s: WorkSessionT) => (
    <div key={s.id} className={`ws-card ${s.status === "open" ? "is-open" : ""}`}>
      <div className="ws-head">
        <i style={{ background: s.asset_color }} />
        <button type="button" className="ws-title" onClick={() => onShow(s.asset_id)} title="Show on the map">
          <b data-no-i18n>{s.asset_name}</b><span>→</span><b data-no-i18n>{s.field_name}</b>
        </button>
        {s.status === "open" && <span className="ws-live"><Clock size={12} /> Working now</span>}
      </div>
      <p className="ws-meta num">{when(s.started_at, s.ended_at)}</p>
      <p className="ws-meta num">
        <span>{dur(s.work_min)}</span><span>{num(s.distance_km, 1)} km</span>
        {s.covered_ha != null && <span>{num(s.covered_ha, 1)} ha ({num(s.covered_pct ?? 0, 0)}%)</span>}
      </p>
      {s.status === "suggested" && write && (
        <div className="ws-actions">
          <select className="select" aria-label="Operation type" value={kinds[s.id] ?? s.operation_kind} onChange={(e) => setKinds({ ...kinds, [s.id]: e.target.value })}>
            {OP_KINDS.map((k) => <option key={k} value={k}>{cap(k)}</option>)}
          </select>
          <span className="grow" />
          <Button size="sm" variant="ghost" icon={<X size={14} />} loading={busy === `${s.id}:dismiss`} onClick={() => act(s, "dismiss")}>Dismiss</Button>
          <Button size="sm" variant="primary" icon={<Check size={14} />} loading={busy === `${s.id}:record`} onClick={() => act(s, "record")}>Record</Button>
        </div>
      )}
    </div>
  );

  return (
    <Modal title="Work detected in fields" onClose={onClose}
      footer={<>{write && done.length > 1 && <Button icon={<ClipboardCheck size={15} />} loading={busy === "all"} onClick={recordAll}>{`Record all (${done.length})`}</Button>}
        <span className="grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="ws">
        <p className="fc-intro">When a machine finishes working a field, AgroSyntra suggests it as an operation — with the date, time worked and area covered from the track.</p>
        {loading && !items.length && <Spinner />}
        {!loading && !items.length && <p className="subtle">Nothing to record. Sessions appear here when a machine has worked at least 10 minutes in a field.</p>}
        {done.length > 0 && <p className="fl-h">Finished — to record</p>}
        {done.map(card)}
        {open.length > 0 && <p className="fl-h">In progress</p>}
        {open.map(card)}
      </div>
    </Modal>
  );
}
