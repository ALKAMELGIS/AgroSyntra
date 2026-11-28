import { Plus, RadioTower, Unlink } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { relTime } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { Readings, type Station } from "./readings";
import "./sensors.css";

type Overview = { connections: { id: string }[]; stations: Station[] };

/**
 * The sensor stations of a field, managed from the field page: their latest readings (a click opens the station on the
 * same map), link another station of the organisation to this field, or give a linked one back to automatic placement.
 */
export function FieldSensors({ fieldId }: { fieldId: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const write = can("fields:write");
  const q = useApi<Station[]>(`/fields/${fieldId}/sensors`, [fieldId]);
  const ov = useApi<Overview>("/sensors", []);
  const mine = q.data ?? [];
  const others = (ov.data?.stations ?? []).filter((s) => s.field_id !== fieldId);
  const connected = !!ov.data?.connections.length;
  if (!mine.length && !connected) return null; // no sensor network yet: the Sensors tool of the map offers to connect one

  const link = async (id: string, field: string | null) => {
    try {
      await api(`/sensors/stations/${id}`, { method: "PATCH", body: { field_id: field } });
      toast(field ? "Station linked to this field" : "Station placed automatically again");
      void q.reload(); void ov.reload();
    } catch (e) { toast(errorMessage(e), true); }
  };

  return (
    <section className="fs" aria-label="Field sensors">
      <div className="fs-head">
        <h3><RadioTower size={15} /> Field sensors</h3>
        <span className="grow" />
        {write && others.length > 0 && (
          <label className="fs-link">
            <Plus size={14} aria-hidden />
            <select value="" aria-label="Link a station to this field" onChange={(e) => e.target.value && void link(e.target.value, fieldId)}>
              <option value="">Link a station</option>
              {others.map((s) => <option key={s.id} value={s.id}>{s.name}{s.field_name ? ` · ${s.field_name}` : ""}</option>)}
            </select>
          </label>
        )}
      </div>
      {!mine.length && <p className="subtle fs-empty">No station on this field yet.</p>}
      {mine.map((s) => (
        <div key={s.id} className="fs-row">
          <button type="button" className="fs-item" onClick={() => nav(`/sensors?station=${s.id}`)}>
            <span className="fs-item-name"><span className={`sn-dot ${s.online ? "is-ok" : "is-off"}`} /><span className="truncate">{s.name}</span></span>
            <small className="subtle">{s.last_communication ? relTime(s.last_communication) : "—"}</small>
            <Readings l={s.latest} />
          </button>
          {write && s.field_link === "manual" && (
            <button type="button" className="sn-icon" title="Unlink from this field (place automatically)" aria-label={`Unlink ${s.name} from this field`} onClick={() => void link(s.id, null)}><Unlink size={15} /></button>
          )}
        </div>
      ))}
    </section>
  );
}
