import { RadioTower } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { Readings, type Station } from "./readings";
import "./sensors.css";

/** The METOS stations of a field (from FieldClimate), with their latest readings; nothing when the field has none. */
export function FieldSensors({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const q = useApi<Station[]>(`/fields/${fieldId}/sensors`, [fieldId]);
  if (!q.data?.length) return null;
  return (
    <section className="fs" aria-label="Field sensors">
      <div className="fs-head"><h3><RadioTower size={15} /> Field sensors</h3></div>
      {q.data.map((s) => (
        <button key={s.id} type="button" className="fs-item" onClick={() => nav(`/sensors?station=${s.id}`)}>
          <span className="fs-item-name"><span className={`sn-dot ${s.online ? "is-ok" : "is-off"}`} /><span className="truncate">{s.name}</span></span>
          <small className="subtle">{s.last_communication ? relTime(s.last_communication) : "—"}</small>
          <Readings l={s.latest} />
        </button>
      ))}
    </section>
  );
}
