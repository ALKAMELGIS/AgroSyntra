import { Bell, Building2, Eye, EyeOff, KeyRound, Mail, Send, Settings2, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, Input, Segmented, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { titleCase } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { getLang, setLang } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { Notifications } from "./Notifications";
import { ReportDelivery } from "./ReportDelivery";
import { DeleteAccount } from "./DeleteAccount";
import { TwoStep } from "./TwoStep";
import "./settings.css";

type Org = { id: string; name: string; country: string | null; billing_email: string | null; timezone: string | null; work_start_h: number; work_end_h: number };
type SectionId = "profile" | "security" | "notifications" | "organization" | "reports";

const ZONES: string[] = (() => { try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone"); } catch { return ["UTC", "Asia/Dubai", "Asia/Riyadh", "Africa/Cairo", "Europe/London"]; } })();
const HOURS = Array.from({ length: 48 }, (_, i) => i / 2);
const hhmm = (h: number) => `${String(Math.floor(h) % 24).padStart(2, "0")}:${h % 1 ? "30" : "00"}`;
// ISO 3166-1 alpha-2 — shown with their names in the interface language (no codes to remember)
const COUNTRY_CODES = ("AE SA KW QA BH OM JO EG IQ SY LB PS YE SD LY TN DZ MA MR SO DJ KM AF AL AM AO AR AT AU AZ BA BD BE BF BG BI BJ BO BR BW BY CA CD CF CG CH CI CL CM CN CO CR CU CY CZ DE DK DO EC EE ER ES ET FI FR GA GB GE GH GM GN GQ GR GT GW HN HR HT HU ID IE IL IN IR IS IT JM JP KE KG KH KR KZ LA LK LR LS LT LU LV MD ME MG MK ML MM MN MW MX MY MZ NA NE NG NI NL NO NP NZ PA PE PG PH PK PL PT PY RO RS RU RW SE SG SI SK SL SN SR SS SV SZ TD TG TH TJ TM TR TT TW TZ UA UG US UY UZ VE VN ZA ZM ZW").split(" ");

/** One labelled setting: what it is and why on the start side, the control on the end side (stacked on phones). */
export function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-t"><span className="set-row-l">{label}</span>{help && <span className="set-row-h">{help}</span>}</div>
      <div className="set-row-c">{children}</div>
    </div>
  );
}

/** A section's own save bar — inside the section, under its settings; active only when something changed. */
export function SaveBar({ dirty, busy, onSave, onDiscard, label = "Save changes", note }: { dirty: boolean; busy?: boolean; onSave: () => void; onDiscard: () => void; label?: string; note?: string }) {
  return (
    <div className="set-foot">
      <span className="set-foot-note">{dirty ? "You have unsaved changes" : note ?? ""}</span>
      <div className="row" style={{ gap: 8 }}>
        <Button variant="ghost" disabled={!dirty || busy} onClick={onDiscard}>Discard</Button>
        <Button variant="primary" loading={busy} disabled={!dirty} onClick={onSave}>{label}</Button>
      </div>
    </div>
  );
}

function PasswordInput({ value, onChange, auto, invalid }: { value: string; onChange: (v: string) => void; auto: string; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="set-pw">
      <Input type={show ? "text" : "password"} dir="ltr" autoComplete={auto} value={value} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="set-pw-eye" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </div>
  );
}

/** 0–4 from length and variety — a nudge, not a rule (the API only requires 10 characters). */
function strength(pw: string): number {
  if (!pw) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return Math.min(4, (pw.length >= 10 ? 1 : 0) + (pw.length >= 14 ? 1 : 0) + Math.max(0, kinds - 1));
}

export default function SettingsPage() {
  const { me, can, reload, org: membership } = useAuth();
  const toast = useToast();
  const org = useApi<Org>("/orgs/current");
  const [params, setParams] = useSearchParams();
  const [theme, toggleTheme] = useTheme();

  const sections = useMemo(() => [
    { id: "profile" as const, label: "Profile", desc: "Your name and how the app looks", icon: <UserRound size={17} /> },
    { id: "security" as const, label: "Account", desc: "Password, two-step sign-in, closing the account", icon: <KeyRound size={17} /> },
    { id: "notifications" as const, label: "Notifications", desc: "WhatsApp alerts and the weather brief", icon: <Bell size={17} /> },
    ...(org.data ? [{ id: "organization" as const, label: "Organization", desc: "Name, country, time zone and hours", icon: <Building2 size={17} /> }] : []),
    { id: "reports" as const, label: "Report delivery", desc: "Scheduled reports and share links", icon: <Send size={17} /> },
  ], [org.data]);
  const asked = (params.get("s") ?? location.hash.replace("#", "")) as SectionId;
  const here: SectionId = sections.some((s) => s.id === asked) ? asked : asked === ("password" as SectionId) ? "security" : "profile";
  const section = sections.find((s) => s.id === here)!;
  const go = (id: SectionId) => { setParams(id === "profile" ? {} : { s: id }); window.scrollTo({ top: 0 }); };

  // ---- profile
  const savedName = me?.user.full_name ?? "";
  const [name, setName] = useState(savedName);
  useEffect(() => setName(savedName), [savedName]);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast(ok); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };

  // ---- password
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const pwDirty = Boolean(pw.current || pw.next || pw.again);
  const mismatch = pw.again.length > 0 && pw.again !== pw.next;
  const pwReady = pw.current.length > 0 && pw.next.length >= 10 && pw.next === pw.again;
  const st = strength(pw.next);

  // ---- organization
  const [o, setO] = useState<Partial<Org>>({});
  const cur = { ...org.data, ...o };
  const orgDirty = Object.keys(o).some((k) => (o as Record<string, unknown>)[k] !== (org.data as Record<string, unknown> | null)?.[k]);
  const mayOrg = can("org:manage");
  const countries = useMemo(() => {
    let dn: Intl.DisplayNames | null = null;
    try { dn = new Intl.DisplayNames([getLang()], { type: "region" }); } catch { /* old browser: codes */ }
    return COUNTRY_CODES.map((c) => ({ c, n: dn?.of(c) ?? c })).sort((a, b) => a.n.localeCompare(b.n, getLang()));
  }, []);
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const initials = (savedName || me?.user.email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

  return (
    <div className="page">
      <PageHeader title="Settings" icon={<Settings2 size={22} />} sub="Your profile, notifications and organization" />
      <div className="set">
        <nav className="set-nav" aria-label="Settings sections">
          {sections.map((s) => (
            <button key={s.id} type="button" className={s.id === here ? "on" : undefined} aria-current={s.id === here ? "page" : undefined} onClick={() => go(s.id)}>
              <span className="set-nav-ic">{s.icon}</span>
              <span className="set-nav-t"><b>{s.label}</b><small>{s.desc}</small></span>
            </button>
          ))}
        </nav>

        <section className="set-panel" aria-labelledby="set-title" key={here}>
          <header className="set-head">
            <span className="set-head-ic">{section.icon}</span>
            <div><h2 id="set-title">{section.label}</h2><p>{section.desc}</p></div>
          </header>

          {here === "profile" && (
            <>
              <div className="set-id">
                <span className="set-avatar" aria-hidden data-no-i18n>{initials}</span>
                <div className="col" style={{ gap: 2, minWidth: 0 }}>
                  <b className="truncate" data-no-i18n>{savedName || me?.user.email}</b>
                  <span className="subtle truncate" data-no-i18n>{me?.user.email}</span>
                </div>
                {membership && <Badge tone="navy">{titleCase(membership.role)}</Badge>}
              </div>
              <div className="set-rows">
                <Row label="Full name" help="Shown to your team and on reports.">
                  <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </Row>
                <Row label="Email" help="Used to sign in and for e-mail alerts.">
                  <div className="set-static"><Mail size={15} aria-hidden /><span data-no-i18n dir="ltr">{me?.user.email}</span>
                    {me?.user.email_verified_at ? <Badge tone="green">Verified</Badge> : <Badge tone="warn">Not verified</Badge>}</div>
                </Row>
                <Row label="Language" help="The app reloads in the chosen language.">
                  <Segmented options={[{ id: "ar", label: "العربية" }, { id: "en", label: "English" }]} value={getLang()} onChange={(v) => v !== getLang() && setLang(v)} />
                </Row>
                <Row label="Appearance" help="Dark suits field work at dawn and night.">
                  <Segmented options={[{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }]} value={theme === "dark" ? "dark" : "light"} onChange={(v) => v !== theme && toggleTheme()} />
                </Row>
              </div>
              <SaveBar dirty={name.trim() !== savedName && name.trim().length > 0} busy={busy === "profile"} onDiscard={() => setName(savedName)}
                onSave={() => run("profile", async () => { await api("/auth/me", { method: "PATCH", body: { full_name: name.trim() } }); await reload(); }, "Profile saved")}
                note="Language and appearance apply at once." />
            </>
          )}

          {here === "security" && (
            <>
              <div className="set-rows">
                <Row label="Current password">
                  <PasswordInput auto="current-password" value={pw.current} onChange={(v) => setPw({ ...pw, current: v })} />
                </Row>
                <Row label="New password" help="At least 10 characters. Longer, with numbers and symbols, is stronger.">
                  <PasswordInput auto="new-password" value={pw.next} onChange={(v) => setPw({ ...pw, next: v })} />
                  {pw.next && (
                    <div className="set-meter" data-s={st} aria-live="polite">
                      <span className="set-meter-bar"><i /><i /><i /><i /></span>
                      <small>{pw.next.length < 10 ? `${10 - pw.next.length} more characters` : ["Weak", "Weak", "Fair", "Good", "Strong"][st]}</small>
                    </div>
                  )}
                </Row>
                <Row label="Confirm new password">
                  <PasswordInput auto="new-password" value={pw.again} invalid={mismatch} onChange={(v) => setPw({ ...pw, again: v })} />
                  {mismatch && <span className="error-text">The passwords don't match</span>}
                </Row>
              </div>
              <SaveBar label="Change password" dirty={pwReady} busy={busy === "pw"} onDiscard={() => setPw({ current: "", next: "", again: "" })}
                note={pwDirty && !pwReady ? "Fill in all three fields" : "Other devices stay signed in until their session ends."}
                onSave={() => run("pw", async () => { await api("/auth/change-password", { body: { current_password: pw.current, new_password: pw.next } }); setPw({ current: "", next: "", again: "" }); }, "Password changed")} />
              <TwoStep />
              <DeleteAccount />
            </>
          )}

          {here === "notifications" && <Notifications bare />}

          {here === "organization" && org.data && (
            <>
              {!mayOrg && <p className="set-note">Only owners and admins can change the organization.</p>}
              <div className="set-rows">
                <Row label="Name" help="Appears on reports and invoices.">
                  <Input disabled={!mayOrg} value={cur.name ?? ""} maxLength={160} onChange={(e) => setO({ ...o, name: e.target.value })} />
                </Row>
                <Row label="Country" help="Used for the time zone when none is chosen below.">
                  <select className="select" disabled={!mayOrg} value={(cur.country ?? "").toUpperCase()} onChange={(e) => setO({ ...o, country: e.target.value || null })}>
                    <option value="">Not set</option>
                    {countries.map(({ c, n }) => <option key={c} value={c} data-no-i18n>{n}</option>)}
                  </select>
                </Row>
                <Row label="Billing email" help="Invoices and receipts go here.">
                  <Input disabled={!mayOrg} type="email" dir="ltr" value={cur.billing_email ?? ""} onChange={(e) => setO({ ...o, billing_email: e.target.value })} />
                </Row>
                <Row label="Time zone" help="Alerts, the weather brief and reports follow it.">
                  <select className="select" disabled={!mayOrg} value={cur.timezone ?? ""} onChange={(e) => setO({ ...o, timezone: e.target.value || null })}>
                    <option value="">Automatic (from the country)</option>
                    {ZONES.includes(deviceZone) && <option value={deviceZone}>{`This device: ${deviceZone}`}</option>}
                    {ZONES.map((z) => <option key={z} value={z} data-no-i18n>{z}</option>)}
                  </select>
                </Row>
                <Row label="Working hours" help="Machines working outside these hours raise an alert.">
                  <div className="set-hours">
                    <select className="select" disabled={!mayOrg} aria-label="From" value={cur.work_start_h ?? 5} onChange={(e) => setO({ ...o, work_start_h: Number(e.target.value) })}>
                      {HOURS.slice(0, 47).map((h) => <option key={h} value={h}>{hhmm(h)}</option>)}</select>
                    <span aria-hidden>–</span>
                    <select className="select" disabled={!mayOrg} aria-label="To" value={cur.work_end_h ?? 20} onChange={(e) => setO({ ...o, work_end_h: Number(e.target.value) })}>
                      {[...HOURS.slice(1), 24].map((h) => <option key={h} value={h}>{h === 24 ? "24:00" : hhmm(h)}</option>)}</select>
                  </div>
                </Row>
              </div>
              {mayOrg && (
                <SaveBar dirty={orgDirty} busy={busy === "org"} onDiscard={() => setO({})}
                  onSave={() => run("org", async () => {
                    await api("/orgs/current", { method: "PATCH", body: { ...o, country: o.country || undefined, ...(o.timezone === null ? { timezone: "" } : {}), ...(o.billing_email !== undefined ? { billing_email: o.billing_email?.trim() || null } : {}) } });
                    org.reload(); await reload(); setO({});
                  }, "Organization saved")} />
              )}
            </>
          )}

          {here === "reports" && <ReportDelivery bare />}
        </section>
      </div>
    </div>
  );
}
