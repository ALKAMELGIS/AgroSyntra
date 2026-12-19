"""Owner (platform super-admin) panel API. Cross-tenant; every mutation is audited."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Body, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import client_ip, require_superadmin
from app.core.errors import BadRequest, Conflict, NotFound
from app.core.permissions import ROLE_PERMISSIONS, Role
from app.db.compat import day_of
from app.db.session import get_db
from app.models import (
    AuditLog,
    CreditPack,
    CreditTransaction,
    ErrorReport,
    Field,
    Invoice,
    Membership,
    Organization,
    Payment,
    Plan,
    RefreshToken,
    Subscription,
    UsageEvent,
    User,
)
from app.schemas.common import (
    CreditAdjustIn,
    CreditPackIn,
    CreditPackOut,
    CreditTxnOut,
    InvoiceOut,
    PaymentOut,
    PlanIn,
    PlanOut,
    PlanUpdate,
    RefundIn,
    RoleUpdate,
    SubscriptionOut,
)
from app.services import billing, credits
from app.services.audit import audit
from app.services.settings_store import DEFAULTS, PRIVATE, all_settings, set_setting

router = APIRouter(prefix="/admin", tags=["owner admin"])


def _page(stmt, db: Session, page: int, size: int):
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    return total, db.execute(stmt.offset((page - 1) * size).limit(size)).all()


# ------------------------------------------------------------------ overview & analytics
@router.get("/overview")
def overview(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    now = datetime.now(UTC)
    month_ago = now - timedelta(days=30)
    plan_mix = [
        {"plan": c, "orgs": n}
        for c, n in db.execute(select(Plan.code, func.count(Subscription.id)).join(Subscription, Subscription.plan_id == Plan.id).where(Subscription.status.in_(["active", "past_due"])).group_by(Plan.code))
    ]
    active = db.execute(select(Subscription.interval, Plan.price_monthly_cents, Plan.price_yearly_cents).join(Plan, Plan.id == Subscription.plan_id).where(Subscription.status == "active")).all()
    mrr = sum((y / 12 if i == "year" else m) for i, m, y in active)
    return {
        "users": db.scalar(select(func.count(User.id))),
        "users_30d": db.scalar(select(func.count(User.id)).where(User.created_at >= month_ago)),
        "active_users_30d": db.scalar(select(func.count(User.id)).where(User.last_login_at >= month_ago)),
        "organizations": db.scalar(select(func.count(Organization.id))),
        "suspended_organizations": db.scalar(select(func.count(Organization.id)).where(Organization.is_suspended)),
        "fields": db.scalar(select(func.count(Field.id))),
        "area_ha": round(float(db.scalar(select(func.coalesce(func.sum(Field.area_ha), 0)))), 1),
        "mrr_cents": int(mrr),
        "revenue_30d_cents": int(db.scalar(select(func.coalesce(func.sum(Payment.amount_cents - Payment.refunded_cents), 0)).where(Payment.status != "failed", Payment.created_at >= month_ago))),
        "open_invoices": db.scalar(select(func.count(Invoice.id)).where(Invoice.status == "open")),
        "past_due_subscriptions": db.scalar(select(func.count(Subscription.id)).where(Subscription.status == "past_due")),
        "credits_consumed_30d": -int(db.scalar(select(func.coalesce(func.sum(CreditTransaction.amount), 0)).where(CreditTransaction.kind.in_(["charge", "refund"]), CreditTransaction.created_at >= month_ago))),
        "plan_mix": plan_mix,
    }


@router.get("/analytics/usage")
def usage(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), days: int = Query(default=30, ge=1, le=365)):
    since = datetime.now(UTC) - timedelta(days=days)
    day = day_of(UsageEvent.created_at)
    by_day = [
        {"date": d.isoformat(), "events": n, "credits": int(c or 0)}
        for d, n, c in db.execute(select(day, func.count(), func.sum(UsageEvent.credits)).where(UsageEvent.created_at >= since).group_by(day).order_by(day))
    ]
    by_action = [
        {"action": a, "events": n, "credits": int(c or 0)}
        for a, n, c in db.execute(select(UsageEvent.action, func.count(), func.sum(UsageEvent.credits)).where(UsageEvent.created_at >= since).group_by(UsageEvent.action))
    ]
    by_platform = [{"platform": p, "events": n} for p, n in db.execute(select(UsageEvent.platform, func.count()).where(UsageEvent.created_at >= since).group_by(UsageEvent.platform))]
    logins = [{"platform": p, "sessions": n} for p, n in db.execute(select(RefreshToken.platform, func.count()).where(RefreshToken.created_at >= since).group_by(RefreshToken.platform))]
    top_orgs = [
        {"org_id": str(o), "name": nm, "credits": int(c or 0)}
        for o, nm, c in db.execute(
            select(UsageEvent.org_id, Organization.name, func.sum(UsageEvent.credits))
            .join(Organization, Organization.id == UsageEvent.org_id)
            .where(UsageEvent.created_at >= since)
            .group_by(UsageEvent.org_id, Organization.name)
            .order_by(func.sum(UsageEvent.credits).desc())
            .limit(10)
        )
    ]
    return {"by_day": by_day, "by_action": by_action, "by_platform": by_platform, "sessions_by_platform": logins, "top_orgs": top_orgs}


# ------------------------------------------------------------------ users
def _user_row(u: User, orgs: int) -> dict:
    return {
        "id": str(u.id),
        "email": u.email,
        "full_name": u.full_name,
        "is_active": u.is_active,
        "is_superadmin": u.is_superadmin,
        "platform_role": u.platform_role,
        "two_factor": bool(u.totp_secret),
        "last_login_at": u.last_login_at,
        "created_at": u.created_at,
        "organizations": orgs,
    }


@router.get("/users")
def users(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), q: str | None = None, page: int = Query(default=1, ge=1), size: int = Query(default=25, le=200)):
    n_orgs = select(func.count(Membership.id)).where(Membership.user_id == User.id).correlate(User).scalar_subquery()
    stmt = select(User, n_orgs).order_by(User.created_at.desc())
    if q:
        stmt = stmt.where(or_(User.email.ilike(f"%{q}%"), User.full_name.ilike(f"%{q}%")))
    total, rows = _page(stmt, db, page, size)
    return {"total": total, "items": [_user_row(u, n) for u, n in rows]}


@router.get("/users/{user_id}")
def user_detail(user_id: uuid.UUID, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if u is None:
        raise NotFound("User")
    ms = db.execute(select(Membership, Organization).join(Organization, Organization.id == Membership.org_id).where(Membership.user_id == u.id)).all()
    return {**_user_row(u, len(ms)), "memberships": [{"org_id": str(o.id), "org_name": o.name, "role": m.role} for m, o in ms]}


@router.patch("/users/{user_id}")
def update_user(user_id: uuid.UUID, request: Request, body: dict[str, Any] = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if u is None:
        raise NotFound("User")
    allowed = {"is_active", "is_superadmin", "full_name", "platform_role"}
    changes = {k: v for k, v in body.items() if k in allowed}
    if "platform_role" in changes and changes["platform_role"] not in (None, "", "support"):
        raise BadRequest("Platform role is support or none")
    if "platform_role" in changes:
        changes["platform_role"] = changes["platform_role"] or None
    if u.id == admin.id and (changes.get("is_superadmin") is False or changes.get("is_active") is False):
        raise Conflict("You cannot remove your own owner access")
    for k, v in changes.items():
        setattr(u, k, v)
    if changes.get("is_active") is False:
        for t in db.scalars(select(RefreshToken).where(RefreshToken.user_id == u.id, RefreshToken.revoked_at.is_(None))):
            t.revoked_at = datetime.now(UTC)
    audit(db, "admin.user_updated", actor_id=admin.id, target_type="user", target_id=u.id, data=changes, ip=client_ip(request))
    db.commit()
    return _user_row(u, len(u.memberships))


# ------------------------------------------------------------------ organizations
def _org_row(db: Session, o: Organization) -> dict:
    sub = billing.current_subscription(db, o.id)
    plan = db.get(Plan, sub.plan_id) if sub else None
    return {
        "id": str(o.id),
        "name": o.name,
        "country": o.country,
        "is_suspended": o.is_suspended,
        "created_at": o.created_at,
        "billing_email": o.billing_email,
        "plan": plan.code if plan else None,
        "subscription_status": sub.status if sub else None,
        "members": db.scalar(select(func.count(Membership.id)).where(Membership.org_id == o.id)),
        "fields": db.scalar(select(func.count(Field.id)).where(Field.org_id == o.id)),
        "area_ha": round(float(db.scalar(select(func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == o.id))), 2),
        "credits": credits.get_wallet(db, o.id).balance,
    }


@router.get("/organizations")
def organizations(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), q: str | None = None, page: int = Query(default=1, ge=1), size: int = Query(default=25, le=200)):
    stmt = select(Organization).order_by(Organization.created_at.desc())
    if q:
        stmt = stmt.where(Organization.name.ilike(f"%{q}%"))
    total, rows = _page(stmt, db, page, size)
    return {"total": total, "items": [_org_row(db, o) for (o,) in rows]}


@router.get("/organizations/{org_id}")
def org_detail(org_id: uuid.UUID, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    o = db.get(Organization, org_id)
    if o is None:
        raise NotFound("Organization")
    members = db.execute(select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.org_id == o.id)).all()
    sub = billing.current_subscription(db, o.id)
    return {
        **_org_row(db, o),
        "members_list": [{"user_id": str(u.id), "email": u.email, "full_name": u.full_name, "role": m.role} for m, u in members],
        "subscription": SubscriptionOut.model_validate(sub) if sub else None,
        "invoices": [InvoiceOut.model_validate(i) for i in db.scalars(select(Invoice).where(Invoice.org_id == o.id).order_by(Invoice.created_at.desc()).limit(50))],
        "transactions": [CreditTxnOut.model_validate(t) for t in db.scalars(select(CreditTransaction).where(CreditTransaction.org_id == o.id).order_by(CreditTransaction.created_at.desc()).limit(50))],
    }


@router.patch("/organizations/{org_id}")
def update_org(org_id: uuid.UUID, request: Request, body: dict[str, Any] = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    o = db.get(Organization, org_id)
    if o is None:
        raise NotFound("Organization")
    changes = {k: v for k, v in body.items() if k in {"name", "is_suspended", "billing_email", "country"}}
    for k, v in changes.items():
        setattr(o, k, v)
    audit(db, "admin.org_updated", actor_id=admin.id, org_id=o.id, data=changes, ip=client_ip(request))
    db.commit()
    return _org_row(db, o)


@router.patch("/organizations/{org_id}/members/{user_id}")
def set_member_role(org_id: uuid.UUID, user_id: uuid.UUID, body: RoleUpdate, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    m = db.scalars(select(Membership).where(Membership.org_id == org_id, Membership.user_id == user_id)).first()
    if m is None:
        raise NotFound("Membership")
    try:
        m.role = Role(body.role)
    except ValueError as e:
        raise BadRequest("Unknown role") from e
    audit(db, "admin.member_role", actor_id=admin.id, org_id=org_id, target_type="user", target_id=user_id, data={"role": body.role}, ip=client_ip(request))
    db.commit()
    return {"org_id": str(org_id), "user_id": str(user_id), "role": m.role}


@router.post("/organizations/{org_id}/subscription")
def set_subscription(
    org_id: uuid.UUID,
    request: Request,
    plan_code: str = Body(..., embed=True),
    interval: str = Body("month", embed=True),
    grant_credits: bool = Body(True, embed=True),
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    """Comp / override a plan without payment (e.g. enterprise contracts)."""
    if db.get(Organization, org_id) is None:
        raise NotFound("Organization")
    plan = billing.plan_by_code(db, plan_code)
    sub = billing.current_subscription(db, org_id)
    balance_before = credits.get_wallet(db, org_id).balance
    sub = billing._activate(db, org_id, sub, plan, interval)
    if not grant_credits:
        granted = credits.get_wallet(db, org_id).balance - balance_before
        if granted:
            credits.post(db, org_id, -granted, "adjustment", action="admin_override", note="Plan override without credit grant", user_id=admin.id)
    sub.payment_method = "manual"
    audit(db, "admin.subscription_set", actor_id=admin.id, org_id=org_id, data={"plan": plan_code, "interval": interval}, ip=client_ip(request))
    db.commit()
    return SubscriptionOut.model_validate(sub)


@router.post("/organizations/{org_id}/credits", response_model=CreditTxnOut)
def adjust_credits(org_id: uuid.UUID, body: CreditAdjustIn, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    if db.get(Organization, org_id) is None:
        raise NotFound("Organization")
    if body.amount == 0:
        raise BadRequest("amount must be non-zero")
    txn = credits.post(db, org_id, body.amount, "adjustment", action="admin_adjustment", user_id=admin.id, note=body.note)
    audit(db, "admin.credits_adjusted", actor_id=admin.id, org_id=org_id, data={"amount": body.amount, "note": body.note}, ip=client_ip(request))
    db.commit()
    return txn


@router.post("/credit-transactions/{txn_id}/refund", response_model=CreditTxnOut)
def refund_credit_charge(txn_id: uuid.UUID, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    txn = credits.refund_charge(db, txn_id, note=f"Refunded by platform owner {admin.email}")
    if txn is None:
        raise BadRequest("Only charge transactions can be refunded")
    audit(db, "admin.credit_refund", actor_id=admin.id, org_id=txn.org_id, target_type="credit_txn", target_id=txn_id, ip=client_ip(request))
    db.commit()
    return txn


# ------------------------------------------------------------------ plans & packs
@router.get("/plans", response_model=list[PlanOut])
def all_plans(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return db.scalars(select(Plan).order_by(Plan.sort_order)).all()


@router.post("/plans", response_model=PlanOut, status_code=201)
def create_plan(body: PlanIn, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    if db.scalars(select(Plan).where(Plan.code == body.code)).first():
        raise Conflict("Plan code exists")
    p = Plan(**body.model_dump())
    db.add(p)
    audit(db, "admin.plan_created", actor_id=admin.id, data=body.model_dump(), ip=client_ip(request))
    db.commit()
    return p


@router.patch("/plans/{plan_id}", response_model=PlanOut)
def update_plan(plan_id: uuid.UUID, body: PlanUpdate, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    p = db.get(Plan, plan_id)
    if p is None:
        raise NotFound("Plan")
    changes = body.model_dump(exclude_unset=True)
    if p.code == "free" and changes.get("is_active") is False:
        raise Conflict("The free plan is the downgrade target and cannot be disabled")
    for k, v in changes.items():
        setattr(p, k, v)
    audit(db, "admin.plan_updated", actor_id=admin.id, target_type="plan", target_id=p.id, data=changes, ip=client_ip(request))
    db.commit()
    return p


@router.get("/credit-packs", response_model=list[CreditPackOut])
def all_packs(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return db.scalars(select(CreditPack).order_by(CreditPack.credits)).all()


@router.post("/credit-packs", response_model=CreditPackOut, status_code=201)
def create_pack(body: CreditPackIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    p = CreditPack(**body.model_dump())
    db.add(p)
    audit(db, "admin.pack_created", actor_id=admin.id, data=body.model_dump())
    db.commit()
    return p


@router.put("/credit-packs/{pack_id}", response_model=CreditPackOut)
def update_pack(pack_id: uuid.UUID, body: CreditPackIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    p = db.get(CreditPack, pack_id)
    if p is None:
        raise NotFound("Credit pack")
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    audit(db, "admin.pack_updated", actor_id=admin.id, target_id=p.id, data=body.model_dump())
    db.commit()
    return p


# ------------------------------------------------------------------ subscriptions, invoices, payments
@router.get("/subscriptions")
def subscriptions(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), status: str | None = None, page: int = Query(default=1, ge=1), size: int = Query(default=25, le=200)):
    stmt = select(Subscription, Organization.name, Plan.code).join(Organization, Organization.id == Subscription.org_id).join(Plan, Plan.id == Subscription.plan_id).order_by(Subscription.current_period_end)
    if status:
        stmt = stmt.where(Subscription.status == status)
    total, rows = _page(stmt, db, page, size)
    return {"total": total, "items": [{**SubscriptionOut.model_validate(s).model_dump(mode="json"), "org_id": str(s.org_id), "org_name": n, "plan": c} for s, n, c in rows]}


@router.post("/billing/run-renewals")
def run_renewals(request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    stats = billing.run_renewals(db)
    audit(db, "admin.renewals_run", actor_id=admin.id, data=stats, ip=client_ip(request))
    db.commit()
    return stats


@router.get("/invoices")
def all_invoices(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), status: str | None = None, page: int = Query(default=1, ge=1), size: int = Query(default=25, le=200)):
    stmt = select(Invoice, Organization.name).join(Organization, Organization.id == Invoice.org_id).order_by(Invoice.created_at.desc())
    if status:
        stmt = stmt.where(Invoice.status == status)
    total, rows = _page(stmt, db, page, size)
    return {"total": total, "items": [{**InvoiceOut.model_validate(i).model_dump(mode="json"), "org_name": n} for i, n in rows]}


@router.post("/invoices/{invoice_id}/mark-paid", response_model=PaymentOut)
def mark_paid(invoice_id: uuid.UUID, request: Request, reference: str = Body("", embed=True), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    inv = db.get(Invoice, invoice_id)
    if inv is None:
        raise NotFound("Invoice")
    pay = billing.mark_invoice_paid(db, inv, "manual", reference or None, actor_id=admin.id)
    audit(db, "admin.invoice_marked_paid", actor_id=admin.id, org_id=inv.org_id, target_type="invoice", target_id=inv.id, data={"reference": reference}, ip=client_ip(request))
    db.commit()
    return pay


@router.post("/invoices/{invoice_id}/void", response_model=InvoiceOut)
def void_invoice(invoice_id: uuid.UUID, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    inv = db.get(Invoice, invoice_id)
    if inv is None:
        raise NotFound("Invoice")
    if inv.status != "open":
        raise Conflict(f"Invoice is {inv.status}")
    inv.status = "void"
    sub = billing.current_subscription(db, inv.org_id)
    if sub and inv.kind == "subscription" and sub.pending_plan_id and str(sub.pending_plan_id) == inv.meta.get("plan_id"):
        sub.pending_plan_id = None
    audit(db, "admin.invoice_voided", actor_id=admin.id, org_id=inv.org_id, target_type="invoice", target_id=inv.id, ip=client_ip(request))
    db.commit()
    return inv


@router.get("/payments")
def all_payments(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), page: int = Query(default=1, ge=1), size: int = Query(default=25, le=200)):
    stmt = select(Payment, Organization.name, Invoice.number).join(Organization, Organization.id == Payment.org_id).join(Invoice, Invoice.id == Payment.invoice_id).order_by(Payment.created_at.desc())
    total, rows = _page(stmt, db, page, size)
    return {"total": total, "items": [{**PaymentOut.model_validate(p).model_dump(mode="json"), "org_name": n, "invoice_number": num} for p, n, num in rows]}


@router.post("/payments/{payment_id}/refund")
def refund(payment_id: uuid.UUID, body: RefundIn, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    pay = db.get(Payment, payment_id)
    if pay is None:
        raise NotFound("Payment")
    if pay.status not in ("succeeded", "partially_refunded"):
        raise Conflict(f"Payment is {pay.status}")
    r = billing.refund_payment(db, pay, body.amount_cents, body.reason, admin.id)
    db.commit()
    return {"id": str(r.id), "amount_cents": r.amount_cents, "credits_reversed": r.credits_reversed, "provider_ref": r.provider_ref, "payment": PaymentOut.model_validate(pay)}


# ------------------------------------------------------------------ platform settings & audit
@router.get("/settings")
def get_settings_(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return {"settings": all_settings(db), "roles": {r.value: sorted(p.value for p in ROLE_PERMISSIONS[r]) for r in Role}}


@router.put("/settings/{key}")
def put_setting(key: str, request: Request, value: Any = Body(..., embed=True), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    if key not in DEFAULTS or key in PRIVATE:
        raise NotFound("Setting")
    if isinstance(DEFAULTS[key], dict) and not isinstance(value, dict):
        raise BadRequest("Value must be an object")
    if key == "credit_costs" and any(not isinstance(v, int) or v < 0 for v in value.values()):
        raise BadRequest("Credit costs must be non-negative integers")
    set_setting(db, key, value)
    audit(db, "admin.setting_changed", actor_id=admin.id, data={"key": key, "value": value}, ip=client_ip(request))
    db.commit()
    return {"key": key, "value": value}


# ------------------------------------------------------------------ outgoing e-mail (report delivery, alerts)
@router.get("/email")
def email_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import mailer

    return mailer.public_config(db)


@router.put("/email")
def save_email_settings(request: Request, body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import mailer

    port = body.get("port") or 587
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise BadRequest("Port must be between 1 and 65535")
    mailer.save_config(db, body)
    audit(db, "admin.email_changed", actor_id=admin.id, data={"host": body.get("host"), "user": body.get("user"), "password_changed": bool(body.get("password"))}, ip=client_ip(request))
    db.commit()
    return mailer.public_config(db)


@router.post("/email/test")
def test_email(body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import mailer

    to = (body.get("to") or admin.email or "").strip()
    try:
        mailer.send(db, [to], "AgroSyntra — test e-mail", "Your e-mail server works: AgroSyntra can send scheduled reports and alerts.")
    except Exception as e:  # noqa: BLE001 - shown to the admin as-is
        return {"ok": False, "error": str(e)[:300] or e.__class__.__name__}
    return {"ok": True, "to": to}


# ------------------------------------------------------------------ satellite imagery providers
def _imagery_status(db: Session) -> dict:
    from app.core.config import get_settings
    from app.services import imagery_config
    from app.services.settings_store import get_setting

    s = get_settings()
    saved = get_setting(db, "imagery") or {}
    return {
        "provider": saved.get("provider") or "auto",
        "stac_url": saved.get("stac_url") or "",
        "stac_collection": saved.get("stac_collection") or "",
        "defaults": {"stac_url": s.stac_url, "stac_collection": s.stac_collection},
        "sentinel_hub": {"configured": s.sentinel_hub_enabled, "instance_id": bool((s.sentinel_hub_instance_id or "").strip()), "base_url": s.sentinel_hub_base_url},
        "events": imagery_config.recent_events(),
    }


@router.get("/imagery")
def imagery_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return _imagery_status(db)


@router.put("/imagery")
def save_imagery_settings(request: Request, body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    import re

    from app.services import imagery_config
    from app.services.settings_store import set_setting

    prov = body.get("provider") or "auto"
    if prov not in ("auto", "sentinel_hub", "earth_search"):
        raise BadRequest("Provider must be auto, sentinel_hub or earth_search")
    url = str(body.get("stac_url") or "").strip().rstrip("/")
    if url and not re.fullmatch(r"https://[A-Za-z0-9.-]+(:\d+)?(/[\w./-]*)?", url):
        raise BadRequest("The STAC address must be an https:// URL")
    coll = str(body.get("stac_collection") or "").strip()
    if coll and not re.fullmatch(r"[\w.-]{2,80}", coll):
        raise BadRequest("Collection id looks wrong")
    set_setting(db, "imagery", {"provider": prov, "stac_url": url, "stac_collection": coll})
    audit(db, "admin.imagery_changed", actor_id=admin.id, data={"provider": prov, "stac_url": url, "stac_collection": coll}, ip=client_ip(request))
    db.commit()
    imagery_config.invalidate()
    return _imagery_status(db)


@router.post("/imagery/test")
def test_imagery(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    """Ask each provider for the last month of scenes over a small test area (Al Ain): reachable, how fast, how many."""
    import time
    from datetime import date, timedelta

    from shapely.geometry import box

    from app.core.config import get_settings
    from app.services import sentinel, sentinel_hub

    aoi, end = box(55.70, 24.20, 55.72, 24.22), date.today()
    out = {}
    for name, fn, enabled in (
        ("earth_search", lambda: sentinel.earth_search_scenes(aoi, end - timedelta(days=30), end, 100, 20), True),
        ("sentinel_hub", lambda: sentinel_hub.search_scenes(aoi, end - timedelta(days=30), end, 100, 20), get_settings().sentinel_hub_enabled),
    ):
        if not enabled:
            out[name] = {"ok": False, "skipped": True, "error": "Not configured (SENTINEL_HUB_CLIENT_ID / SECRET)"}
            continue
        t = time.perf_counter()
        try:
            scenes = fn()
            out[name] = {"ok": True, "scenes": len(scenes), "latest": scenes[0]["date"] if scenes else None, "ms": round((time.perf_counter() - t) * 1000)}
        except Exception as e:  # noqa: BLE001 - shown to the admin as-is
            out[name] = {"ok": False, "error": str(e)[:300] or e.__class__.__name__, "ms": round((time.perf_counter() - t) * 1000)}
    return out


# ------------------------------------------------------------------ AI assistant (language model key)
@router.get("/assistant")
def assistant_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import assistant

    return assistant.public_config(db)


@router.put("/assistant")
def save_assistant_settings(request: Request, body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import assistant

    try:
        assistant.save_config(db, body)
    except assistant.AssistantError as e:
        raise BadRequest(str(e)) from e
    audit(db, "admin.assistant_changed", actor_id=admin.id, data={"provider": body.get("provider"), "secret_changed": bool(body.get("secret")), "removed_key": body.get("remove_key")}, ip=client_ip(request))
    db.commit()
    return assistant.public_config(db)


@router.post("/assistant/test")
def test_assistant_key(body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    """Checks a provider's key (typed, or the saved one) and lists the models it can use. The key is not saved here."""
    from app.services import assistant

    try:
        return assistant.test_key(db, str(body.get("provider") or ""), body.get("secret"))
    except assistant.AssistantError as e:
        raise BadRequest(str(e)) from e


