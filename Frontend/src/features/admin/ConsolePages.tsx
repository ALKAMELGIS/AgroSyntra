import { AlertTriangle, Ban, CalendarPlus, Coins, Download, KeyRound, LogIn, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { askConfirm } from "@/design-system/confirm";
import { Alert, Skeleton, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { api, download } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateTime, ha, money, relTime } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

type Attention = { level: "bad" | "warn" | "info"; org_id: string; org: string; kind: "payment_failed" | "trial_ending" | "near_limit" | "deleting"; action: string; days?: number; fields?: number; pct?: number; date?: string };
type Console = { mrr_cents: number; paying: number; trials: number; trials_ending_7d: number; past_due: number; at_risk_cents: number; signups: number; signups_verified: number; signups_per_day: { day: string; signups: number }[]; attention: Attention[] };
type Row = { id: string; name: string; country: string | null; owner_email: string | null; owner_name: string | null; plan: string | null; plan_name: string | null; status: string; period_end: string | null; trial_days_left: number | null; members: number; fields: number; area_ha: number; last_active: string | null; created_at: string; delete_after: string | null };
type Detail = Row & { crops: string[]; usage: { key: string; used: number; limit: number | null; unit?: string }[]; members_list: { user_id: string; email: string; full_name: string; role: string; last_login_at: string | null; two_factor: boolean }[]; open_invoices: number; history: { at: string; action: string; data: Record<string, unknown> }[] };

const STATUS: Record<string, [string, string]> = {
  trialing: ["Trial", "warn"], active: ["Active", "ok"], past_due: ["Payment failed", "bad"], suspended: ["Suspended", "off"], deleting: ["Deleting", "off"], none: ["No plan", "off"],
};
function StatusPill({ r }: { r: Pick<Row, "status" | "trial_days_left"> }) {
  const [label, tone] = STATUS[r.status] ?? [r.status, "off"];
  return <span className={`cs-pill ${tone}`}>{r.status === "trialing" && r.trial_days_left != null ? `Trial · ${r.trial_days_left} d left` : label}</span>;
}

function attentionText(a: Attention): [string, string] {
  switch (a.kind) {
    case "payment_failed": return [`${a.org}: payment failed${a.days ? ` ${a.days} d ago` : ""}`, "Open"];
    case "trial_ending": return [`${a.org}: trial ends ${a.days ? `in ${a.days} d` : "today"} · ${a.fields ?? 0} fields drawn`, "Extend 7 days"];
    case "near_limit": return [`${a.org}: ${a.pct}% of its area limit`, "Change plan"];
    default: return [`${a.org}: deleted on ${date(a.date)}`, "Restore"];
  }
}

/** The owner console's first page: business figures, sign-ups, what needs you today. */
export function ConsoleOverview() {
  const [days, setDays] = useState(30);
  const c = useApi<Console>(`/admin/console?days=${days}`);
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const { me } = useAuth();
  const owner = !!me?.user.is_superadmin;
  if (c.loading && !c.data) return <Skeleton kind="page" />;
  if (c.error) return <Alert tone="error">{c.error.message}</Alert>;
  const d = c.data!;
  const max = Math.max(1, ...d.signups_per_day.map((x) => x.signups));
  const act = async (a: Attention) => {
    if (a.kind === "trial_ending" && owner) {
      try { await api(`/admin/accounts/${a.org_id}/extend-trial`, { body: { days: 7 } }); toast(`${a.org}: trial extended by 7 days`); c.reload(); } catch (e) { toast(errorMessage(e), true); }
    } else if (a.kind === "deleting" && owner) {
      try { await api(`/admin/accounts/${a.org_id}/restore`, { method: "POST" }); toast(`${a.org} restored`); c.reload(); } catch (e) { toast(errorMessage(e), true); }
    } else setOpen(a.org_id);
  };
  return (
    <div className="page cs">
      <PageHeader title="Overview" sub="How the business is doing, and who needs you today" actions={
        <div className="cs-seg" role="group" aria-label="Period">{[7, 30, 365].map((n) => <button key={n} type="button" className={days === n ? "on" : ""} aria-pressed={days === n} onClick={() => setDays(n)}>{n === 365 ? "12 m" : `${n} d`}</button>)}</div>} />
      <div className="cs-kpis">
        <div className="cs-kpi"><small>Monthly revenue</small><b>{money(d.mrr_cents)}</b><span>from {d.paying} paying farm{d.paying === 1 ? "" : "s"}</span></div>
        <div className="cs-kpi"><small>Paying farms</small><b>{d.paying}</b><span>{d.past_due ? `${d.past_due} with a failed payment` : "all paid up"}</span></div>
        <div className="cs-kpi"><small>On trial</small><b>{d.trials}</b><span>{d.trials_ending_7d} end this week</span></div>
        <div className="cs-kpi"><small>Failed payments</small><b>{d.past_due}</b><span>{money(d.at_risk_cents)} a month at risk</span></div>
        <div className="cs-kpi"><small>Sign-ups, {days === 365 ? "12 months" : `${days} days`}</small><b>{d.signups}</b><span>{d.signups_verified} verified</span></div>
      </div>
      <div className="cs-mid">
        <section className="card"><h3>Sign-ups per day, last 14 days</h3>
          <div className="cs-bars" role="img" aria-label={`Sign-ups per day: ${d.signups_per_day.map((x) => x.signups).join(", ")}`}>
            {d.signups_per_day.map((x, i) => <span key={x.day} title={`${date(x.day)}: ${x.signups}`} className={i === 13 ? "today" : ""} style={{ height: `${Math.max(3, (x.signups / max) * 100)}%` }} />)}
          </div>
          <div className="cs-bars-x subtle"><span>{date(d.signups_per_day[0]?.day)}</span><span>Today</span></div>
        </section>
        <section className="card"><h3>Needs you today</h3>
          {d.attention.length === 0 ? <p className="subtle" style={{ margin: "12px 0 0" }}>Nothing waiting. Every farm is paid up and no trial ends in the next 3 days.</p> :
            <ul className="cs-att">{d.attention.map((a, i) => { const [t, b] = attentionText(a); return (
              <li key={i} className={a.level}><i aria-hidden /><span>{t}</span><button type="button" onClick={() => void act(a)}>{owner || a.kind === "payment_failed" ? b : "Open"}</button></li>); })}</ul>}
        </section>
      </div>
      <AccountsTable onOpen={setOpen} compact />
      {open && <AccountDrawer id={open} onClose={() => { setOpen(null); c.reload(); }} />}
    </div>
  );
}

export function AccountsPage() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="page cs">
      <PageHeader title="Accounts" sub="Every farm on the platform. A row opens everything about it." />
      <AccountsTable onOpen={setOpen} />
      {open && <AccountDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const FILTERS: [string, string][] = [["", "All"], ["trialing", "On trial"], ["active", "Active"], ["past_due", "Payment failed"], ["inactive", "Inactive 30 d"], ["suspended", "Suspended"], ["deleting", "Deleting"]];

function AccountsTable({ onOpen, compact }: { onOpen: (id: string) => void; compact?: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const rows = useApi<{ total: number; items: Row[] }>(`/admin/accounts?size=${compact ? 12 : 200}&q=${encodeURIComponent(q.trim())}&status=${status}`);
  return (
    <section className="card cs-table">
      <div className="cs-table-head">
        <h3>Accounts{rows.data ? <span className="subtle"> · {rows.data.total}</span> : null}</h3>
        <label className="cs-search"><Search size={15} aria-hidden /><input placeholder="Search a farm, a person or an e-mail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search accounts" /></label>
      </div>
      <div className="cs-filters" role="group" aria-label="Filter">{FILTERS.map(([k, l]) => <button key={k || "all"} type="button" className={status === k ? "on" : ""} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>)}</div>
      {rows.error ? <Alert tone="error">{rows.error.message}</Alert> : (
        <div className="table-wrap"><table className="table cs-rows">
          <thead><tr><th>Farm</th><th>Plan</th><th>Status</th><th>Size</th><th>Members</th><th>Last active</th></tr></thead>
          <tbody>{(rows.data?.items ?? []).map((r) => (
            <tr key={r.id} tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.id); }}>
              <td><b>{r.name}</b><div className="subtle">{r.owner_email ?? "—"}</div></td>
              <td>{r.plan_name ?? "—"}</td>
              <td><StatusPill r={r} /></td>
              <td>{ha(r.area_ha, 0)} · {r.fields} fields</td>
              <td>{r.members}</td>
              <td>{r.last_active ? relTime(r.last_active) : "never"}</td>
            </tr>))}
            {rows.data && rows.data.items.length === 0 && <tr><td colSpan={6} className="subtle">No account matches.</td></tr>}
          </tbody>
        </table></div>
      )}
    </section>
  );
}

