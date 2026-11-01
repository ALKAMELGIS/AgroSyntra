import { CheckCircle2, Send, Tractor } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";

type Dest = { id: string; name: string; provider: string; provider_label: string; ready: boolean };
type Delivery = { at: string; connection: string; mode: string; file_name: string; by: string };

/** Send a prescription as ISOXML straight to a connected platform (John Deere Operations Center → the display in the cab). */
export function SendRxModal({ rxId, rxName, onClose }: { rxId: string; rxName: string; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const d = useApi<{ destinations: Dest[]; deliveries: Delivery[] }>(`/prescriptions/${rxId}/destinations`, [rxId]);
  const [dest, setDest] = useState("");
  const [mode, setMode] = useState<"grid" | "zones">("grid");
  const [busy, setBusy] = useState(false);
  const ready = (d.data?.destinations ?? []).filter((x) => x.ready);
  const target = dest || ready[0]?.id || "";

  const send = async () => {
    setBusy(true);
    try {
      await api(`/prescriptions/${rxId}/send`, { body: { connection_id: target, mode } });
      toast("Sent — it is now in Operations Center Files, ready for the machine's display");
      void d.reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };

  return (
    <Modal title="Send to machines" onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button>
        {ready.length > 0 && <Button variant="primary" icon={<Send size={15} />} loading={busy} onClick={send}>Send</Button>}</>}>
      <div className="srx">
        <b className="srx-name" data-no-i18n>{rxName}</b>
        <p className="fc-intro">The prescription is sent as ISOXML to the machine data platform. In John Deere Operations Center it appears in Files, from where Wireless Data Transfer delivers it to the display — no USB stick needed.</p>
        {d.loading && !d.data && <Spinner />}
        {d.data && !d.data.destinations.length && (
          <div className="mp-empty">
            <Tractor size={24} />
            <b>No connected platform can receive prescriptions yet</b>
            <p>Connect John Deere Operations Center in Fleet → Connections. Other terminals: export ISOXML and load it by USB.</p>
            <Button size="sm" onClick={() => { onClose(); nav("/fleet"); }}>Open Fleet</Button>
          </div>
        )}
        {d.data && d.data.destinations.length > 0 && !ready.length && (
          <p className="fc-err">Sign in to John Deere first (Fleet → Connections → Connect), then send.</p>
        )}
        {ready.length > 0 && (
          <div className="ir-form">
            <label className="ir-f ir-f--wide"><span>Send to</span>
              <select className="select" value={target} onChange={(e) => setDest(e.target.value)}>
                {ready.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.provider_label}</option>)}
              </select></label>
            <label className="ir-f ir-f--wide"><span>Format</span>
              <select className="select" value={mode} onChange={(e) => setMode(e.target.value as "grid" | "zones")}>
                <option value="grid">ISOXML · grid (recommended)</option>
                <option value="zones">ISOXML · zones (older displays)</option>
              </select></label>
          </div>
        )}
        {(d.data?.deliveries.length ?? 0) > 0 && (
          <>
            <p className="fl-h">Sent</p>
            {d.data!.deliveries.map((x, i) => (
              <p key={i} className="srx-row num"><CheckCircle2 size={14} />
                <span>{new Date(x.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <span data-no-i18n>{x.connection}</span><span className="subtle">{x.mode === "zones" ? "zones" : "grid"} · <span data-no-i18n>{x.by}</span></span></p>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
}
