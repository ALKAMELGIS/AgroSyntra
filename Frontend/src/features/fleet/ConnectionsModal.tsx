import { CheckCircle2, Copy, ExternalLink, KeyRound, Plus, RefreshCw, Satellite, Smartphone, Trash2, Webhook, AlertTriangle, Server, Tractor } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { ago, type ConnectionT, type ProviderT } from "./types";

const PROVIDER_ICON: Record<string, ReactNode> = {
  john_deere: <Tractor size={18} />, trimble: <Satellite size={18} />, traccar: <Server size={18} />, push: <Smartphone size={18} />, rest: <Webhook size={18} />,
};
const STATUS: Record<ConnectionT["status"], [string, string]> = {
  active: ["Connected", "ok"], needs_auth: ["Sign-in needed", "soon"], error: ["Error", "now"], disabled: ["Paused", "off"],
};

/** Manage data sources: every provider goes through the same unified connector, so machines from any brand share one map. */
export function ConnectionsModal({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const conns = useApi<ConnectionT[]>("/fleet/connections");
  const prov = useApi<{ redirect_uri: string; providers: ProviderT[] }>("/fleet/providers");
  const [adding, setAdding] = useState<ProviderT | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const admin = can("org:manage");

  const act = async (c: ConnectionT, what: "test" | "sync" | "connect" | "delete" | "pause" | "resume" | "rotate") => {
    setBusy(`${c.id}:${what}`);
    try {
      if (what === "test") { const r = await api<{ ok: boolean; message: string }>(`/fleet/connections/${c.id}/test`, { method: "POST" }); toast(r.message, !r.ok); }
      else if (what === "sync") { const r = await api<{ status: string; stored: number; devices: number; error: string | null }>(`/fleet/connections/${c.id}/sync`, { method: "POST" });
        toast(r.error ?? `${r.devices} machines · ${r.stored} new positions`, !!r.error); }
      else if (what === "connect") { const r = await api<{ url: string }>(`/fleet/connections/${c.id}/oauth/start`); window.location.href = r.url; return; }
      else if (what === "delete") { if (!confirm(`Remove “${c.name}”? Machines and their history stay.`)) return; await api(`/fleet/connections/${c.id}`, { method: "DELETE" }); }
      else if (what === "rotate") { if (!confirm("Create a new ingest URL? Devices using the old one will stop reporting until you update them.")) return;
        await api(`/fleet/connections/${c.id}/rotate-token`, { method: "POST" }); }
      else await api(`/fleet/connections/${c.id}`, { method: "PATCH", body: { status: what === "pause" ? "disabled" : "active" } });
      conns.reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const copy = (s: string) => { void navigator.clipboard?.writeText(s); toast("Copied"); };

  return (
    <Modal wide title={adding ? `Connect ${adding.label}` : "Fleet connections"} onClose={adding ? () => setAdding(null) : onClose}
      footer={adding ? undefined : <Button onClick={onClose}>Close</Button>}>
      {adding ? (
        <AddConnection p={adding} redirectUri={prov.data?.redirect_uri ?? ""} onCancel={() => setAdding(null)}
          onCreated={(c) => { setAdding(null); conns.reload(); if (c.kind === "oauth") void act(c, "connect"); }} />
      ) : (
        <div className="fc">
          <p className="fc-intro">Every source feeds the same map through one unified connector — mix John Deere, Trimble and ordinary GPS trackers on any machine.</p>
          {conns.loading && <Spinner />}
          {conns.data?.map((c) => {
            const [label, tone] = STATUS[c.status];
            return (
              <div key={c.id} className="fc-card">
                <div className="fc-head">
                  <span className="fc-ic">{PROVIDER_ICON[c.provider] ?? <Webhook size={18} />}</span>
                  <div className="col" style={{ gap: 1, minWidth: 0 }}>
                    <b className="truncate">{c.name}</b>
                    <small className="subtle">{c.provider_label} · {c.assets} machines · {c.kind === "push" ? `last data ${ago(c.last_sync_at)}` : `synced ${ago(c.last_sync_at)}`}</small>
                  </div>
                  <span className={`ir-chip ir-chip--${tone}`}>{label}</span>
                </div>
                {c.last_error && <div className="fc-err"><AlertTriangle size={14} /> {c.last_error}</div>}
                {c.kind === "push" && c.ingest_url && (
                  <div className="fc-urls">
                    <UrlRow label="JSON (trackers, gateways, scripts)" url={c.ingest_url} onCopy={copy} />
                    <UrlRow label="OsmAnd protocol (Traccar Client / GPSLogger on phones)" url={c.osmand_url!} onCopy={copy} />
                    <details className="fc-help"><summary>How to send positions</summary>
                      <p><b>Phones:</b> install “Traccar Client” (Android/iOS), set <i>Server URL</i> to the OsmAnd URL above and the <i>Device identifier</i> to the worker's or vehicle's name.</p>
                      <p><b>Trackers / gateways:</b> POST JSON to the JSON URL:</p>
                      <pre data-no-i18n>{`{"device_id":"TR-01","lat":24.2512,"lon":55.7031,"timestamp":"2026-11-01T08:15:00Z",
 "speed":8.5,"heading":92,"fuel":61,"ignition":true,"working":true}`}</pre>
                      <p>A list or {`{"positions":[…]}`} sends many at once. Speed unit: km/h (set another in the connection).</p>
                    </details>
                  </div>
                )}
                {admin && (
                  <div className="fc-actions">
                    {c.kind === "oauth" && <Button size="sm" variant={c.authorized ? "ghost" : "primary"} icon={<KeyRound size={14} />} loading={busy === `${c.id}:connect`} onClick={() => act(c, "connect")}>{c.authorized ? "Reconnect" : "Connect"}</Button>}
                    {c.kind !== "push" && <Button size="sm" variant="ghost" icon={<CheckCircle2 size={14} />} loading={busy === `${c.id}:test`} onClick={() => act(c, "test")}>Test</Button>}
                    {c.kind !== "push" && <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} loading={busy === `${c.id}:sync`} onClick={() => act(c, "sync")}>Sync now</Button>}
                    {c.kind === "push" && <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => act(c, "rotate")}>New URL</Button>}
                    <Button size="sm" variant="ghost" onClick={() => act(c, c.status === "disabled" ? "resume" : "pause")}>{c.status === "disabled" ? "Resume" : "Pause"}</Button>
                    <span className="grow" />
                    <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => act(c, "delete")} aria-label="Remove connection" />
                  </div>
                )}
              </div>
            );
          })}
          {admin ? (
            <>
              <h4 className="fl-h"><Plus size={14} /> Add a source</h4>
              <div className="fc-providers">
                {prov.data?.providers.map((p) => (
                  <button key={p.provider} type="button" className="fc-prov" onClick={() => setAdding(p)}>
                    <span className="fc-ic">{PROVIDER_ICON[p.provider] ?? <Webhook size={18} />}</span>
                    <span><b>{p.label}</b><small>{p.description}</small></span>
                  </button>
                ))}
              </div>
            </>
          ) : <p className="subtle">Only owners and admins can add or change connections.</p>}
        </div>
      )}
    </Modal>
  );
}

