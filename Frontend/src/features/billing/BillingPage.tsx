import { askConfirm } from "@/design-system/confirm";
import { Check, Coins, CreditCard, Download, Landmark } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert, Badge, Button, Empty, Modal, Segmented, Skeleton, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { inStoreApp } from "@/lib/storeApp";
import { currentLang } from "@/lib/i18n";
import { api, download, type CreditPack, type CreditTxn, type Invoice, type Plan, type Subscription } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, money, titleCase } from "@/lib/format";
import { errorMessage, useApi, useRun } from "@/lib/hooks";

type Overview = { subscription: Subscription | null; plan: Plan; pending_plan: Plan | null; wallet: { balance: number }; card_payments_enabled: boolean; bank_transfer: { name: string; address: string; tax_id: string; email: string } };

const FEATURE_LABELS: Record<string, string> = {
  fields: "Field management", ndvi: "NDVI monitoring", ndmi: "NDMI moisture", ndwi: "NDWI water", timeseries: "Time series", mapswipe: "MapSwipe compare",
  zones: "Productivity zones", prescriptions: "Prescription maps", sampling: "Soil sampling", trials: "Field trials", weather: "Weather", notes: "Scouting notes",
  operations: "Operations", reports: "PDF reports", advanced_indices: "Advanced indices", insights: "Decision support", api: "API access", priority_support: "Priority support",
};

