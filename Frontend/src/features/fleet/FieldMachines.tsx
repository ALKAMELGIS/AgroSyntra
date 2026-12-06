import { Plus, Tractor } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { AssetModal, statusLine } from "./FleetPanel";
import { STATUS_COLOR, type FleetLive } from "./types";
import "@/features/sensors/sensors.css";

/** The field's machines on the field page: those that belong to it and those working in it now; add one linked to it. */
export function FieldMachines({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const { can } = useAuth();
  const [add, setAdd] = useState(false);
  const live = useApi<FleetLive>("/fleet/live", []);
  const here = (live.data?.assets ?? []).filter((a) => a.field_id === fieldId || (a.last.field_id === fieldId && a.status !== "offline"));
  const write = can("fields:write");
  if (!here.length && !write) return null;
  return (
    <section className="fs" aria-label="Machines of this field">
      <div className="fs-head">
        <h3><Tractor size={15} /> Machines</h3>
        {!here.length && <span className="subtle fs-empty">{write ? "None on this field" : "No machine on this field yet."}</span>}
        <span className="grow" />
        {write && <button type="button" className="fs-link" onClick={() => setAdd(true)}><Plus size={14} aria-hidden /> Add machine</button>}
      </div>
      {here.map((a) => (
        <button key={a.id} type="button" className="fs-item" onClick={() => nav(`/fleet/${a.id}`)}>
          <span className="fs-item-name"><span className="sn-dot" style={{ background: STATUS_COLOR[a.status] }} /><span className="truncate">{a.name}</span></span>
          <small className="subtle">{statusLine(a)}</small>
        </button>
      ))}
      {add && <AssetModal fieldId={fieldId} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); void live.reload(); }} />}
    </section>
  );
}
