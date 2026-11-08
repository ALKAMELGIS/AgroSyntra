import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, Input, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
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

  const sections = [["profile", "Profile"], ["password", "Password"], ["notifications", "Notifications"], ...(org.data ? [["organization", "Organization"]] : []), ["reports", "Report delivery"]];
  const [here, setHere] = useState("profile");
  // highlight the section in view (the nav stays beside the forms on desktop, on top on phones)
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setHere(e.target.id); }), { rootMargin: "-20% 0px -70% 0px" });
    document.querySelectorAll(".settings-body > section").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [org.data]);
  // on phones the nav is a horizontal strip: keep the current section's tab in view (without moving the page)
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>(".settings-nav"), a = nav?.querySelector<HTMLElement>("a.on");
    if (nav && a && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: a.offsetLeft - 12, behavior: "smooth" });
  }, [here]);

  return (
    <div className="page">
      <PageHeader title="Settings" icon={<Settings2 size={22} />} sub="Your profile, notifications and organization" />
      <div className="settings">
      <nav className="settings-nav" aria-label="Settings sections">
        {sections.map(([id, label]) => <a key={id} href={`#${id}`} className={here === id ? "on" : ""}
          onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); setHere(id); }}>{label}</a>)}
      </nav>
      <div className="settings-body">
      <section id="profile" className="card col gap-4">
        <div className="card-head"><h3>Profile</h3></div>
        <Field label="Email"><Input value={me?.user.email ?? ""} disabled /></Field>
        <Field label="Full name"><Input value={profile.full_name} onChange={(e) => setProfile({ full_name: e.target.value })} /></Field>
        <Button variant="primary" style={{ alignSelf: "flex-start" }} disabled={!profile.full_name.trim() || profile.full_name.trim() === (me?.user.full_name ?? "")} onClick={() => run(async () => { await api("/auth/me", { method: "PATCH", body: { full_name: profile.full_name.trim() } }); await reload(); }, "Profile saved")}>Save profile</Button>
      </section>
      <section id="password" className="card col gap-4">
        <div className="card-head"><h3>Password</h3></div>
        <div className="grid grid-2">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password" hint="10+ characters"><Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
        </div>
        <Button style={{ alignSelf: "flex-start" }} disabled={pw.new_password.length < 10} onClick={() => run(async () => { await api("/auth/change-password", { body: pw }); setPw({ current_password: "", new_password: "" }); }, "Password changed")}>Change password</Button>
      </section>
      <section id="notifications"><Notifications /></section>
      {org.data && (
        <section id="organization" className="card col gap-4">
          <div className="card-head"><h3>Organization</h3></div>
          <div className="grid grid-2">
            <Field label="Name"><Input disabled={!can("org:manage")} value={cur.name ?? ""} onChange={(e) => setO({ ...o, name: e.target.value })} /></Field>
            <Field label="Country (ISO-2)"><Input disabled={!can("org:manage")} maxLength={2} value={cur.country ?? ""} onChange={(e) => setO({ ...o, country: e.target.value })} /></Field>
            <Field label="Billing email"><Input disabled={!can("org:manage")} type="email" value={cur.billing_email ?? ""} onChange={(e) => setO({ ...o, billing_email: e.target.value })} /></Field>
            <Field label="Time zone">
              <select className="select" disabled={!can("org:manage")} value={cur.timezone ?? ""} onChange={(e) => setO({ ...o, timezone: e.target.value || null })}>
                <option value="">Automatic (from the country)</option>
                {!ZONES.includes(Intl.DateTimeFormat().resolvedOptions().timeZone) ? null : <option value={Intl.DateTimeFormat().resolvedOptions().timeZone}>This device: {Intl.DateTimeFormat().resolvedOptions().timeZone}</option>}
                {ZONES.map((z) => <option key={z} value={z} data-no-i18n>{z}</option>)}
              </select>
            </Field>
            <Field label="Working hours">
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
        </section>
      )}
      <section id="reports"><ReportDelivery /></section>
      </div>
      </div>
    </div>
  );
}