const ACTION_TEXT: Record<string, string> = {
  "user.registered": "Signed up", "user.login": "Signed in", "trial.ended": "Trial ended: moved to the free plan", "admin.trial_extended": "Trial extended",
  "support.signed_in_as": "Support signed in as the owner", "support.password_reset_sent": "Password reset e-mail sent", "org.deletion_scheduled": "Deletion scheduled",
  "org.deletion_cancelled": "Deletion cancelled", "admin.subscription_set": "Plan set by the platform", "email.trial": "Trial reminder e-mailed", "email.dunning": "Payment reminder e-mailed",
  "org.updated": "Farm details changed", "admin.org_updated": "Changed by the platform", "subscription.downgraded_unpaid": "Moved to free: unpaid",
};

/** Everything about one farm and every action on it. */
export function AccountDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useApi<Detail>(`/admin/accounts/${id}`);
  const toast = useToast();
  const nav = useNavigate();
  const { me, signInAs } = useAuth();
  const owner = !!me?.user.is_superadmin;
  const [busy, setBusy] = useState("");
  const run = async (key: string, f: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await f(); toast(done); d.reload(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(""); }
  };
  const x = d.data;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const plans = useApi<{ code: string; name: string }[]>(owner ? "/admin/plans" : null);
  return (
    <div className="cs-drawer-wrap" onClick={onClose}>
      <aside className="cs-drawer" role="dialog" aria-modal="true" aria-label={x?.name ?? "Account"} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="cs-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        {!x ? (d.error ? <Alert tone="error">{d.error.message}</Alert> : <Skeleton kind="page" />) : (<>
          <header className="cs-dh"><span className="cs-av" aria-hidden>{x.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
            <div><h2>{x.name}</h2><p className="subtle">{x.owner_name || x.owner_email} · {x.owner_email} · {x.country ?? "—"} · since {date(x.created_at)}</p></div></header>
          <div className="cs-line"><StatusPill r={x} /><span>{x.plan_name}</span>{x.period_end && <span className="subtle">{x.status === "trialing" ? "ends" : "renews"} {date(x.period_end)}</span>}{x.crops.length > 0 && <span className="subtle">{x.crops.join(", ")}</span>}</div>
          {x.status === "past_due" && <Alert tone="warning"><AlertTriangle size={15} aria-hidden /> {x.open_invoices} open invoice{x.open_invoices === 1 ? "" : "s"}: the owners are reminded on days 1, 3 and 7.</Alert>}
          {x.delete_after && <Alert tone="warning">Will be deleted with all its data on {date(x.delete_after)}.</Alert>}
          <section className="card"><h3>Usage against the plan</h3>
            {x.usage.map((u) => {
              const label = { area: "Area", fields: "Fields", members: "Members", credits: "AI credits" }[u.key] ?? u.key;
              const val = u.key === "area" ? ha(u.used, 0) : u.key === "credits" ? `${u.used.toLocaleString()} left` : String(u.used);
              const pct = u.limit ? Math.min(100, (100 * u.used) / u.limit) : null;
              return (<div key={u.key} className="cs-meter"><div><span className="subtle">{label}</span><span>{val}{u.limit ? ` / ${u.key === "area" ? ha(u.limit, 0) : u.limit}` : u.key === "credits" ? "" : " · no limit"}</span></div>
                {pct != null && <div className="cs-track"><i style={{ width: `${pct}%` }} className={pct >= 90 ? "hot" : ""} /></div>}</div>);
            })}
          </section>
          <section className="card"><h3>Actions</h3>
            <div className="cs-acts">
              {owner && <label className="cs-act cs-plan"><Coins size={16} aria-hidden /><span>Change plan</span>
                <select aria-label="Plan" value="" onChange={(e) => { const code = e.target.value; if (code) void run("plan", () => api(`/admin/organizations/${id}/subscription`, { body: { plan_code: code, interval: "month", grant_credits: true } }), `Plan set to ${code}`); }}>
                  <option value="">Choose…</option>{(plans.data ?? []).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select></label>}
              {owner && <button type="button" className="cs-act" disabled={!!busy} onClick={() => void run("trial", () => api(`/admin/accounts/${id}/extend-trial`, { body: { days: 7 } }), "Trial extended by 7 days")}><CalendarPlus size={16} aria-hidden /><span>Extend trial 7 days</span></button>}
              {owner && <button type="button" className="cs-act" disabled={!!busy} onClick={async () => {
                const n = Number(window.prompt("Credits to add (a negative number removes)", "500"));
                if (n) await run("credits", () => api(`/admin/organizations/${id}/credits`, { body: { amount: n, note: "Added by the platform owner" } }), `${n} credits added`);
              }}><Coins size={16} aria-hidden /><span>Add credits</span></button>}
              <button type="button" className="cs-act" disabled={!!busy} onClick={async () => {
                if (!(await askConfirm("For 30 minutes. It is recorded, and the owner gets an e-mail saying support opened the account.", { title: `Sign in as ${x.owner_email}?`, confirmLabel: "Sign in as owner", danger: false }))) return;
                try { const t = await api<{ access_token: string; refresh_token: string }>(`/admin/accounts/${id}/impersonate`, { method: "POST" }); await signInAs(t, `${x.name} (${x.owner_email})`); nav("/dashboard"); }
                catch (e) { toast(errorMessage(e), true); }
              }}><LogIn size={16} aria-hidden /><span>Sign in as owner<small>Recorded · 30 min · owner told</small></span></button>
              <button type="button" className="cs-act" disabled={!!busy} onClick={() => void run("reset", () => api(`/admin/accounts/${id}/reset-password`, { method: "POST" }), "Password reset e-mail sent to the owners")}><KeyRound size={16} aria-hidden /><span>Send password reset</span></button>
              {owner && <button type="button" className="cs-act" disabled={!!busy} onClick={() => void download(`/admin/accounts/${id}/export.geojson`, `${x.name} fields.geojson`).catch((e) => toast(errorMessage(e), true))}><Download size={16} aria-hidden /><span>Export data</span></button>}
              {owner && x.status !== "deleting" && <button type="button" className="cs-act danger" disabled={!!busy} onClick={async () => {
                const on = x.status === "suspended";
                if (!on && !(await askConfirm("Its people cannot sign in to it. Nothing is deleted; you can lift it any time.", { title: `Suspend ${x.name}?`, confirmLabel: "Suspend" }))) return;
                await run("susp", () => api(`/admin/organizations/${id}`, { method: "PATCH", body: { is_suspended: !on } }), on ? "Suspension lifted" : "Suspended");
              }}><Ban size={16} aria-hidden /><span>{x.status === "suspended" ? "Lift suspension" : "Suspend"}<small>Keeps the data, stops sign-in</small></span></button>}
              {owner && (x.status === "deleting"
                ? <button type="button" className="cs-act" disabled={!!busy} onClick={() => void run("restore", () => api(`/admin/accounts/${id}/restore`, { method: "POST" }), "Deletion cancelled")}><RotateCcw size={16} aria-hidden /><span>Cancel deletion</span></button>
                : <button type="button" className="cs-act danger" disabled={!!busy} onClick={async () => {
                  if (!(await askConfirm("The farm stops at once and everything in it is removed after 30 days. Until then you can cancel.", { title: `Delete ${x.name}?`, confirmLabel: "Delete in 30 days" }))) return;
                  await run("del", () => api(`/admin/accounts/${id}/delete`, { method: "POST" }), "Deletion scheduled in 30 days");
                }}><Trash2 size={16} aria-hidden /><span>Delete account<small>30-day grace, then gone</small></span></button>)}
            </div>
          </section>
          <section className="card"><h3>People</h3>
            <ul className="cs-people">{x.members_list.map((m) => <li key={m.user_id}><span><b>{m.full_name || m.email}</b><small className="subtle">{m.email}</small></span><span className="subtle">{m.role}{m.two_factor ? " · 2-step" : ""}</span><span className="subtle">{m.last_login_at ? relTime(m.last_login_at) : "never"}</span></li>)}</ul>
          </section>
          <section className="card"><h3>History</h3>
            <ul className="cs-hist">{x.history.map((h, i) => <li key={i}><time className="subtle">{dateTime(h.at)}</time><span>{ACTION_TEXT[h.action] ?? h.action}</span></li>)}</ul>
          </section>
        </>)}
      </aside>
    </div>
  );
}
