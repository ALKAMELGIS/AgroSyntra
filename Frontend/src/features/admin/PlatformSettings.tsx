import { Bot, Building2, Coins, KeyRound, Mail, MessageCircle, Satellite, Settings2, ShieldCheck, Tractor, UserPlus, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert, Badge, Input, Select, Spinner, Switch, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { api, type Plan } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { Row, SaveBar } from "../settings/SettingsPage";
import "../settings/settings.css";
import { AssistantCard, EmailServerCard, ImageryCard, JohnDeereCard, WhatsAppCard } from "./AdminPages";

type SectionId = "signup" | "credits" | "company" | "email" | "whatsapp" | "imagery" | "assistant" | "johndeere" | "google" | "maintenance" | "roles";
type Status = "on" | "off" | "missing" | null;
type Settings = Record<string, any>;

const TOOL_NAMES: Record<string, string> = {
  index_analysis: "Index analysis", superres: "Super-resolution", timeseries: "Time series", productivity_zones: "Productivity zones",
  prescription_export: "Prescription export", sampling_plan: "Sampling plan", report_pdf: "PDF report", trial_analysis: "Trial analysis",
};
const nice = (k: string) => TOOL_NAMES[k] ?? k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Platform settings as plain controls: a section list with each connection's status, one section open, its own Save. */
export function PlatformSettingsPage() {
  const s = useApi<{ settings: Settings; roles: Record<string, string[]> }>("/admin/settings");
  const plans = useApi<Plan[]>("/admin/plans");
  const email = useApi<{ active_source: string | null }>("/admin/email");
  const wa = useApi<{ configured: boolean }>("/admin/whatsapp");
  const img = useApi<{ sentinel_hub: { configured: boolean } }>("/admin/imagery");
  const asst = useApi<{ configured: boolean }>("/admin/assistant");
  const jd = useApi<{ configured: boolean }>("/admin/john-deere");
  const [params, setParams] = useSearchParams();
  if (s.loading) return <Spinner />;
  if (s.error) return <Alert tone="error">{s.error.message}</Alert>;
  const st = s.data!.settings;
  const conn = (ok: boolean | undefined): Status => (ok == null ? null : ok ? "on" : "missing");
  const sections: { id: SectionId; label: string; desc: string; icon: ReactNode; status?: Status }[] = [
    { id: "signup", label: "Sign-up & trial", desc: "How new farms join and what they get first", icon: <UserPlus size={17} /> },
    { id: "credits", label: "Plans & credits", desc: "Default plan and what each tool costs", icon: <Coins size={17} /> },
    { id: "company", label: "Company & invoices", desc: "Your details on invoices, numbering and tax", icon: <Building2 size={17} /> },
    { id: "email", label: "E-mail", desc: "Reports and alerts by e-mail", icon: <Mail size={17} />, status: conn(email.data ? !!email.data.active_source : undefined) },
    { id: "whatsapp", label: "WhatsApp", desc: "Alerts and number codes on WhatsApp", icon: <MessageCircle size={17} />, status: conn(wa.data?.configured) },
    { id: "imagery", label: "Satellite imagery", desc: "Where satellite scenes come from", icon: <Satellite size={17} />, status: img.data ? "on" : null },
    { id: "assistant", label: "AI assistant", desc: "The Advisor's language model", icon: <Bot size={17} />, status: conn(asst.data?.configured) },
    { id: "johndeere", label: "John Deere", desc: "Operations Center for every farm", icon: <Tractor size={17} />, status: conn(jd.data?.configured) },
    { id: "google", label: "Google sign-in", desc: "Continue with Google on sign-in", icon: <KeyRound size={17} />, status: st.google_client_id ? "on" : "off" },
    { id: "maintenance", label: "Maintenance", desc: "A notice shown to every user", icon: <Wrench size={17} />, status: st.maintenance_message ? "on" : null },
    { id: "roles", label: "Roles", desc: "What each team role may do", icon: <ShieldCheck size={17} /> },
  ];
  const asked = params.get("s") as SectionId;
  const here = sections.find((x) => x.id === asked) ?? sections[0];
  const go = (id: SectionId) => { setParams(id === "signup" ? {} : { s: id }); window.scrollTo({ top: 0 }); };
  const planOpts = (plans.data ?? []).map((p) => ({ value: p.code, label: p.name }));
  const statusChip = (x: Status) => x === "on" ? <Badge tone="green">Connected</Badge> : x === "missing" ? <Badge tone="warn">Not set up</Badge> : x === "off" ? <Badge>Off</Badge> : null;

  return (
    <div className="page">
      <PageHeader title="Platform settings" icon={<Settings2 size={22} />} sub="Applies to every farm. All changes are recorded in the audit log." />
      <div className="set">
        <nav className="set-nav" aria-label="Platform settings sections">
          {sections.map((x) => (
            <button key={x.id} type="button" className={x.id === here.id ? "on" : undefined} aria-current={x.id === here.id ? "page" : undefined} onClick={() => go(x.id)}>
              <span className="set-nav-ic">{x.icon}</span>
              <span className="set-nav-t"><b>{x.label}</b><small>{x.desc}</small></span>
              {x.id !== here.id && x.status && x.status !== "on" && <span className="ps-nav-st">{statusChip(x.status)}</span>}
            </button>
          ))}
        </nav>
        <section className="set-panel" aria-labelledby="ps-title" key={here.id}>
          <header className="set-head">
            <span className="set-head-ic">{here.icon}</span>
            <div><h2 id="ps-title">{here.label}</h2><p>{here.desc}</p></div>
            {here.status && <span className="ps-head-st">{statusChip(here.status)}</span>}
          </header>
          {here.id === "signup" && (
            <Group keys={["signup_enabled", "trial_days", "trial_plan_code", "trial_credits", "default_plan_code"]} settings={st} onSaved={s.reload}>
              {(v, set) => (
                <div className="set-rows">
                  <Row label="Open sign-up" help="Anyone can create a farm account."><Switch checked={!!v.signup_enabled} onChange={(x) => set("signup_enabled", x)} /></Row>
                  <Row label="Free trial" help="Every tool, no card. 0 = no trial."><Num value={v.trial_days} unit="days" min={0} max={365} onChange={(x) => set("trial_days", x)} /></Row>
                  <Row label="Trial plan" help="The plan used during the trial."><Select value={v.trial_plan_code} options={withCurrent(planOpts, v.trial_plan_code)} onChange={(e) => set("trial_plan_code", e.target.value)} /></Row>
                  <Row label="Trial credits" help="Credits given at sign-up."><Num value={v.trial_credits} min={0} max={100000} step={10} onChange={(x) => set("trial_credits", x)} /></Row>
                  <Row label="After the trial" help="The plan a farm moves to when the trial ends."><Select value={v.default_plan_code} options={withCurrent(planOpts, v.default_plan_code)} onChange={(e) => set("default_plan_code", e.target.value)} /></Row>
                </div>
              )}
            </Group>
          )}
          {here.id === "credits" && (
            <Group keys={["credit_costs"]} settings={st} onSaved={s.reload} note="Credits each tool costs per run. 0 = free.">
              {(v, set) => (
                <div className="set-rows">
                  {Object.entries((v.credit_costs ?? {}) as Record<string, number>).map(([k, n]) => (
                    <Row key={k} label={nice(k)}><Num value={n} min={0} max={1000} unit="credits" onChange={(x) => set("credit_costs", { ...v.credit_costs, [k]: x })} /></Row>
                  ))}
                </div>
              )}
            </Group>
          )}
          {here.id === "company" && (
            <Group keys={["company", "invoice_prefix", "tax_rate_percent"]} settings={st} onSaved={s.reload}>
              {(v, set) => {
                const c = v.company ?? {};
                const setC = (k: string, x: string) => set("company", { ...c, [k]: x });
                return (
                  <div className="set-rows">
                    <Row label="Company name"><Input value={c.name ?? ""} onChange={(e) => setC("name", e.target.value)} /></Row>
                    <Row label="Address"><Input value={c.address ?? ""} onChange={(e) => setC("address", e.target.value)} /></Row>
                    <Row label="Tax number" help="Printed on invoices."><Input value={c.tax_id ?? ""} onChange={(e) => setC("tax_id", e.target.value)} /></Row>
                    <Row label="Billing e-mail"><Input type="email" dir="ltr" value={c.email ?? ""} onChange={(e) => setC("email", e.target.value)} /></Row>
                    <Row label="Invoice number prefix" help={`Invoices are numbered ${v.invoice_prefix || "AGS"}-2026-0001…`}><Input dir="ltr" maxLength={8} value={v.invoice_prefix ?? ""} onChange={(e) => set("invoice_prefix", e.target.value.toUpperCase())} /></Row>
                    <Row label="Tax rate" help="Added to every invoice."><Num value={v.tax_rate_percent} min={0} max={50} step={0.5} unit="%" onChange={(x) => set("tax_rate_percent", x)} /></Row>
                  </div>
                );
              }}
            </Group>
          )}
          {here.id === "email" && <EmailServerCard />}
          {here.id === "whatsapp" && <WhatsAppCard />}
          {here.id === "imagery" && <ImageryCard />}
          {here.id === "assistant" && <AssistantCard />}
          {here.id === "johndeere" && <JohnDeereCard />}
          {here.id === "google" && (
            <Group keys={["google_client_id"]} settings={st} onSaved={s.reload} note="Empty = the Google button is hidden. See Platform/docs/ACCOUNTS.md.">
              {(v, set) => (
                <div className="set-rows">
                  <Row label="Google OAuth client ID" help="From Google Cloud ▸ APIs & Services ▸ Credentials (a Web client). Ends with .apps.googleusercontent.com">
                    <Input dir="ltr" placeholder="1234…apps.googleusercontent.com" value={v.google_client_id ?? ""} onChange={(e) => set("google_client_id", e.target.value.trim())} />
                  </Row>
                </div>
              )}
            </Group>
          )}
          {here.id === "maintenance" && (
            <Group keys={["maintenance_message"]} settings={st} onSaved={s.reload} note="Empty = no notice.">
              {(v, set) => (
                <div className="set-rows">
                  <Row label="Notice for every user" help="Shown at the top of the app, e.g. planned downtime.">
                    <textarea className="textarea" rows={3} value={v.maintenance_message ?? ""} onChange={(e) => set("maintenance_message", e.target.value)} />
                  </Row>
                </div>
              )}
            </Group>
          )}
          {here.id === "roles" && (
            <div className="set-rows">
              {Object.entries(s.data!.roles).map(([r, perms]) => (
                <Row key={r} label={r.replace(/^\w/, (c) => c.toUpperCase())}><span className="subtle ps-perms">{perms.map((p) => p.replace(/[._]/g, " ")).join(" · ")}</span></Row>
              ))}
              <p className="subtle" style={{ margin: 0, fontSize: 12.5 }}>Roles are defined by the platform and cannot be changed here.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

const withCurrent = (opts: { value: string; label: string }[], cur: string) => (cur && !opts.some((o) => o.value === cur) ? [...opts, { value: cur, label: cur }] : opts);

/** A number with − / + and its unit. */
function Num({ value, onChange, min = 0, max = 1e9, step = 1, unit }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string }) {
  const clamp = (x: number) => Math.min(max, Math.max(min, Math.round(x / step) * step));
  const v = Number(value) || 0;
  return (
    <span className="ps-num">
      <button type="button" aria-label="Less" onClick={() => onChange(clamp(v - step))} disabled={v <= min}>−</button>
      <input className="num" inputMode="decimal" value={v} aria-label={unit ?? "Value"} onChange={(e) => { const n = Number(e.target.value); if (!Number.isNaN(n)) onChange(clamp(n)); }} />
      {unit && <span className="ps-unit">{unit}</span>}
      <button type="button" aria-label="More" onClick={() => onChange(clamp(v + step))} disabled={v >= max}>+</button>
    </span>
  );
}

/** Edits a few platform settings together and saves the changed ones. */
function Group({ keys, settings, onSaved, note, children }: { keys: string[]; settings: Settings; onSaved: () => void; note?: string;
  children: (v: Settings, set: (k: string, x: unknown) => void) => ReactNode }) {
  const toast = useToast();
  const [d, setD] = useState<Settings>({});
  const [busy, setBusy] = useState(false);
  const v: Settings = Object.fromEntries(keys.map((k) => [k, k in d ? d[k] : settings[k]]));
  const dirty = Object.keys(d).length > 0;
  const save = async () => {
    setBusy(true);
    try {
      for (const k of Object.keys(d)) await api(`/admin/settings/${k}`, { method: "PUT", body: { value: d[k] } });
      toast("Saved"); setD({}); onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <>
      {children(v, (k, x) => setD((p) => ({ ...p, [k]: x })))}
      <SaveBar dirty={dirty} busy={busy} onSave={save} onDiscard={() => setD({})} note={note} />
    </>
  );
}
