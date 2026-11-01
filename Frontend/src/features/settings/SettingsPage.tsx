import { useState } from "react";
import { Button, Field, Input, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { Notifications } from "./Notifications";
import { ReportDelivery } from "./ReportDelivery";

type Org = { id: string; name: string; country: string | null; billing_email: string | null; timezone: string | null; work_start_h: number; work_end_h: number };

const ZONES: string[] = (() => { try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone"); } catch { return ["UTC", "Asia/Dubai", "Asia/Riyadh", "Africa/Cairo", "Europe/London"]; } })();
const HOURS = Array.from({ length: 48 }, (_, i) => i / 2);
const hhmm = (h: number) => `${String(Math.floor(h) % 24).padStart(2, "0")}:${h % 1 ? "30" : "00"}`;

export default function SettingsPage() {
  const { me, can, reload } = useAuth();
  const toast = useToast();
  const org = useApi<Org>("/orgs/current");
  const [profile, setProfile] = useState({ full_name: me?.user.full_name ?? "" });
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const [o, setO] = useState<Partial<Org>>({});
  const cur = { ...org.data, ...o };

  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); } catch (e) { toast(errorMessage(e), true); } };

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <h1>Settings</h1>
      <div className="card col gap-4">
        <div className="card-head"><h3>Profile</h3></div>
        <Field label="Email"><Input value={me?.user.email ?? ""} disabled /></Field>
        <Field label="Full name"><Input value={profile.full_name} onChange={(e) => setProfile({ full_name: e.target.value })} /></Field>
        <Button variant="primary" style={{ alignSelf: "flex-start" }} onClick={() => run(async () => { await api("/auth/me", { method: "PATCH", body: profile }); await reload(); }, "Profile saved")}>Save profile</Button>
      </div>
      <div className="card col gap-4">
        <div className="card-head"><h3>Password</h3></div>
        <div className="grid grid-2">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password" hint="At least 10 characters. Signs out other devices."><Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
        </div>
        <Button style={{ alignSelf: "flex-start" }} disabled={pw.new_password.length < 10} onClick={() => run(async () => { await api("/auth/change-password", { body: pw }); setPw({ current_password: "", new_password: "" }); }, "Password changed")}>Change password</Button>
      </div>
      <Notifications />
      {org.data && (
        <div className="card col gap-4">
          <div className="card-head"><h3>Organization</h3></div>
          <div className="grid grid-2">
            <Field label="Name"><Input disabled={!can("org:manage")} value={cur.name ?? ""} onChange={(e) => setO({ ...o, name: e.target.value })} /></Field>
            <Field label="Country (ISO-2)"><Input disabled={!can("org:manage")} maxLength={2} value={cur.country ?? ""} onChange={(e) => setO({ ...o, country: e.target.value })} /></Field>
            <Field label="Billing email"><Input disabled={!can("org:manage")} type="email" value={cur.billing_email ?? ""} onChange={(e) => setO({ ...o, billing_email: e.target.value })} /></Field>
            <Field label="Time zone" hint="Used for working hours and machine alerts">
              <select className="select" disabled={!can("org:manage")} value={cur.timezone ?? ""} onChange={(e) => setO({ ...o, timezone: e.target.value || null })}>
                <option value="">Automatic (from the country)</option>
                {!ZONES.includes(Intl.DateTimeFormat().resolvedOptions().timeZone) ? null : <option value={Intl.DateTimeFormat().resolvedOptions().timeZone}>This device: {Intl.DateTimeFormat().resolvedOptions().timeZone}</option>}
                {ZONES.map((z) => <option key={z} value={z} data-no-i18n>{z}</option>)}
              </select>
            </Field>
            <Field label="Working hours" hint="Machines moving outside these hours raise an alert">
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                <select className="select" disabled={!can("org:manage")} value={cur.work_start_h ?? 5} onChange={(e) => setO({ ...o, work_start_h: Number(e.target.value) })}>
                  {HOURS.slice(0, 47).map((h) => <option key={h} value={h}>{hhmm(h)}</option>)}</select>
                <span>–</span>
                <select className="select" disabled={!can("org:manage")} value={cur.work_end_h ?? 20} onChange={(e) => setO({ ...o, work_end_h: Number(e.target.value) })}>
                  {[...HOURS.slice(1), 24].map((h) => <option key={h} value={h}>{h === 24 ? "24:00" : hhmm(h)}</option>)}</select>
              </div>
            </Field>
          </div>
          {can("org:manage") && <Button variant="primary" style={{ alignSelf: "flex-start" }} onClick={() => run(async () => { await api("/orgs/current", { method: "PATCH", body: { ...o, country: o.country || undefined, ...(o.timezone === null ? { timezone: "" } : {}) } }); org.reload(); reload(); setO({}); }, "Organization saved")}>Save organization</Button>}
        </div>
      )}
      <ReportDelivery />
    </div>
  );
}