function UrlRow({ label, url, onCopy }: { label: string; url: string; onCopy: (s: string) => void }) {
  return (
    <div className="fc-url">
      <small>{label}</small>
      <div><code data-no-i18n className="truncate">{url}</code><button type="button" aria-label="Copy" onClick={() => onCopy(url)}><Copy size={14} /></button></div>
    </div>
  );
}

function AddConnection({ p, redirectUri, onCancel, onCreated }: { p: ProviderT; redirectUri: string; onCancel: () => void; onCreated: (c: ConnectionT) => void }) {
  const toast = useToast();
  const [name, setName] = useState(p.label);
  const [vals, setVals] = useState<Record<string, string>>(Object.fromEntries(p.fields.filter((f) => !f.secret && f.placeholder && !f.required && !f.placeholder.startsWith("http")).map((f) => [f.key, f.placeholder])));
  const [busy, setBusy] = useState(false);
  const missing = p.fields.filter((f) => f.required && !vals[f.key]?.trim());
  const create = async () => {
    setBusy(true);
    try { onCreated(await api<ConnectionT>("/fleet/connections", { body: { provider: p.provider, name, values: vals } })); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <div className="fc-add">
      <p className="fc-intro">{p.description}</p>
      {p.kind === "oauth" && (
        <div className="fc-url"><small>Register this redirect URL in the provider's developer portal</small>
          <div><code data-no-i18n className="truncate">{redirectUri}</code><button type="button" aria-label="Copy" onClick={() => { void navigator.clipboard?.writeText(redirectUri); toast("Copied"); }}><Copy size={14} /></button></div></div>
      )}
      <div className="ir-form">
        <label className="ir-f ir-f--wide"><span>Connection name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {p.fields.map((f) => (
          <label key={f.key} className={`ir-f ${f.label.length > 34 ? "ir-f--wide" : ""}`}>
            <span>{f.label}{f.required ? " *" : ""}</span>
            <input className="input" type={f.secret ? "password" : "text"} autoComplete="off" value={vals[f.key] ?? ""} placeholder={f.placeholder}
              onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} data-no-i18n={f.secret ? true : undefined} />
          </label>
        ))}
      </div>
      <p className="subtle" style={{ fontSize: 11.5, margin: 0 }}><KeyRound size={12} /> Passwords, keys and tokens are stored encrypted and never shown again.</p>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <Button onClick={onCancel}>Back</Button>
        <Button variant="primary" loading={busy} disabled={!name.trim() || missing.length > 0} icon={p.kind === "oauth" ? <ExternalLink size={14} /> : undefined} onClick={create}>
          {p.kind === "oauth" ? "Save & sign in" : p.kind === "push" ? "Create ingest URL" : "Save & test"}
        </Button>
      </div>
    </div>
  );
}