export default function BillingPage() {
  const { can, reload: reloadMe } = useAuth();
  const toast = useToast();
  const run = useRun();
  const [params] = useSearchParams();
  const ov = useApi<Overview>("/billing");
  const plans = useApi<Plan[]>("/plans");
  const packs = useApi<CreditPack[]>("/credit-packs");
  const costs = useApi<Record<string, number>>("/credit-costs");
  const invoices = useApi<Invoice[]>("/billing/invoices");
  const ledger = useApi<CreditTxn[]>("/billing/credits/transactions?limit=50");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [pay, setPay] = useState<{ kind: "plan"; plan: Plan } | { kind: "pack"; pack: CreditPack } | null>(null);
  const [manualInvoice, setManualInvoice] = useState<Invoice | null>(null);

  useEffect(() => {
    const c = params.get("checkout");
    if (c === "success") { toast("Payment received — your account updates as soon as the payment is confirmed."); void reloadMe(); }
    if (c === "cancelled") toast("Checkout cancelled", true);
  }, [params, toast, reloadMe]);

  const reloadAll = () => { ov.reload(); invoices.reload(); ledger.reload(); void reloadMe(); }; // reloadMe: the plan's features unlock at once
  const checkout = async (method: "stripe" | "manual") => {
    if (!pay) return;
    try {
      const res = pay.kind === "plan"
        ? await api<{ status: string; checkout_url: string | null; invoice: Invoice | null }>("/billing/change-plan", { body: { plan_code: pay.plan.code, interval, method } })
        : await api<{ checkout_url: string | null; invoice: Invoice }>(`/billing/credit-packs/${pay.pack.id}/buy`, { body: { method } });
      setPay(null);
      if (res.checkout_url) { window.location.href = res.checkout_url; return; }
      if (res.invoice) setManualInvoice(res.invoice);
      else toast("Plan changed");
      reloadAll();
    } catch (e) { toast(errorMessage(e), true); }
  };

  if (ov.loading || plans.loading) return <Skeleton kind="page" />;
  if (ov.error) return <Alert tone="error">{ov.error.message}</Alert>;
  if (plans.error) return <Alert tone="error">{plans.error.message}</Alert>;
  const o = ov.data!;
  const sub = o.subscription;
  const store = inStoreApp(); // App Store / Google Play: no selling with another payment system, no links out to buy
  return (
    <div className="page">
      <PageHeader title="Billing & credits" icon={<CreditCard size={22} />} sub="Your plan, credit balance and invoices" />
      {sub?.status === "trialing" && (() => {
        const left = Math.max(0, Math.ceil((new Date(sub.current_period_end).getTime() - Date.now()) / 86400000));
        return <Alert tone="info">Your free trial of {o.plan.name} ends {left ? `in ${left} day${left === 1 ? "" : "s"}` : "today"} ({date(sub.current_period_end)}). Choose a plan below to keep every tool; otherwise the farm moves to Free and keeps all its fields and data.</Alert>;
      })()}
      {sub?.status === "past_due" && <Alert tone="warning">Your renewal invoice is unpaid. Pay it to keep {o.plan.name} features; the account moves to Free after the grace period.</Alert>}
      <div className="grid grid-3">
        <div className="card col stat">
          <span className="stat-label">Current plan</span>
          <span className="stat-value">{o.plan.name}</span>
          {sub && <span className="subtle">{sub.status === "trialing" ? "Free trial" : titleCase(sub.status)} · {sub.cancel_at_period_end || sub.status === "trialing" ? "ends" : "renews"} {date(sub.current_period_end)} · {sub.interval}ly</span>}
          {o.pending_plan && <Badge tone="warn">Awaiting payment for {o.pending_plan.name}</Badge>}
          {can("billing:manage") && sub && o.plan.code !== "free" && (
            sub.cancel_at_period_end
              ? <Button size="sm" style={{ alignSelf: "flex-start" }} onClick={async () => { await run(async () => { await api("/billing/resume", { method: "POST" }); ov.reload(); }); }}>Resume renewal</Button>
              : <Button size="sm" variant="ghost" style={{ alignSelf: "flex-start" }} onClick={async () => { if (await askConfirm("Cancel at the end of the current period?", { title: "Cancel renewal", confirmLabel: "Cancel renewal" })) { await run(async () => { await api("/billing/cancel", { method: "POST" }); ov.reload(); }); } }}>Cancel renewal</Button>
          )}
        </div>
        <div className="card col stat">
          <span className="stat-label row"><Coins size={14} /> Credit balance</span>
          <span className="stat-value">{o.wallet.balance.toLocaleString()}</span>
          <span className="subtle">{o.plan.monthly_credits.toLocaleString()} credits included each month</span>
        </div>
        <div className="card col stat">
          <span className="stat-label">Credit costs</span>
          {costs.data && Object.entries(costs.data).map(([k, v]) => <div key={k} className="row between subtle"><span>{titleCase(k)}</span><b>{v}</b></div>)}
        </div>
      </div>

      {store && <p className="subtle" data-no-i18n>{currentLang() === "ar" ? "لا يمكن شراء الباقات أو الرصيد من داخل هذا التطبيق." : "Plans and credits can't be bought in this app."}</p>}
      {!store && <>
      <div className="row between wrap"><h2>Plans</h2><Segmented options={[{ id: "month", label: "Monthly" }, { id: "year", label: "Yearly · save ~17%" }]} value={interval} onChange={setInterval} /></div>
      <div className="grid grid-4">
        {plans.data?.map((p) => {
          const price = interval === "year" ? p.price_yearly_cents : p.price_monthly_cents;
          const current = p.id === o.plan.id;
          return (
            <div key={p.id} className="card col gap-3" style={current ? { borderColor: "var(--accent)", boxShadow: "var(--shadow-glow)" } : p.code === "professional" ? { borderColor: "var(--c-navy-600)" } : undefined}>
              <div className="card-head row between"><h3>{p.name}</h3>{current ? <Badge tone="green">Current</Badge> : p.code === "professional" ? <Badge tone="lime">Popular</Badge> : null}</div>
              <div><span className="stat-value">{money(price, p.currency)}</span><span className="subtle"> / {interval}</span></div>
              <p className="subtle">{p.description}</p>
              <span className="subtle"><b>{p.monthly_credits.toLocaleString()}</b> credits/mo · {p.limits.max_fields ?? "∞"} fields · {p.limits.max_area_ha ?? "∞"} ha</span>
              <ul className="col" style={{ listStyle: "none", padding: 0, margin: 0, gap: 4 }}>
                {p.features.map((f) => <li key={f} className="row subtle"><Check size={13} color="var(--c-green-500)" />{FEATURE_LABELS[f] ?? f}</li>)}
              </ul>
              {can("billing:manage") && !current && <Button variant={p.code === "professional" ? "primary" : "secondary"} onClick={() => setPay({ kind: "plan", plan: p })}>{price === 0 ? "Switch to Free" : `Choose ${p.name}`}</Button>}
            </div>
          );
        })}
      </div>

      <h2>Credit packs</h2>
      <div className="grid grid-3">
        {packs.data?.map((k) => (
          <div key={k.id} className="card row between">
            <div><b>{k.name}</b><div className="subtle">{k.credits.toLocaleString()} credits · never expire</div></div>
            {can("billing:manage") ? <Button onClick={() => setPay({ kind: "pack", pack: k })}>{money(k.price_cents, k.currency)}</Button> : <b>{money(k.price_cents, k.currency)}</b>}
          </div>
        ))}
      </div>

      </>}

      <div className="grid grid-2">
        <div className="card col gap-3">
          <div className="card-head"><h3>Invoices</h3></div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Number</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr></thead>
            <tbody>{invoices.data?.map((i) => (
              <tr key={i.id}>
                <td className="mono">{i.number}</td><td>{date(i.created_at)}</td><td className="num">{money(i.total_cents, i.currency)}</td>
                <td><Badge tone={i.status === "paid" ? "green" : i.status === "open" ? "warn" : undefined}>{i.status}</Badge></td>
                <td className="row">
                  <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => download(`/billing/invoices/${i.id}/pdf`, `${i.number}.pdf`)} aria-label="Download PDF" />
                  {i.status === "open" && o.card_payments_enabled && can("billing:manage") && !store && <Button size="sm" onClick={async () => { await run(async () => { const r = await api<{ checkout_url: string | null }>(`/billing/invoices/${i.id}/pay`, { method: "POST" }); if (r.checkout_url) window.location.href = r.checkout_url; }); }}>Pay</Button>}
                </td>
              </tr>))}</tbody>
          </table></div>
          {!invoices.data?.length && <Empty title="No invoices yet" text="Invoices appear here once a plan or credit pack purchase is billed." />}
        </div>
        <div className="card col gap-3">
          <div className="card-head"><h3>Credit ledger</h3></div>
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: "auto" }}><table className="table">
            <thead><tr><th>Date</th><th>Type</th><th>Detail</th><th>Amount</th><th>Balance</th></tr></thead>
            <tbody>{ledger.data?.map((t) => (
              <tr key={t.id}><td className="subtle">{date(t.created_at)}</td><td><Badge tone={t.amount > 0 ? "green" : undefined}>{t.kind}</Badge></td><td className="subtle">{t.action ? titleCase(t.action) : t.note}</td>
                <td className="num" style={{ color: t.amount > 0 ? "var(--accent-strong)" : undefined }}>{t.amount > 0 ? "+" : ""}{t.amount}</td><td className="num">{t.balance_after}</td></tr>))}</tbody>
          </table></div>
        </div>
      </div>

      {pay && (
        <Modal title={pay.kind === "plan" ? `Switch to ${pay.plan.name}` : `Buy ${pay.pack.name}`} onClose={() => setPay(null)}>
          {pay.kind === "plan" && (pay.plan[interval === "year" ? "price_yearly_cents" : "price_monthly_cents"] === 0
            ? <><p>Your plan will change to Free immediately. Paid features stop working.</p><Button variant="primary" onClick={() => checkout("manual")}>Confirm</Button></>
            : <PayChoice stripe={o.card_payments_enabled} amount={money(pay.plan[interval === "year" ? "price_yearly_cents" : "price_monthly_cents"], pay.plan.currency)} onPick={checkout} />)}
          {pay.kind === "pack" && <PayChoice stripe={o.card_payments_enabled} amount={money(pay.pack.price_cents, pay.pack.currency)} onPick={checkout} />}
        </Modal>
      )}
      {manualInvoice && (
        <Modal title={`Invoice ${manualInvoice.number}`} onClose={() => setManualInvoice(null)} footer={<Button variant="primary" onClick={() => download(`/billing/invoices/${manualInvoice.id}/pdf`, `${manualInvoice.number}.pdf`)}>Download invoice</Button>}>
          <Alert tone="info"><Landmark size={16} /> Pay {money(manualInvoice.total_cents, manualInvoice.currency)} by bank transfer quoting <b>{manualInvoice.number}</b>. Your plan or credits activate when the payment is confirmed.</Alert>
          <p className="subtle">{o.bank_transfer.name}{o.bank_transfer.address ? ` · ${o.bank_transfer.address}` : ""}{o.bank_transfer.email ? ` · ${o.bank_transfer.email}` : ""}</p>
        </Modal>
      )}
    </div>
  );
}

function PayChoice({ stripe, amount, onPick }: { stripe: boolean; amount: string; onPick: (m: "stripe" | "manual") => void }) {
  return (
    <>
      <p>Total due: <b>{amount}</b></p>
      <div className="grid grid-2">
        <button className="card card-hover col" disabled={!stripe} style={{ opacity: stripe ? 1 : 0.5, alignItems: "flex-start" }} onClick={() => onPick("stripe")}>
          <CreditCard size={20} /><b>Card</b><span className="subtle">{stripe ? "Secure checkout by Stripe; saved for renewals" : "Card payment is not available yet — use bank transfer"}</span>
        </button>
        <button className="card card-hover col" style={{ alignItems: "flex-start" }} onClick={() => onPick("manual")}>
          <Landmark size={20} /><b>Bank transfer</b><span className="subtle">We issue an invoice; activation on receipt</span>
        </button>
      </div>
    </>
  );
}