# ------------------------------------------------------------------ John Deere Operations Center application (used by every organisation)
@router.get("/john-deere")
def deere_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services.deere import app as deere_app

    return deere_app.public_config(db)


@router.put("/john-deere")
def save_deere_settings(request: Request, body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services.deere import app as deere_app

    try:
        deere_app.save_config(db, body)
    except ValueError as e:
        raise BadRequest(str(e)) from e
    audit(
        db,
        "admin.john_deere_changed",
        actor_id=admin.id,
        data={"client_id": body.get("client_id"), "environment": body.get("environment"), "secret_changed": bool(body.get("client_secret")), "enabled": body.get("enabled")},
        ip=client_ip(request),
    )
    db.commit()
    return deere_app.public_config(db)


@router.post("/john-deere/test")
def test_deere(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services.deere import app as deere_app
    from app.services.deere.client import transport

    return deere_app.test(db, transport())


# ------------------------------------------------------------------ WhatsApp Business (alerts, weather brief, verification codes)
@router.get("/whatsapp")
def whatsapp_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import whatsapp

    return whatsapp.public_config(db)


@router.put("/whatsapp")
def save_whatsapp_settings(request: Request, body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import whatsapp

    try:
        whatsapp.save_config(db, body)
    except whatsapp.WhatsAppError as e:
        raise BadRequest(str(e)) from e
    audit(db, "admin.whatsapp_changed", actor_id=admin.id, data={"provider": body.get("provider"), "secret_changed": bool(body.get("secret"))}, ip=client_ip(request))
    db.commit()
    return whatsapp.public_config(db)


@router.post("/whatsapp/test")
def test_whatsapp(body: dict = Body(...), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    from app.services import whatsapp

    lang = "ar" if body.get("lang") == "ar" else "en"
    try:
        mid = whatsapp.send(db, body.get("to") or "", "AgroSyntra", "رسالة تجربة: واتساب يعمل." if lang == "ar" else "Test message: WhatsApp works.", lang)
    except whatsapp.WhatsAppError as e:
        return {"ok": False, "error": str(e)[:300]}
    return {"ok": True, "id": mid}


@router.get("/audit")
def audit_log(
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
    action: str | None = None,
    org_id: uuid.UUID | None = None,
    page: int = Query(default=1, ge=1),
    size: int = Query(default=50, le=200),
):
    stmt = select(AuditLog, User.email).outerjoin(User, User.id == AuditLog.actor_id).order_by(AuditLog.created_at.desc())
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"{action}%"))
    if org_id:
        stmt = stmt.where(AuditLog.org_id == org_id)
    total, rows = _page(stmt, db, page, size)
    return {
        "total": total,
        "items": [
            {
                "id": str(a.id),
                "action": a.action,
                "actor": email,
                "org_id": str(a.org_id) if a.org_id else None,
                "target_type": a.target_type,
                "target_id": a.target_id,
                "data": a.data,
                "ip": a.ip,
                "created_at": a.created_at,
            }
            for a, email in rows
        ],
    }


@router.get("/errors")
def error_list(admin: User = Depends(require_superadmin), db: Session = Depends(get_db), source: str | None = None, page: int = Query(default=1, ge=1), size: int = Query(default=50, le=200)):
    """Unexpected errors of the last 30 days (API and browsers), most recent first; the same error within a day is one row."""
    stmt = select(ErrorReport).order_by(ErrorReport.last_at.desc())
    if source in ("server", "browser"):
        stmt = stmt.where(ErrorReport.source == source)
    total, rows = _page(stmt, db, page, size)
    return {
        "total": total,
        "items": [
            {
                "id": str(e.id),
                "source": e.source,
                "kind": e.kind,
                "message": e.message,
                "detail": e.detail,
                "where": e.where,
                "ref": e.ref,
                "release": e.release,
                "count": e.count,
                "first_at": e.created_at,
                "last_at": e.last_at,
            }
            for (e,) in rows
        ],
    }
