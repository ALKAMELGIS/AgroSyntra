import { currentLang } from "@/lib/i18n";
import { askConfirm } from "@/design-system/confirm";
import { RefreshCw, Search } from "lucide-react";
import { Fragment, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axis, bar, ChartLegend, ChartTip, cursorBand, cursorLine, Donut, grid, line } from "@/design-system/charts";
import { Alert, Badge, Button, Field, Input, Modal, Select, Skeleton, Spinner, Stat, Switch, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { api, download, type CreditPack, type CreditTxn, type Invoice, type Plan } from "@/lib/api";
import { date, dateShort, ha, money, titleCase } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";

type Page<T> = { total: number; items: T[] };

function usePaged<T>(base: string, extra = "") {
  const [page, setPage] = useState(1);
  const q = useApi<Page<T>>(`${base}?page=${page}&size=25${extra}`);
  const pager = q.data && q.data.total > 25 && (
    <div className="pager">
      <span className="subtle">{(page - 1) * 25 + 1}–{Math.min(page * 25, q.data.total)} of {q.data.total}</span>
      <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Prev</Button>
      <Button size="sm" disabled={page * 25 >= q.data.total} onClick={() => setPage(page + 1)}>Next</Button>
    </div>
  );
  return { ...q, pager, setPage };
}

function Header({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return <PageHeader title={title} sub={sub} actions={children ? <div className="admin-toolbar">{children}</div> : undefined} />;
}

// ------------------------------------------------------------------ overview
type Overview = { users: number; users_30d: number; active_users_30d: number; organizations: number; suspended_organizations: number; fields: number; area_ha: number; mrr_cents: number; revenue_30d_cents: number; open_invoices: number; past_due_subscriptions: number; credits_consumed_30d: number; plan_mix: { plan: string; orgs: number }[] };

export function OverviewPage() {
  const o = useApi<Overview>("/admin/overview");
  const u = useApi<UsageData>("/admin/analytics/usage?days=30");
  if (o.loading) return <Skeleton kind="page" />;
  if (o.error) return <Alert tone="error">{o.error.message}</Alert>;
  const d = o.data!;
  return (
    <div className="page">
      <Header title="Platform overview" sub="All tenants · all platforms" />
      <div className="grid grid-4">
        <Stat label="MRR" value={money(d.mrr_cents)} hint={`${money(d.revenue_30d_cents)} collected in 30 days`} />
        <Stat label="Organizations" value={d.organizations} hint={`${d.suspended_organizations} suspended`} />
        <Stat label="Users" value={d.users} hint={`+${d.users_30d} new · ${d.active_users_30d} active (30d)`} />
        <Stat label="Monitored area" value={ha(d.area_ha, 0)} hint={`${d.fields} fields`} />
        <Stat label="Credits consumed (30d)" value={d.credits_consumed_30d.toLocaleString()} />
        <Stat label="Open invoices" value={d.open_invoices} />
        <Stat label="Past-due subscriptions" value={d.past_due_subscriptions} />
      </div>
      <div className="grid grid-2">
        <div className="card"><h3>Plan mix</h3>
          <Donut data={d.plan_mix.map((p) => ({ ...p, plan: titleCase(p.plan) }))} value="orgs" name="plan" fmt={(v) => String(v)} total={String(d.plan_mix.reduce((s, p) => s + p.orgs, 0))} totalLabel="organisations" height={220} />
        </div>
        <div className="card"><h3>Activity by platform (30d)</h3>
          {u.data && <div style={{ height: 260 }}><ResponsiveContainer><BarChart data={u.data.by_platform} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}><CartesianGrid {...grid} /><XAxis dataKey="platform" {...axis} /><YAxis {...axis} allowDecimals={false} /><Tooltip cursor={cursorBand} content={<ChartTip />} /><Bar dataKey="events" name="Events" fill="var(--viz-1)" {...bar} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ users
type UserRow = { id: string; email: string; full_name: string; is_active: boolean; is_superadmin: boolean; last_login_at: string | null; created_at: string; organizations: number };

export function UsersPage() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const list = usePaged<UserRow>("/admin/users", query ? `&q=${encodeURIComponent(query)}` : "");
  const patch = async (u: UserRow, body: Partial<UserRow>) => {
    try { await api(`/admin/users/${u.id}`, { method: "PATCH", body }); list.reload(); toast("User updated"); } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <div className="page">
      <Header title="Users" sub="Every account across all organizations">
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q); list.setPage(1); }}><Input placeholder="Search email or name" value={q} onChange={(e) => setQ(e.target.value)} /><Button icon={<Search size={15} />} type="submit" /></form>
      </Header>
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>User</th><th>Orgs</th><th>Status</th><th>Last login</th><th>Created</th><th></th></tr></thead>
          <tbody>{list.data?.items.map((u) => (
            <tr key={u.id}>
              <td><b>{u.full_name || "—"}</b><div className="subtle">{u.email}</div></td>
              <td>{u.organizations}</td>
              <td className="row">{u.is_active ? <Badge tone="green">Active</Badge> : <Badge tone="danger">Disabled</Badge>}{u.is_superadmin && <Badge tone="lime">Owner</Badge>}</td>
              <td>{date(u.last_login_at)}</td><td>{date(u.created_at)}</td>
              <td className="row">
                <Button size="sm" onClick={() => patch(u, { is_active: !u.is_active })}>{u.is_active ? "Disable" : "Enable"}</Button>
                <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(`${u.is_superadmin ? "Revoke" : "Grant"} platform-owner access for ${u.email}?`, { danger: u.is_superadmin, confirmLabel: u.is_superadmin ? "Revoke" : "Grant" })) patch(u, { is_superadmin: !u.is_superadmin }); }}>{u.is_superadmin ? "Revoke owner" : "Make owner"}</Button>
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
    </div>
  );
}

// ------------------------------------------------------------------ organizations
type OrgRow = { id: string; name: string; country: string | null; is_suspended: boolean; created_at: string; plan: string | null; subscription_status: string | null; members: number; fields: number; area_ha: number; credits: number };
type OrgDetail = OrgRow & { members_list: { user_id: string; email: string; full_name: string; role: string }[]; invoices: Invoice[]; transactions: CreditTxn[] };

