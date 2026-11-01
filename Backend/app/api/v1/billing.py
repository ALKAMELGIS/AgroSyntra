import uuid

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import NotFound
from app.core.permissions import Perm
from app.db.session import get_db
from app.models import CreditPack, CreditTransaction, Invoice, Organization, Plan, Subscription
from app.schemas.common import BuyPackIn, ChangePlanIn, CreditPackOut, CreditTxnOut, InvoiceOut, PlanOut, SubscriptionOut
from app.services import billing, credits, payments, reports
from app.services.audit import audit
from app.services.settings_store import get_setting

router = APIRouter(tags=["billing & credits"])


@router.get("/plans", response_model=list[PlanOut])
def public_plans(db: Session = Depends(get_db)):
    """Public pricing (used by the marketing site and in-app plan picker)."""
    billing.seed_catalog(db)
    db.commit()
    return db.scalars(select(Plan).where(Plan.is_public, Plan.is_active).order_by(Plan.sort_order)).all()


@router.get("/credit-packs", response_model=list[CreditPackOut])
def public_packs(db: Session = Depends(get_db)):
    return db.scalars(select(CreditPack).where(CreditPack.is_active).order_by(CreditPack.credits)).all()


@router.get("/credit-costs")
def credit_costs(db: Session = Depends(get_db)):
    return get_setting(db, "credit_costs")


@router.get("/billing")
def billing_overview(ctx: OrgContext = Depends(require(Perm.billing_read))):
    sub = billing.current_subscription(ctx.db, ctx.org.id)
    plan = billing.current_plan(ctx.db, ctx.org.id)
    return {"subscription": SubscriptionOut.model_validate(sub) if sub else None, "plan": PlanOut.model_validate(plan),
            "pending_plan": PlanOut.model_validate(ctx.db.get(Plan, sub.pending_plan_id)) if sub and sub.pending_plan_id else None,
            "wallet": {"balance": credits.get_wallet(ctx.db, ctx.org.id).balance},
            "card_payments_enabled": get_settings().stripe_enabled,
            "bank_transfer": get_setting(ctx.db, "company")}


@router.post("/billing/change-plan")
def change_plan(body: ChangePlanIn, ctx: OrgContext = Depends(require(Perm.billing_manage))):
    plan = billing.plan_by_code(ctx.db, body.plan_code)
    res = billing.change_plan(ctx.db, ctx.org, plan, body.interval, body.method, actor_id=ctx.user.id)
    ctx.db.commit()
    return {"status": res["status"], "checkout_url": res["checkout_url"],
            "invoice": InvoiceOut.model_validate(res["invoice"]) if res["invoice"] else None}


@router.post("/billing/cancel", response_model=SubscriptionOut)
def cancel(ctx: OrgContext = Depends(require(Perm.billing_manage))):
    sub = billing.current_subscription(ctx.db, ctx.org.id)
    if sub is None:
        raise NotFound("Subscription")
    sub.cancel_at_period_end = True
    audit(ctx.db, "subscription.cancel_scheduled", actor_id=ctx.user.id, org_id=ctx.org.id)
    ctx.db.commit()
    return sub


@router.post("/billing/resume", response_model=SubscriptionOut)
def resume(ctx: OrgContext = Depends(require(Perm.billing_manage))):
    sub = billing.current_subscription(ctx.db, ctx.org.id)
    if sub is None:
        raise NotFound("Subscription")
    sub.cancel_at_period_end = False
    sub.auto_renew = True
    ctx.db.commit()
    return sub


@router.post("/billing/credit-packs/{pack_id}/buy")
def buy_pack(pack_id: uuid.UUID, body: BuyPackIn, ctx: OrgContext = Depends(require(Perm.billing_manage))):
    pack = ctx.db.get(CreditPack, pack_id)
    if pack is None:
        raise NotFound("Credit pack")
    res = billing.buy_credit_pack(ctx.db, ctx.org, pack, body.method)
    ctx.db.commit()
    return {"checkout_url": res["checkout_url"], "invoice": InvoiceOut.model_validate(res["invoice"])}


@router.post("/billing/invoices/{invoice_id}/pay")
def pay_invoice(invoice_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.billing_manage))):
    """Start card checkout for an open invoice (e.g. a past-due renewal)."""
    inv = get_owned(ctx.db, Invoice, invoice_id, ctx.org.id, "Invoice")
    if inv.status != "open":
        return {"checkout_url": None, "status": inv.status}
    out = payments.create_checkout(inv, ctx.org)
    sub = billing.current_subscription(ctx.db, ctx.org.id)
    if sub and inv.kind == "subscription":
        sub.payment_method = "stripe"
    ctx.db.commit()
    return {"checkout_url": out["checkout_url"], "status": "open"}


@router.get("/billing/invoices", response_model=list[InvoiceOut])
def invoices(ctx: OrgContext = Depends(require(Perm.billing_read))):
    return ctx.db.scalars(select(Invoice).where(Invoice.org_id == ctx.org.id).order_by(Invoice.created_at.desc())).all()


@router.get("/billing/invoices/{invoice_id}/pdf")
def invoice_pdf(invoice_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.billing_read))):
    inv = get_owned(ctx.db, Invoice, invoice_id, ctx.org.id, "Invoice")
    pdf = reports.invoice_pdf(get_setting(ctx.db, "company"), ctx.org.name, inv)
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{inv.number}.pdf"'})


@router.get("/billing/credits/transactions", response_model=list[CreditTxnOut])
def credit_ledger(ctx: OrgContext = Depends(require(Perm.billing_read)), limit: int = Query(default=100, le=500)):
    return ctx.db.scalars(select(CreditTransaction).where(CreditTransaction.org_id == ctx.org.id)
                          .order_by(CreditTransaction.created_at.desc()).limit(limit)).all()


@router.post("/billing/stripe/webhook", include_in_schema=False)
async def stripe_webhook(request: Request, stripe_signature: str | None = Header(default=None), db: Session = Depends(get_db)):
    event = payments.parse_webhook(await request.body(), stripe_signature)
    obj = event["data"]["object"]
    if event["type"] in ("checkout.session.completed", "checkout.session.async_payment_succeeded") and obj.get("payment_status") == "paid":
        inv_id = (obj.get("metadata") or {}).get("invoice_id")
        inv = db.get(Invoice, uuid.UUID(inv_id)) if inv_id else None
        if inv and inv.status == "open":
            pi = obj.get("payment_intent")
            billing.mark_invoice_paid(db, inv, "stripe", pi)
            org = db.get(Organization, inv.org_id)
            if obj.get("customer") and not org.stripe_customer_id:
                org.stripe_customer_id = obj["customer"]
            sub = billing.current_subscription(db, inv.org_id)
            if sub and pi:
                pm = payments.payment_method_of(pi)
                if pm:
                    sub.stripe_payment_method_id, sub.payment_method = pm, "stripe"
            db.commit()
    return {"received": True}


@router.get("/billing/subscription/history", response_model=list[SubscriptionOut])
def sub_history(ctx: OrgContext = Depends(require(Perm.billing_read))):
    return ctx.db.scalars(select(Subscription).where(Subscription.org_id == ctx.org.id).order_by(Subscription.created_at.desc())).all()
