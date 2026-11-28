import { Tractor } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useApi } from "@/lib/hooks";
import { statusLine } from "./FleetPanel";
import { STATUS_COLOR, type FleetLive } from "./types";

/** Machines whose latest position is in this field (from the Fleet tool of the same map); nothing when none is. */
export function FieldMachines({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const live = useApi<FleetLive>("/fleet/live", []);
  const here = (live.data?.assets ?? []).filter((a) => a.last.field_id === fieldId && a.status !== "offline");
  if (!here.length) return null;
  return (
    <section className="fs" aria-label="Machines in this field">
      <div className="fs-head"><h3><Tractor size={15} /> Machines in this field</h3></div>
      {here.map((a) => (
        <button key={a.id} type="button" className="fs-item" onClick={() => nav(`/fleet/${a.id}`)}>
          <span className="fs-item-name"><span className="sn-dot" style={{ background: STATUS_COLOR[a.status] }} /><span className="truncate">{a.name}</span></span>
          <small className="subtle">{statusLine(a)}</small>
        </button>
      ))}
    </section>
  );
}