export function OrgsPage() {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const list = usePaged<OrgRow>("/admin/organizations", query ? `&q=${encodeURIComponent(query)}` : "");
  const [sel, setSel] = useState<string | null>(null);
  return (
    <div className="page">
      <Header title="Organizations" sub="Tenants, their plans, usage and members">
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q); list.setPage(1); }}><Input placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} /><Button icon={<Search size={15} />} type="submit" /></form>
      </Header>
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Organization</th><th>Plan</th><th>Members</th><th>Fields</th><th>Area</th><th>Credits</th><th>Created</th></tr></thead>
          <tbody>{list.data?.items.map((o) => (
            <tr key={o.id} style={{ cursor: "pointer" }} onClick={() => setSel(o.id)}>
              <td><b>{o.name}</b> {o.is_suspended && <Badge tone="danger">Suspended</Badge>}<div className="subtle">{o.country ?? ""}</div></td>
              <td><Badge tone="navy">{o.plan}</Badge> {o.subscription_status !== "active" && <Badge tone="warn">{o.subscription_status}</Badge>}</td>
              <td>{o.members}</td><td>{o.fields}</td><td>{ha(o.area_ha, 0)}</td><td className="num">{o.credits.toLocaleString()}</td><td>{date(o.created_at)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
      {sel && <OrgModal id={sel} onClose={() => { setSel(null); list.reload(); }} />}
    </div>
  );
}

function OrgModal({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const d = useApi<OrgDetail>(`/admin/organizations/${id}`);
  const plans = useApi<Plan[]>("/admin/plans");
  const [credits, setCredits] = useState({ amount: "", note: "" });
  const [plan, setPlan] = useState({ plan_code: "", interval: "month", grant_credits: true });
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); d.reload(); } catch (e) { toast(errorMessage(e), true); } };
  if (d.error) return <Modal wide title="Organization" onClose={onClose}><Alert tone="error">{d.error.message}</Alert></Modal>;
  if (!d.data) return <Modal wide title="Organization" onClose={onClose}><Spinner /></Modal>;
  const o = d.data;
  return (
    <Modal wide title={o.name} onClose={onClose}>
      <div className="grid grid-4">
        <Stat label="Plan" value={titleCase(o.plan ?? "—")} hint={o.subscription_status ?? ""} />
        <Stat label="Credits" value={o.credits.toLocaleString()} />
        <Stat label="Fields" value={o.fields} hint={ha(o.area_ha, 0)} />
        <Stat label="Members" value={o.members} />
      </div>
      <div className="row wrap">
        <Button variant={o.is_suspended ? "primary" : "danger"} onClick={async () => (await askConfirm(`${o.is_suspended ? "Reactivate" : "Suspend"} ${o.name}?`, { danger: !o.is_suspended, confirmLabel: o.is_suspended ? "Reactivate" : "Suspend" })) && run(() => api(`/admin/organizations/${id}`, { method: "PATCH", body: { is_suspended: !o.is_suspended } }), o.is_suspended ? "Reactivated" : "Suspended")}>{o.is_suspended ? "Reactivate" : "Suspend organization"}</Button>
      </div>
      <div className="grid grid-2">
        <div className="card-flat col gap-3">
          <h3>Adjust credits</h3>
          <div className="row"><Input type="number" placeholder="+/- amount" value={credits.amount} onChange={(e) => setCredits({ ...credits, amount: e.target.value })} /><Input placeholder="Reason (required)" value={credits.note} onChange={(e) => setCredits({ ...credits, note: e.target.value })} /></div>
          <Button disabled={!credits.amount || credits.note.length < 3} onClick={() => run(() => api(`/admin/organizations/${id}/credits`, { body: { amount: Number(credits.amount), note: credits.note } }), "Credits adjusted").then(() => setCredits({ amount: "", note: "" }))}>Apply</Button>
        </div>
        <div className="card-flat col gap-3">
          <h3>Override plan</h3>
          <div className="row">
            <Select value={plan.plan_code} onChange={(e) => setPlan({ ...plan, plan_code: e.target.value })} options={[{ value: "", label: "Plan…" }, ...(plans.data ?? []).map((p) => ({ value: p.code, label: p.name }))]} />
            <Select value={plan.interval} onChange={(e) => setPlan({ ...plan, interval: e.target.value })} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} />
          </div>
          <label className="row subtle"><input type="checkbox" checked={plan.grant_credits} onChange={(e) => setPlan({ ...plan, grant_credits: e.target.checked })} /> Grant plan credits</label>
          <Button disabled={!plan.plan_code} onClick={() => run(() => api(`/admin/organizations/${id}/subscription`, { body: plan }), "Subscription updated")}>Apply without payment</Button>
        </div>
      </div>
      <h3>Members</h3>
      <div className="table-wrap"><table className="table"><tbody>{o.members_list.map((m) => (
        <tr key={m.user_id}><td>{m.full_name || m.email}<div className="subtle">{m.email}</div></td>
          <td><Select style={{ width: 160 }} value={m.role} onChange={(e) => run(() => api(`/admin/organizations/${id}/members/${m.user_id}`, { method: "PATCH", body: { role: e.target.value } }), "Role updated")} options={["owner", "admin", "agronomist", "operator", "viewer"].map((r) => ({ value: r, label: titleCase(r) }))} /></td></tr>))}</tbody></table></div>
      <h3>Recent credit transactions</h3>
      <div className="table-wrap" style={{ maxHeight: 240, overflowY: "auto" }}><table className="table"><tbody>{o.transactions.map((t) => (
        <tr key={t.id}><td className="subtle">{date(t.created_at)}</td><td><Badge>{t.kind}</Badge></td><td>{t.action ? titleCase(t.action) : t.note}</td><td className="num">{t.amount > 0 ? "+" : ""}{t.amount}</td>
          <td>{t.kind === "charge" && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/admin/credit-transactions/${t.id}/refund`, { method: "POST" }), "Credits refunded")}>Refund</Button>}</td></tr>))}</tbody></table></div>
    </Modal>
  );
}

// ------------------------------------------------------------------ plans & packs
export function PlansPage() {
  const toast = useToast();
  const plans = useApi<Plan[]>("/admin/plans");
  const packs = useApi<CreditPack[]>("/admin/credit-packs");
  const costs = useApi<{ settings: Record<string, any> }>("/admin/settings");
  const [edit, setEdit] = useState<Plan | null>(null);
  const [packEdit, setPackEdit] = useState<Partial<CreditPack> | null>(null);
  const [costDraft, setCostDraft] = useState<Record<string, number> | null>(null);
  const curCosts = costDraft ?? costs.data?.settings.credit_costs ?? {};
  return (
    <div className="page">
      <Header title="Plans & pricing" sub="Changes apply to new purchases and the next renewal" />
      {plans.loading ? <Spinner /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Plan</th><th>Monthly</th><th>Yearly</th><th>Credits/mo</th><th>Limits</th><th>Status</th><th></th></tr></thead>
          <tbody>{plans.data?.map((p) => (
            <tr key={p.id}><td><b>{p.name}</b><div className="subtle mono">{p.code}</div></td><td className="num">{money(p.price_monthly_cents, p.currency)}</td><td className="num">{money(p.price_yearly_cents, p.currency)}</td>
              <td className="num">{p.monthly_credits.toLocaleString()}</td><td className="subtle">{p.limits.max_fields ?? "∞"} fields · {p.limits.max_area_ha ?? "∞"} ha · {p.limits.max_members ?? "∞"} members</td>
              <td>{p.is_active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>} {!p.is_public && <Badge>Hidden</Badge>}</td>
              <td><Button size="sm" onClick={() => setEdit(p)}>Edit</Button></td></tr>))}</tbody>
        </table></div>
      )}
      <div className="grid grid-2">
        <div className="card col gap-3">
          <div className="row between"><h3>Credit packs</h3><Button size="sm" onClick={() => setPackEdit({ name: "", credits: 100, price_cents: 1000, currency: "USD", is_active: true })}>New pack</Button></div>
          {packs.data?.map((k) => <div key={k.id} className="row between"><span><b>{k.name}</b> · {k.credits} credits · {money(k.price_cents, k.currency)} {!k.is_active && <Badge>Inactive</Badge>}</span><Button size="sm" variant="ghost" onClick={() => setPackEdit(k)}>Edit</Button></div>)}
        </div>
        <div className="card col gap-3">
          <h3>Credit cost per action</h3>
          {Object.entries(curCosts).map(([k, v]) => (
            <div key={k} className="row between"><span>{titleCase(k)}</span><Input type="number" min={0} style={{ width: 90 }} value={v as number} onChange={(e) => setCostDraft({ ...curCosts, [k]: Number(e.target.value) })} /></div>
          ))}
          <Button variant="primary" disabled={!costDraft} onClick={async () => { try { await api("/admin/settings/credit_costs", { method: "PUT", body: { value: costDraft } }); toast("Credit costs saved"); setCostDraft(null); costs.reload(); } catch (e) { toast(errorMessage(e), true); } }}>Save costs</Button>
        </div>
      </div>
      {edit && <PlanModal plan={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); plans.reload(); }} />}
      {packEdit && <PackModal pack={packEdit} onClose={() => setPackEdit(null)} onSaved={() => { setPackEdit(null); packs.reload(); }} />}
    </div>
  );
}

function PlanModal({ plan, onClose, onSaved }: { plan: Plan; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ ...plan, limits: JSON.stringify(plan.limits), features: plan.features.join(", ") });
  const save = async () => {
    try {
      const body = { name: f.name, description: f.description, currency: f.currency, price_monthly_cents: Number(f.price_monthly_cents), price_yearly_cents: Number(f.price_yearly_cents),
        monthly_credits: Number(f.monthly_credits), limits: JSON.parse(f.limits), features: f.features.split(",").map((s) => s.trim()).filter(Boolean), is_active: f.is_active, is_public: f.is_public, sort_order: Number(f.sort_order) };
      await api(`/admin/plans/${plan.id}`, { method: "PATCH", body });
      toast("Plan saved"); onSaved();
    } catch (e) { toast(errorMessage(e), true); }
  };
  const s = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal wide title={`Edit ${plan.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid grid-3">
        <Field label="Name"><Input value={f.name} onChange={s("name")} /></Field>
        <Field label="Monthly price (cents)"><Input type="number" value={f.price_monthly_cents} onChange={s("price_monthly_cents")} /></Field>
        <Field label="Yearly price (cents)"><Input type="number" value={f.price_yearly_cents} onChange={s("price_yearly_cents")} /></Field>
        <Field label="Currency"><Input value={f.currency} maxLength={3} onChange={s("currency")} /></Field>
        <Field label="Monthly credits"><Input type="number" value={f.monthly_credits} onChange={s("monthly_credits")} /></Field>
        <Field label="Sort order"><Input type="number" value={f.sort_order} onChange={s("sort_order")} /></Field>
      </div>
      <Field label="Description"><Input value={f.description} onChange={s("description")} /></Field>
      <Field label="Limits (JSON; null = unlimited)"><textarea className="textarea json-edit" value={f.limits} onChange={s("limits")} /></Field>
      <Field label="Features (comma-separated)"><textarea className="textarea" value={f.features} onChange={s("features")} /></Field>
      <div className="row"><label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active</label><label className="row"><input type="checkbox" checked={f.is_public} onChange={(e) => setF({ ...f, is_public: e.target.checked })} /> Public</label></div>
    </Modal>
  );
}

function PackModal({ pack, onClose, onSaved }: { pack: Partial<CreditPack>; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(pack);
  const save = async () => {
    try {
      const body = { name: f.name, credits: Number(f.credits), price_cents: Number(f.price_cents), currency: f.currency, is_active: f.is_active };
      await api(pack.id ? `/admin/credit-packs/${pack.id}` : "/admin/credit-packs", { method: pack.id ? "PUT" : "POST", body });
      onSaved();
    } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <Modal title={pack.id ? "Edit credit pack" : "New credit pack"} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <Field label="Name"><Input value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid grid-3">
        <Field label="Credits"><Input type="number" value={f.credits} onChange={(e) => setF({ ...f, credits: Number(e.target.value) })} /></Field>
        <Field label="Price (cents)"><Input type="number" value={f.price_cents} onChange={(e) => setF({ ...f, price_cents: Number(e.target.value) })} /></Field>
        <Field label="Currency"><Input value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value })} /></Field>
      </div>
      <label className="row"><input type="checkbox" checked={!!f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active</label>
    </Modal>
  );
}

// ------------------------------------------------------------------ subscriptions
type SubRow = { id: string; org_id: string; org_name: string; plan: string; status: string; interval: string; current_period_end: string; auto_renew: boolean; cancel_at_period_end: boolean; payment_method: string };

export function SubscriptionsPage() {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const list = usePaged<SubRow>("/admin/subscriptions", status ? `&status=${status}` : "");
  const renew = async () => {
    try { const s = await api<Record<string, number>>("/admin/billing/run-renewals", { method: "POST" }); toast(`Renewals: ${Object.entries(s).map(([k, v]) => `${k} ${v}`).join(", ")}`); list.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <div className="page">
      <Header title="Subscriptions" sub="Renewals run hourly via `python -m app.cli renew`; you can also trigger them here.">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "All statuses" }, ...["active", "past_due", "cancelled"].map((s) => ({ value: s, label: titleCase(s) }))]} />
        <Button icon={<RefreshCw size={15} />} onClick={renew}>Run renewals now</Button>
      </Header>
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Organization</th><th>Plan</th><th>Status</th><th>Interval</th><th>Period end</th><th>Renewal</th><th>Payment</th></tr></thead>
          <tbody>{list.data?.items.map((s) => (
            <tr key={s.id}><td><b>{s.org_name}</b></td><td><Badge tone="navy">{s.plan}</Badge></td><td><Badge tone={s.status === "active" ? "green" : "warn"}>{s.status}</Badge></td><td>{s.interval}</td><td>{date(s.current_period_end)}</td>
              <td>{s.cancel_at_period_end ? <Badge tone="danger">Cancels</Badge> : s.auto_renew ? "Auto" : "Off"}</td><td>{s.payment_method}</td></tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
    </div>
  );
}

// ------------------------------------------------------------------ invoices
export function InvoicesPage() {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const list = usePaged<Invoice>("/admin/invoices", status ? `&status=${status}` : "");
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [ref, setRef] = useState("");
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); list.reload(); } catch (e) { toast(errorMessage(e), true); } };
  return (
    <div className="page">
      <Header title="Invoices" sub="Mark bank transfers as paid to activate plans or credit packs">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "All" }, ...["open", "paid", "void", "refunded", "partially_refunded"].map((s) => ({ value: s, label: titleCase(s) }))]} />
      </Header>
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Number</th><th>Organization</th><th>Kind</th><th>Total</th><th>Status</th><th>Issued</th><th></th></tr></thead>
          <tbody>{list.data?.items.map((i) => (
            <tr key={i.id}><td className="mono">{i.number}</td><td>{i.org_name}</td><td>{titleCase(i.kind)}</td><td className="num">{money(i.total_cents, i.currency)}</td>
              <td><Badge tone={i.status === "paid" ? "green" : i.status === "open" ? "warn" : undefined}>{i.status}</Badge></td><td>{date(i.created_at)}</td>
              <td className="row">{i.status === "open" && <><Button size="sm" variant="primary" onClick={() => setPaying(i)}>Mark paid</Button><Button size="sm" variant="ghost" onClick={async () => (await askConfirm(`Void ${i.number}?`, { confirmLabel: "Void" })) && act(() => api(`/admin/invoices/${i.id}/void`, { method: "POST" }), "Invoice voided")}>Void</Button></>}</td></tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
      {paying && (
        <Modal title={`Mark ${paying.number} as paid`} onClose={() => setPaying(null)} footer={<><Button onClick={() => setPaying(null)}>Cancel</Button><Button variant="primary" onClick={() => act(() => api(`/admin/invoices/${paying.id}/mark-paid`, { body: { reference: ref } }), "Invoice paid & applied").then(() => { setPaying(null); setRef(""); })}>Confirm payment received</Button></>}>
          <p>{money(paying.total_cents, paying.currency)} from {paying.org_name}. This activates the plan or adds the credits immediately.</p>
          <Field label="Bank reference"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ payments
type PaymentRow = { id: string; org_name: string; invoice_number: string; provider: string; provider_ref: string | null; status: string; amount_cents: number; refunded_cents: number; currency: string; failure_reason: string | null; created_at: string; invoice_id: string };

export function PaymentsPage() {
  const toast = useToast();
  const list = usePaged<PaymentRow>("/admin/payments");
  const [refund, setRefund] = useState<PaymentRow | null>(null);
  const [f, setF] = useState({ amount: "", reason: "" });
  const go = async () => {
    try {
      const r = await api<{ credits_reversed: number }>(`/admin/payments/${refund!.id}/refund`, { body: { amount_cents: f.amount ? Math.round(Number(f.amount) * 100) : null, reason: f.reason } });
      toast(`Refund issued${r.credits_reversed ? ` · ${r.credits_reversed} credits reversed` : ""}`); setRefund(null); setF({ amount: "", reason: "" }); list.reload();
    } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <div className="page">
      <Header title="Payments & refunds" />
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Date</th><th>Organization</th><th>Invoice</th><th>Provider</th><th>Amount</th><th>Refunded</th><th>Status</th><th></th></tr></thead>
          <tbody>{list.data?.items.map((p) => (
            <tr key={p.id}><td>{date(p.created_at)}</td><td>{p.org_name}</td><td className="mono">{p.invoice_number}</td><td>{p.provider}<div className="subtle mono">{p.provider_ref ?? ""}</div></td>
              <td className="num">{money(p.amount_cents, p.currency)}</td><td className="num">{p.refunded_cents ? money(p.refunded_cents, p.currency) : "—"}</td>
              <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "failed" ? "danger" : "warn"}>{p.status}</Badge>{p.failure_reason && <div className="subtle">{p.failure_reason}</div>}</td>
              <td>{(p.status === "succeeded" || p.status === "partially_refunded") && <Button size="sm" onClick={() => setRefund(p)}>Refund</Button>}</td></tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
      {refund && (
        <Modal title={`Refund ${refund.invoice_number}`} onClose={() => setRefund(null)} footer={<><Button onClick={() => setRefund(null)}>Cancel</Button><Button variant="danger" disabled={f.reason.length < 3} onClick={go}>Issue refund</Button></>}>
          <Alert tone="warning">{refund.provider === "stripe" ? "The refund is sent to the customer’s card through Stripe." : "Manual payment: return the money by bank transfer; this records the refund."} Purchased credits are reversed proportionally (up to the current balance).</Alert>
          <Field label={`Amount (${refund.currency}) — blank for the full remaining ${money(refund.amount_cents - refund.refunded_cents, refund.currency)}`}><Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Reason"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ usage
type UsageData = { by_day: { date: string; events: number; credits: number }[]; by_action: { action: string; events: number; credits: number }[]; by_platform: { platform: string; events: number }[]; sessions_by_platform: { platform: string; sessions: number }[]; top_orgs: { org_id: string; name: string; credits: number }[] };

export function UsagePage() {
  const [days, setDays] = useState(30);
  const u = useApi<UsageData>(`/admin/analytics/usage?days=${days}`);
  return (
    <div className="page">
      <Header title="Usage analytics" sub="Metered actions and sessions across Web, Android and iOS">
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} options={[7, 30, 90, 365].map((d) => ({ value: String(d), label: `Last ${d} days` }))} />
      </Header>
      {u.loading ? <Spinner /> : u.data && (
        <>
          <div className="card"><h3>Credits consumed per day</h3>
            <div style={{ height: 260 }}><ResponsiveContainer><LineChart data={u.data.by_day} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}><CartesianGrid {...grid} /><XAxis dataKey="date" tickFormatter={dateShort} {...axis} minTickGap={24} /><YAxis {...axis} /><Tooltip cursor={cursorLine} content={<ChartTip labelFmt={(l) => dateShort(String(l))} />} /><Line dataKey="credits" name="Credits" stroke="var(--viz-1)" {...line} /><Line dataKey="events" name="Events" stroke="var(--viz-2)" {...line} /></LineChart></ResponsiveContainer></div>
            <ChartLegend items={[{ label: "Credits", color: "var(--viz-1)" }, { label: "Events", color: "var(--viz-2)" }]} />
          </div>
          <div className="grid grid-3">
            <div className="card"><h3>By action</h3>{u.data.by_action.map((a) => <div key={a.action} className="row between"><span>{titleCase(a.action)}</span><span className="num">{a.events} · {a.credits} cr</span></div>)}</div>
            <div className="card"><h3>Sign-ins by platform</h3>{u.data.sessions_by_platform.map((a) => <div key={a.platform} className="row between"><span>{titleCase(a.platform)}</span><span className="num">{a.sessions}</span></div>)}</div>
            <div className="card"><h3>Top organizations</h3>{u.data.top_orgs.map((a) => <div key={a.org_id} className="row between"><span className="truncate">{a.name}</span><span className="num">{a.credits} cr</span></div>)}</div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ settings
export function PlatformSettingsPage() {
  const toast = useToast();
  const s = useApi<{ settings: Record<string, any>; roles: Record<string, string[]> }>("/admin/settings");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  if (s.loading) return <Spinner />;
  if (s.error) return <Alert tone="error">{s.error.message}</Alert>;
  const save = async (key: string) => {
    try { await api(`/admin/settings/${key}`, { method: "PUT", body: { value: JSON.parse(drafts[key]) } }); toast(`${key} saved`); setDrafts((d) => { const { [key]: _, ...rest } = d; return rest; }); s.reload(); }
    catch (e) { toast(e instanceof SyntaxError ? "Invalid JSON" : errorMessage(e), true); }
  };
  return (
    <div className="page">
      <Header title="Platform settings" sub="Applies to every tenant. All changes are audited." />
      <EmailServerCard />
      <ImageryCard />
      <WhatsAppCard />
      <JohnDeereCard />
      <AssistantCard />
      <div className="grid grid-2">
        {Object.entries(s.data!.settings).map(([k, v]) => (
          <div key={k} className="card col gap-3">
            <div className="row between"><h3 className="mono">{k}</h3>{drafts[k] !== undefined && <Button size="sm" variant="primary" onClick={() => save(k)}>Save</Button>}</div>
            <textarea className="textarea json-edit" value={drafts[k] ?? JSON.stringify(v, null, 2)} onChange={(e) => setDrafts({ ...drafts, [k]: e.target.value })} />
          </div>
        ))}
      </div>
      <div className="card"><h3>Role permissions (read-only, defined in code)</h3>
        <div className="table-wrap" style={{ marginTop: 12 }}><table className="table"><tbody>{Object.entries(s.data!.roles).map(([r, perms]) => <tr key={r}><td><Badge tone="navy">{r}</Badge></td><td className="subtle mono">{perms.join("  ")}</td></tr>)}</tbody></table></div>
      </div>
    </div>
  );
}

type EmailCfg = { host: string; port: number; user: string; sender: string; tls: boolean; has_password: boolean; active_source: "admin" | "environment" | null };

/** Outgoing e-mail server for scheduled reports and alerts. The password is write-only: it is stored encrypted and never shown again. */
function EmailServerCard() {
  const toast = useToast();
  const cfg = useApi<EmailCfg>("/admin/email");
  const [d, setD] = useState<Partial<EmailCfg> & { password?: string }>({});
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  if (!cfg.data) return null;
  const v = { ...cfg.data, ...d };
  const set = (p: Partial<typeof d>) => setD({ ...d, ...p });
  const save = async () => {
    setBusy("save");
    try { await api("/admin/email", { method: "PUT", body: { ...v, port: Number(v.port) || 587 } }); toast("E-mail server saved"); setD({}); cfg.reload(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const test = async () => {
    setBusy("test");
    try {
      const r = await api<{ ok: boolean; error?: string; to?: string }>("/admin/email/test", { body: { to }, signal: AbortSignal.timeout(60_000) });
      r.ok ? toast(`Test e-mail sent to ${r.to}`) : toast(r.error ?? "Failed", true);
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const src = cfg.data.active_source;
  return (
    <div className="card col gap-3">
      <div className="row between">
        <div><h3>E-mail server (SMTP)</h3><p className="subtle">Used for scheduled reports and alert e-mails.</p></div>
        <Badge tone={src ? "green" : "warn"}>{src === "admin" ? "Active — set here" : src === "environment" ? "Active — from server environment" : "Not set up"}</Badge>
      </div>
      <div className="grid grid-3">
        <Field label="Host"><Input placeholder="smtp.example.com" value={v.host} onChange={(e) => set({ host: e.target.value })} /></Field>
        <Field label="Port"><Input type="number" value={v.port} onChange={(e) => set({ port: Number(e.target.value) })} /></Field>
        <Field label="Sender" hint="e.g. AgroSyntra <reports@your-domain.com>"><Input value={v.sender} onChange={(e) => set({ sender: e.target.value })} /></Field>
        <Field label="User name"><Input autoComplete="off" value={v.user} onChange={(e) => set({ user: e.target.value })} /></Field>
        <Field label="Password" hint={cfg.data.has_password ? "Saved — leave empty to keep it" : undefined}>
          <Input type="password" autoComplete="new-password" placeholder={cfg.data.has_password ? "••••••••" : ""} value={d.password ?? ""} onChange={(e) => set({ password: e.target.value })} /></Field>
        <Field label="Security">
          <select className="select" value={v.tls ? "tls" : "none"} onChange={(e) => set({ tls: e.target.value === "tls" })}>
            <option value="tls">STARTTLS (recommended)</option><option value="none">None</option>
          </select></Field>
      </div>
      <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        <Button variant="primary" loading={busy === "save"} disabled={Object.keys(d).length === 0} onClick={save}>Save</Button>
        <Field label="Send a test to"><Input type="email" placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button loading={busy === "test"} disabled={!src} onClick={test}>Send test e-mail</Button>
      </div>
    </div>
  );
}

type WaCfg = { provider: "" | "meta" | "twilio"; mode: "template" | "text"; meta_phone_number_id: string; twilio_sid: string; twilio_from: string;
  template_ar: string; template_en: string; lang_code_ar: string; lang_code_en: string; has_secret: boolean; configured: boolean };

/** WhatsApp Business for alerts, the weather brief and number verification: Meta Cloud API or Twilio. The token is write-only. */
function WhatsAppCard() {
  const toast = useToast();
  const cfg = useApi<WaCfg>("/admin/whatsapp");
  const [d, setD] = useState<Partial<WaCfg> & { secret?: string }>({});
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  if (!cfg.data) return null;
  const v = { ...cfg.data, ...d };
  const set = (p: Partial<typeof d>) => setD({ ...d, ...p });
  const save = async () => {
    setBusy("save");
    try { await api("/admin/whatsapp", { method: "PUT", body: v }); toast("WhatsApp saved"); setD({}); cfg.reload(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const test = async () => {
    setBusy("test");
    try { const r = await api<{ ok: boolean; error?: string }>("/admin/whatsapp/test", { body: { to, lang: "ar" } }); r.ok ? toast("Test message sent") : toast(r.error ?? "Failed", true); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  return (
    <div className="card col gap-3">
      <div className="row between">
        <div><h3>WhatsApp Business</h3><p className="subtle">Alerts, the daily weather brief and number verification codes. Business-started messages need an approved template with two variables: {"{{1}}"} heading, {"{{2}}"} details.</p></div>
        <Badge tone={cfg.data.configured ? "green" : "warn"}>{cfg.data.configured ? "Connected" : "Not set up"}</Badge>
      </div>
      <div className="grid grid-3">
        <Field label="Provider">
          <select className="select" value={v.provider} onChange={(e) => set({ provider: e.target.value as WaCfg["provider"] })}>
            <option value="">— Off —</option><option value="meta">Meta WhatsApp Cloud API</option><option value="twilio">Twilio</option>
          </select></Field>
        <Field label="Messages">
          <select className="select" value={v.mode} onChange={(e) => set({ mode: e.target.value as WaCfg["mode"] })}>
            <option value="template">Approved template (production)</option><option value="text">Free text (testing / 24-hour window)</option>
          </select></Field>
        {v.provider === "meta" && <Field label="Phone number ID"><Input value={v.meta_phone_number_id} onChange={(e) => set({ meta_phone_number_id: e.target.value })} /></Field>}
        {v.provider === "twilio" && <Field label="Account SID"><Input value={v.twilio_sid} onChange={(e) => set({ twilio_sid: e.target.value })} /></Field>}
        {v.provider === "twilio" && <Field label="WhatsApp sender number"><Input dir="ltr" placeholder="+14155238886" value={v.twilio_from.replace(/^whatsapp:/, "")} onChange={(e) => set({ twilio_from: e.target.value })} /></Field>}
        {v.provider && (
          <Field label={v.provider === "meta" ? "Access token" : "Auth token"} hint={cfg.data.has_secret ? "Saved — leave empty to keep it" : undefined}>
            <Input type="password" autoComplete="new-password" placeholder={cfg.data.has_secret ? "••••••••" : ""} value={d.secret ?? ""} onChange={(e) => set({ secret: e.target.value })} /></Field>
        )}
        {v.provider && v.mode === "template" && <>
          <Field label={v.provider === "meta" ? "Template name (Arabic)" : "Content SID (Arabic)"}><Input value={v.template_ar} onChange={(e) => set({ template_ar: e.target.value })} /></Field>
          <Field label={v.provider === "meta" ? "Template name (English)" : "Content SID (English)"}><Input value={v.template_en} onChange={(e) => set({ template_en: e.target.value })} /></Field>
        </>}
      </div>
      <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        <Button variant="primary" loading={busy === "save"} disabled={Object.keys(d).length === 0} onClick={save}>Save</Button>
        <Field label="Send a test to"><Input dir="ltr" placeholder="+971 50 123 4567" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button loading={busy === "test"} disabled={!cfg.data.configured || !to} onClick={test}>Send test message</Button>
      </div>
    </div>
  );
}

type JdCfg = { client_id: string; environment: "production" | "sandbox"; scopes: string; default_scopes: string; enabled: boolean; has_secret: boolean;
  active_source: "admin" | "environment" | null; redirect_uri: string; configured: boolean };

/** The platform's John Deere application (developer.deere.com). Every organization then connects its own John Deere account in
 *  Integrations with the official sign-in. The client secret is write-only. */
function JohnDeereCard() {
  const toast = useToast();
  const cfg = useApi<JdCfg>("/admin/john-deere");
  const [d, setD] = useState<Partial<JdCfg> & { client_secret?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!cfg.data) return null;
  const v = { ...cfg.data, ...d };
  const set = (p: Partial<typeof d>) => setD({ ...d, ...p });
  const save = async () => {
    setBusy("save");
    try { await api("/admin/john-deere", { method: "PUT", body: d }); toast("John Deere application saved"); setD({}); cfg.reload(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const test = async () => {
    setBusy("test");
    try { const r = await api<{ ok: boolean; error?: string; api_base?: string }>("/admin/john-deere/test", { method: "POST" });
      r.ok ? toast(`John Deere sign-in reachable · ${r.api_base}`) : toast(r.error ?? "Failed", true); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const src = cfg.data.active_source;
  return (
    <div className="card col gap-3">
      <div className="row between">
        <div><h3>John Deere Operations Center</h3><p className="subtle">The application registered on developer.deere.com. Organizations connect their own John Deere accounts in Integrations — they never see these credentials.</p></div>
        <Badge tone={cfg.data.configured ? "green" : "warn"}>{src === "admin" ? "Active — set here" : src === "environment" ? "Active — from server environment" : "Not set up"}</Badge>
      </div>
      <div className="grid grid-3">
        <Field label="Application (client) ID"><Input dir="ltr" autoComplete="off" value={v.client_id} onChange={(e) => set({ client_id: e.target.value })} /></Field>
        <Field label="Client secret" hint={cfg.data.has_secret ? "Saved — leave empty to keep it" : undefined}>
          <Input type="password" autoComplete="new-password" placeholder={cfg.data.has_secret ? "••••••••" : ""} value={d.client_secret ?? ""} onChange={(e) => set({ client_secret: e.target.value })} /></Field>
        <Field label="Environment">
          <select className="select" value={v.environment} onChange={(e) => set({ environment: e.target.value as JdCfg["environment"] })}>
            <option value="production">Production (partnerapi.deere.com)</option><option value="sandbox">Sandbox (sandboxapi.deere.com)</option>
          </select></Field>
        <Field label="Scopes" hint={`Default: ${cfg.data.default_scopes}`}><Input dir="ltr" placeholder={cfg.data.default_scopes} value={v.scopes} onChange={(e) => set({ scopes: e.target.value })} /></Field>
        <Field label="Redirect URI" hint="Add this exact address to the application on developer.deere.com">
          <div className="row" style={{ gap: 6 }}><Input dir="ltr" readOnly value={cfg.data.redirect_uri} onFocus={(e) => e.target.select()} />
            <Button size="sm" onClick={() => { void navigator.clipboard?.writeText(cfg.data!.redirect_uri); toast("Copied"); }}>Copy</Button></div></Field>
        <Field label="Connections"><Switch checked={v.enabled} onChange={(x) => set({ enabled: x })} label={v.enabled ? "Organizations may connect" : "Switched off"} /></Field>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Button variant="primary" loading={busy === "save"} disabled={Object.keys(d).length === 0} onClick={save}>Save</Button>
        <Button loading={busy === "test"} disabled={!src} onClick={test}>Test sign-in server</Button>
      </div>
    </div>
  );
}

type ImgCfg = { provider: "auto" | "sentinel_hub" | "earth_search"; stac_url: string; stac_collection: string; defaults: { stac_url: string; stac_collection: string };
  sentinel_hub: { configured: boolean; instance_id: boolean; base_url: string }; events: { at: number; kind: string; detail: string }[] };
type ImgTest = Record<"earth_search" | "sentinel_hub", { ok: boolean; skipped?: boolean; scenes?: number; latest?: string | null; ms?: number; error?: string }>;

/** Where satellite scenes come from: Sentinel Hub first when configured, the free Earth Search STAC (AWS) always as the backup. */
function ImageryCard() {
  const toast = useToast();
  const cfg = useApi<ImgCfg>("/admin/imagery");
  const [d, setD] = useState<Partial<ImgCfg>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [test, setTest] = useState<ImgTest | null>(null);
  if (!cfg.data) return null;
  const v = { ...cfg.data, ...d };
  const save = async () => {
    setBusy("save");
    try { await api("/admin/imagery", { method: "PUT", body: { provider: v.provider, stac_url: v.stac_url, stac_collection: v.stac_collection } }); toast("Imagery settings saved"); setD({}); cfg.reload(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const runTest = async () => {
    setBusy("test");
    try { setTest(await api<ImgTest>("/admin/imagery/test", { method: "POST" })); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const line = (name: string, r?: ImgTest["earth_search"]) => r && (
    <div className="row between" style={{ gap: 8 }}>
      <span><b>{name}</b> <span className="subtle">{r.ok ? `${r.scenes} scenes in the last 30 days · latest ${r.latest ?? "—"} · ${r.ms} ms` : r.error}</span></span>
      <Badge tone={r.ok ? "green" : r.skipped ? undefined : "danger"}>{r.ok ? "Working" : r.skipped ? "Not set up" : "Failing"}</Badge>
    </div>
  );
  return (
    <div className="card col gap-3">
      <div className="row between">
        <div><h3>Satellite imagery</h3><p className="subtle">Sentinel-2 L2A scenes and pixels. When Sentinel Hub is set up it is used first; if it fails for any reason (credentials, quota, outage), the free Earth Search archive on AWS answers the same request.</p></div>
        <Badge tone={cfg.data.sentinel_hub.configured ? "green" : "navy"}>{cfg.data.sentinel_hub.configured ? "Sentinel Hub + Earth Search" : "Earth Search"}</Badge>
      </div>
      <div className="grid grid-3">
        <Field label="Provider order">
          <select className="select" value={v.provider} onChange={(e) => setD({ ...d, provider: e.target.value as ImgCfg["provider"] })}>
            <option value="auto">Automatic (Sentinel Hub, then Earth Search)</option>
            <option value="sentinel_hub">Sentinel Hub first, Earth Search as backup</option>
            <option value="earth_search">Earth Search only (free, no key)</option>
          </select></Field>
        <Field label="STAC catalogue" hint={`Empty = ${cfg.data.defaults.stac_url}`}><Input dir="ltr" placeholder={cfg.data.defaults.stac_url} value={v.stac_url} onChange={(e) => setD({ ...d, stac_url: e.target.value })} /></Field>
        <Field label="Collection" hint={`Empty = ${cfg.data.defaults.stac_collection}`}><Input dir="ltr" placeholder={cfg.data.defaults.stac_collection} value={v.stac_collection} onChange={(e) => setD({ ...d, stac_collection: e.target.value })} /></Field>
      </div>
      <p className="subtle">Sentinel Hub: {cfg.data.sentinel_hub.configured ? `connected (${cfg.data.sentinel_hub.base_url})` : "not set up (SENTINEL_HUB_CLIENT_ID / SECRET in Backend\\.env)"} · map layers (Instance ID): {cfg.data.sentinel_hub.instance_id ? "set" : "not set"}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <Button variant="primary" loading={busy === "save"} disabled={Object.keys(d).length === 0} onClick={save}>Save</Button>
        <Button loading={busy === "test"} onClick={runTest}>Test both providers</Button>
      </div>
      {test && <div className="col gap-2">{line("Earth Search (AWS)", test.earth_search)}{line("Sentinel Hub", test.sentinel_hub)}</div>}
      {cfg.data.events.length > 0 && (
        <details><summary className="subtle">Recent fallbacks ({cfg.data.events.length})</summary>
          <ul className="subtle" style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>{cfg.data.events.slice(0, 8).map((e, i) => <li key={i}>{new Date(e.at * 1000).toLocaleString()} · {e.detail}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

type Prov = "anthropic" | "gemini";
type AsstCfg = { provider: "" | Prov; model: string; has_secret: boolean; configured: boolean; chain: Prov[];
  providers: Record<Prov, { has_secret: boolean; model: string; label: string }> };
type KeyTest = { ok: boolean; ms: number; models: string[] };
const PROV_TEXT: Record<"" | Prov, [string, string]> = {
  "": ["Built-in only", "No key: answers straight from the farm data"],
  anthropic: ["Claude", "Anthropic"],
  gemini: ["Gemini", "Google AI Studio"],
};
const KEY_HINT: Record<Prov, string> = { anthropic: "sk-ant-…", gemini: "Gemini API key" };

/** The farm assistant's language model: Claude or Gemini (same tools, same answer card, same number check), with the
 * other provider and then the built-in advisor behind it. Keys are write-only; "Test" checks a key and lists its models. */
function AssistantCard() {
  const toast = useToast();
  const cfg = useApi<AsstCfg>("/admin/assistant");
  const [prov, setProv] = useState<"" | Prov | null>(null);
  const [secret, setSecret] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [test, setTest] = useState<KeyTest | { error: string } | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "test">("");
  if (!cfg.data) return null;
  const c = cfg.data;
  const p = prov ?? c.provider;
  const info = p ? c.providers[p] : null;
  const m = model ?? info?.model ?? "";
  const dirty = prov !== null && prov !== c.provider || secret !== "" || (model !== null && model !== info?.model);
  const pick = (x: "" | Prov) => { setProv(x); setSecret(""); setModel(null); setTest(null); };
  const save = async () => {
    setBusy("save");
    try {
      await api("/admin/assistant", { method: "PUT", body: { provider: p, ...(p ? { model: m } : {}), ...(secret ? { secret } : {}) } });
      toast("Assistant saved"); setProv(null); setSecret(""); setModel(null); cfg.reload();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(""); }
  };
  const check = async () => {
    if (!p) return;
    setBusy("test"); setTest(null);
    try { setTest(await api<KeyTest>("/admin/assistant/test", { method: "POST", body: { provider: p, ...(secret ? { secret } : {}) } })); }
    catch (e) { setTest({ error: errorMessage(e) }); } finally { setBusy(""); }
  };
  const removeKey = async (x: Prov) => {
    try { await api("/admin/assistant", { method: "PUT", body: { provider: c.provider === x ? "" : c.provider, remove_key: x } }); toast("Key removed"); cfg.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const order: ("" | Prov)[] = [...c.chain, ""];
  return (
    <div className="card col gap-3 asst-admin">
      <div className="row between wrap gap-2">
        <div><h3>AI assistant</h3><p className="subtle">Answers farmers' questions from their own fields, water balance and weather. Every model uses the same data tools and the same number check.</p></div>
        <Badge tone={c.configured ? "green" : "navy"}>{c.configured ? `${c.providers[c.chain[0]].label} connected` : "Built-in advisor"}</Badge>
      </div>
      <div className="aa-provs" role="radiogroup" aria-label="Provider">
        {(["", "anthropic", "gemini"] as const).map((x) => (
          <button key={x || "builtin"} type="button" role="radio" aria-checked={p === x} className={`aa-prov${p === x ? " on" : ""}`} onClick={() => pick(x)}>
            <b>{PROV_TEXT[x][0]}</b><span>{PROV_TEXT[x][1]}</span>
            {x && c.providers[x].has_secret && <small className="aa-saved">Key saved</small>}
          </button>
        ))}
      </div>
      {p && info && (
        <>
          <div className="grid grid-2">
            <Field label={`${info.label} API key`} hint={info.has_secret ? "Saved — leave empty to keep it" : undefined}>
              <Input type="password" autoComplete="new-password" dir="ltr" placeholder={info.has_secret ? "••••••••" : KEY_HINT[p]} value={secret} onChange={(e) => { setSecret(e.target.value); setTest(null); }} /></Field>
            <Field label="Model" hint={test && "models" in test ? "From this key's list" : "Test the key to list its models"}>
              <Input dir="ltr" list="aa-models" value={m} onChange={(e) => setModel(e.target.value)} />
              <datalist id="aa-models">{(test && "models" in test ? test.models : []).map((x) => <option key={x} value={x} />)}</datalist></Field>
          </div>
          <div className="row wrap gap-2">
            <Button loading={busy === "test"} disabled={!secret && !info.has_secret} onClick={check}>Test the key and list models</Button>
            {test && "ok" in test && <span className="aa-ok" role="status" data-no-i18n>{currentLang() === "ar"
              ? `المفتاح يعمل · ${(test.ms / 1000).toFixed(1)} ث · ${test.models.length} نماذج`
              : `The key works · ${(test.ms / 1000).toFixed(1)} s · ${test.models.length} models`}</span>}
            {test && "error" in test && <span className="aa-err" role="alert">{test.error}</span>}
            {info.has_secret && <Button variant="ghost" onClick={() => removeKey(p)}>Remove this key</Button>}
          </div>
          {test && "models" in test && test.models.length > 0 && (
            <div className="aa-models">{test.models.slice(0, 12).map((x) => (
              <button key={x} type="button" className={`aa-model${x === m ? " on" : ""}`} dir="ltr" onClick={() => setModel(x)}>{x}</button>))}</div>
          )}
          {p === "gemini" && <p className="aa-note">A free Gemini key may let Google use the requests to improve its products. For customers' farm data use a key whose project has billing on.</p>}
        </>
      )}
      <div className="aa-order">
        <span className="subtle">When a provider fails</span>
        <ol>{order.map((x, i) => <li key={x || "builtin"}><b>{i + 1}</b>{x ? c.providers[x].label : "Built-in advisor"}<small>{i === 0 && x ? "primary" : x ? "backup" : "always"}</small></li>)}</ol>
      </div>
      <div className="row"><Button variant="primary" loading={busy === "save"} disabled={!dirty} onClick={save}>Save</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------ audit
type AuditRow = { id: string; action: string; actor: string | null; org_id: string | null; target_type: string | null; target_id: string | null; data: any; ip: string | null; created_at: string };

export function AuditPage() {
  const [action, setAction] = useState("");
  const [q, setQ] = useState("");
  const list = usePaged<AuditRow>("/admin/audit", q ? `&action=${encodeURIComponent(q)}` : "");
  return (
    <div className="page">
      <Header title="Audit log">
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQ(action); list.setPage(1); }}><Input placeholder="Action prefix, e.g. admin." value={action} onChange={(e) => setAction(e.target.value)} /><Button icon={<Search size={15} />} type="submit" /></form>
        <Button onClick={() => download("/admin/audit?size=200", "audit.json")}>Export page</Button>
      </Header>
      {list.loading ? <Skeleton /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Target</th><th>Data</th><th>IP</th></tr></thead>
          <tbody>{list.data?.items.map((a) => (
            <tr key={a.id}><td className="subtle">{new Date(a.created_at).toLocaleString()}</td><td className="mono">{a.action}</td><td>{a.actor ?? "system"}</td><td className="subtle">{a.target_type ? `${a.target_type}:${a.target_id?.slice(0, 8)}` : "—"}</td>
              <td className="mono subtle" style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{JSON.stringify(a.data)}</td><td className="subtle">{a.ip ?? ""}</td></tr>))}</tbody>
        </table></div>
      )}
      {list.pager}
    </div>
  );
}

// ------------------------------------------------------------------ errors
type ErrorRow = { id: string; source: "server" | "browser"; kind: string; message: string; detail: string | null; where: string | null; ref: string | null;
  release: string | null; count: number; first_at: string; last_at: string };

/** Unexpected errors of the last 30 days, from the API and from users' browsers; the same error within a day is one row. */
export function ErrorsPage() {
  const [source, setSource] = useState<"" | "server" | "browser">("");
  const [open, setOpen] = useState<string | null>(null);
  const list = usePaged<ErrorRow>("/admin/errors", source ? `&source=${source}` : "");
  return (
    <div className="page">
      <Header title="Errors">
        <div className="row">
          {(["", "server", "browser"] as const).map((s) => (
            <Button key={s || "all"} variant={source === s ? "primary" : "secondary"} onClick={() => { setSource(s); list.setPage(1); }}>{s === "" ? "All" : s === "server" ? "API" : "Browsers"}</Button>
          ))}
        </div>
      </Header>
      <p className="subtle" style={{ margin: "0 0 12px" }}>Unexpected errors of the last 30 days. Set SENTRY_DSN to also receive them in Sentry with alerts.</p>
      {list.loading ? <Skeleton /> : !list.data?.items.length ? <p className="subtle">No errors recorded.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Last seen</th><th>Where</th><th>Error</th><th>Times</th><th>Ref</th></tr></thead>
          <tbody>{list.data.items.map((e) => (
            <Fragment key={e.id}>
              <tr onClick={() => setOpen(open === e.id ? null : e.id)} style={{ cursor: "pointer" }} aria-expanded={open === e.id}>
                <td className="subtle">{new Date(e.last_at).toLocaleString()}</td>
                <td><span className={`badge ${e.source === "server" ? "badge-danger" : "badge-warn"}`}>{e.source === "server" ? "API" : "Browser"}</span> <span className="mono subtle">{e.where ?? ""}</span></td>
                <td style={{ maxWidth: 420 }}><b className="mono">{e.kind}</b> <span className="subtle">{e.message.slice(0, 160)}</span></td>
                <td className="mono">{e.count}</td>
                <td className="mono subtle">{e.ref ?? ""}</td>
              </tr>
              {open === e.id && e.detail && <tr><td colSpan={5}><pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12, maxHeight: 360, overflow: "auto", margin: 0 }}>{e.detail}</pre></td></tr>}
            </Fragment>
          ))}</tbody>
        </table></div>
      )}
      {list.pager}
    </div>
  );
}
