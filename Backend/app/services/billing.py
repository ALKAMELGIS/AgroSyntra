"""Plans, subscriptions, invoices, renewals, refunds and plan limits."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.errors import BadRequest, Conflict, LimitExceeded, NotFound
from app.models import (
    CreditPack,
    Field,
    Invoice,
    Membership,
    Organization,
    Payment,
    Plan,
    Refund,
    Subscription,
    User,
)
from app.services import credits, payments
from app.services.audit import audit
from app.services.settings_store import get_setting

GRACE_DAYS = 7

DEFAULT_PLANS = [
    {
        "code": "free",
        "name": "Free",
        "description": "Explore satellite monitoring on a few fields.",
        "price_monthly_cents": 0,
        "price_yearly_cents": 0,
        "monthly_credits": 20,
        "limits": {"max_fields": 5, "max_area_ha": 100, "max_members": 2},
        "features": ["fields", "ndvi", "weather", "notes"],
        "sort_order": 0,
    },
    {
        "code": "basic",
        "name": "Basic",
        "description": "Monitoring and scouting for growing farms.",
        "price_monthly_cents": 1900,
        "price_yearly_cents": 19000,
        "monthly_credits": 200,
        "limits": {"max_fields": 50, "max_area_ha": 2000, "max_members": 5},
        "features": ["fields", "ndvi", "ndmi", "ndwi", "advanced_indices", "timeseries", "weather", "notes", "operations", "reports"],
        "sort_order": 1,
    },
    {
        "code": "professional",
        "name": "Professional",
        "description": "Full precision-farming toolkit for agronomists.",
        "price_monthly_cents": 7900,
        "price_yearly_cents": 79000,
        "monthly_credits": 1000,
        "limits": {"max_fields": 500, "max_area_ha": 25000, "max_members": 25},
        "features": ["fields", "ndvi", "ndmi", "ndwi", "advanced_indices", "timeseries", "mapswipe", "zones", "prescriptions", "sampling", "trials", "weather", "notes", "operations", "reports", "insights"],
        "sort_order": 2,
    },
    {
        "code": "enterprise",
        "name": "Enterprise",
        "description": "Unlimited scale, priority support and custom terms.",
        "price_monthly_cents": 49900,
        "price_yearly_cents": 499000,
        "monthly_credits": 10000,
        "limits": {"max_fields": None, "max_area_ha": None, "max_members": None},
        "features": [
            "fields",
            "ndvi",
            "ndmi",
            "ndwi",
            "advanced_indices",
            "timeseries",
            "mapswipe",
            "zones",
            "prescriptions",
            "sampling",
            "trials",
            "weather",
            "notes",
            "operations",
            "reports",
            "insights",
            "api",
            "priority_support",
        ],
        "sort_order": 3,
    },
]
DEFAULT_PACKS = [("Starter pack", 100, 1000), ("Grower pack", 500, 4500), ("Agronomist pack", 2000, 16000)]


def now() -> datetime:
    return datetime.now(UTC)


def add_interval(start: datetime, interval: str) -> datetime:
    return start + (timedelta(days=365) if interval == "year" else timedelta(days=30))


def seed_catalog(db: Session) -> None:
    for p in DEFAULT_PLANS:
        if not db.scalars(select(Plan).where(Plan.code == p["code"])).first():
            db.add(Plan(**p))
    if not db.scalars(select(CreditPack)).first():
        for name, cr, cents in DEFAULT_PACKS:
            db.add(CreditPack(name=name, credits=cr, price_cents=cents))
    db.flush()


def plan_by_code(db: Session, code: str) -> Plan:
    plan = db.scalars(select(Plan).where(Plan.code == code)).first()
    if plan is None:
        seed_catalog(db)
        plan = db.scalars(select(Plan).where(Plan.code == code)).first()
    if plan is None:
        raise NotFound("Plan")
    return plan


def current_subscription(db: Session, org_id: uuid.UUID) -> Subscription | None:
    return db.scalars(select(Subscription).where(Subscription.org_id == org_id, Subscription.status != "cancelled").order_by(Subscription.created_at.desc())).first()


def current_plan(db: Session, org_id: uuid.UUID) -> Plan:
    sub = current_subscription(db, org_id)
    return db.get(Plan, sub.plan_id) if sub else plan_by_code(db, "free")


def provision_org(db: Session, org: Organization) -> Subscription:
    """New organization: wallet + plan + first credit grant. With a trial set (trial_days), the farm starts on the trial
    plan for that many days without a card; the renewal run then moves it to the default plan, its data kept."""
    start = now()
    days = int(get_setting(db, "trial_days") or 0)
    trial = None
    if days > 0:
        try:
            trial = plan_by_code(db, get_setting(db, "trial_plan_code") or "professional")
        except Exception:  # noqa: BLE001 - no such plan: no trial
            trial = None
    credits.get_wallet(db, org.id)
    if trial is not None:
        sub = Subscription(org_id=org.id, plan_id=trial.id, status="trialing", interval="month", current_period_start=start,
                           current_period_end=start + timedelta(days=days), auto_renew=False, payment_method="manual")
        db.add(sub)
        grant = int(get_setting(db, "trial_credits") or 0)
        if grant:
            credits.post(db, org.id, grant, "grant", action="trial_grant", reference=f"trial:{trial.code}", note=f"{days}-day trial credits")
        return sub
    plan = plan_by_code(db, get_setting(db, "default_plan_code") or "free")
    sub = Subscription(org_id=org.id, plan_id=plan.id, status="active", interval="month", current_period_start=start, current_period_end=add_interval(start, "month"), payment_method="manual")
    db.add(sub)
    if plan.monthly_credits:
        credits.post(db, org.id, plan.monthly_credits, "grant", action="plan_grant", reference=f"plan:{plan.code}", note=f"{plan.name} monthly credits")
    return sub


def extend_trial(db: Session, org_id: uuid.UUID, days: int) -> Subscription:
    """The owner gives a farm more trial days (from today if the trial already ended and the farm is on the free plan)."""
    sub = current_subscription(db, org_id)
    if sub is None or sub.status != "trialing":
        trial = plan_by_code(db, get_setting(db, "trial_plan_code") or "professional")
        if sub is not None and sub.status in ("active", "past_due") and plan_price(db.get(Plan, sub.plan_id), sub.interval) > 0:
            raise Conflict("This farm pays for its plan: there is no trial to extend")
        start = now()
        if sub is None:
            sub = Subscription(org_id=org_id, plan_id=trial.id, status="trialing", interval="month", current_period_start=start,
                               current_period_end=start + timedelta(days=days), auto_renew=False, payment_method="manual")
            db.add(sub)
        else:
            sub.plan_id, sub.status, sub.auto_renew = trial.id, "trialing", False
            sub.current_period_start, sub.current_period_end = start, start + timedelta(days=days)
    else:
        sub.current_period_end = max(sub.current_period_end, now()) + timedelta(days=days)
    db.flush()
    return sub


def make_platform_owner(db: Session, user: User) -> None:
    """The person who owns this installation: platform admin, and every organization they own on the top plan
    (no field, area or member limits; every feature)."""
    from app.core.permissions import Role
    from app.models import Membership

    seed_catalog(db)
    user.is_superadmin = True
    user.is_active = True
    top = db.scalars(select(Plan).where(Plan.is_active.is_(True)).order_by(Plan.sort_order.desc())).first()
    if top is None:
        return
    for org_id in db.scalars(select(Membership.org_id).where(Membership.user_id == user.id, Membership.role == Role.owner)):
        sub = current_subscription(db, org_id)
        if sub is None or sub.plan_id != top.id:
            _activate(db, org_id, sub, top, "year")


def ensure_local_owner(db: Session) -> str | None:
    """Single-machine install (SQLite): the first account is the owner of the installation. Run at every start, so an
    account made before this existed is promoted too. Returns the owner's email when something changed."""
    owner = db.scalars(select(User).where(User.is_superadmin.is_(True)).order_by(User.created_at)).first() or db.scalars(select(User).order_by(User.created_at)).first()
    if owner is None:
        return None
    was_owner = owner.is_superadmin
    make_platform_owner(db, owner)
    db.commit()
    return None if was_owner else owner.email


# ---------------------------------------------------------------- limits


def require_feature(db: Session, org_id: uuid.UUID, feature: str, user: User | None = None) -> None:
    if user is not None and user.is_superadmin:
        return
    plan = current_plan(db, org_id)
    if feature not in (plan.features or []):
        raise LimitExceeded(f"'{feature}' is not included in the {plan.name} plan")


def check_field_limits(db: Session, org_id: uuid.UUID, adding_ha: float, adding_count: int = 1, user: User | None = None) -> None:
    if user is not None and user.is_superadmin:
        return
    limits = current_plan(db, org_id).limits or {}
    count, total = db.execute(select(func.count(Field.id), func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == org_id)).one()
    if limits.get("max_fields") is not None and count + adding_count > limits["max_fields"]:
        raise LimitExceeded(f"Plan allows {limits['max_fields']} fields")
    if limits.get("max_area_ha") is not None and float(total) + adding_ha > limits["max_area_ha"]:
        raise LimitExceeded(f"Plan allows {limits['max_area_ha']} ha in total")


def check_member_limit(db: Session, org_id: uuid.UUID, user: User | None = None) -> None:
    if user is not None and user.is_superadmin:
        return
    limit = (current_plan(db, org_id).limits or {}).get("max_members")
    if limit is None:
        return
    n = db.scalar(select(func.count(Membership.id)).where(Membership.org_id == org_id))
    if n >= limit:
        raise LimitExceeded(f"Plan allows {limit} members")


# ---------------------------------------------------------------- invoices


def _invoice_number(db: Session) -> str:
    if db.get_bind().dialect.name == "sqlite":  # no sequences: next number after the highest issued (writes are serialised)
        db.execute(text("CREATE TABLE IF NOT EXISTS invoice_number_seq (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT)"))
        seq = db.execute(text("INSERT INTO invoice_number_seq (at) VALUES (CURRENT_TIMESTAMP) RETURNING id")).scalar_one()
    else:
        seq = db.execute(text("SELECT nextval('invoice_number_seq')")).scalar_one()
    return f"{get_setting(db, 'invoice_prefix')}-{now().year}-{seq:06d}"


def create_invoice(db: Session, org_id: uuid.UUID, kind: str, currency: str, lines: list[dict], meta: dict) -> Invoice:
    subtotal = sum(ln["amount_cents"] for ln in lines)
    tax = round(subtotal * float(get_setting(db, "tax_rate_percent") or 0) / 100)
    inv = Invoice(
        org_id=org_id,
        number=_invoice_number(db),
        status="open",
        kind=kind,
        currency=currency,
        subtotal_cents=subtotal,
        tax_cents=tax,
        total_cents=subtotal + tax,
        lines=lines,
        meta=meta,
        due_at=now() + timedelta(days=GRACE_DAYS),
    )
    if tax:
        inv.lines = [*lines, {"description": "Tax", "quantity": 1, "unit_cents": tax, "amount_cents": tax}]
    db.add(inv)
    db.flush()
    return inv


def plan_price(plan: Plan, interval: str) -> int:
    if interval not in ("month", "year"):
        raise BadRequest("interval must be 'month' or 'year'")
    return plan.price_yearly_cents if interval == "year" else plan.price_monthly_cents


def change_plan(db: Session, org: Organization, plan: Plan, interval: str, method: str, actor_id=None) -> dict:
    if not plan.is_active:
        raise BadRequest("Plan is not available")
    sub = current_subscription(db, org.id)
    price = plan_price(plan, interval)
    if price == 0:
        _activate(db, org.id, sub, plan, interval)
        audit(db, "subscription.changed", actor_id=actor_id, org_id=org.id, data={"plan": plan.code})
        return {"status": "active", "invoice": None, "checkout_url": None}
    open_inv = db.scalars(select(Invoice).where(Invoice.org_id == org.id, Invoice.status == "open", Invoice.kind == "subscription")).all()
    for inv in open_inv:  # supersede earlier unpaid plan-change invoices
        inv.status = "void"
    inv = create_invoice(
        db,
        org.id,
        "subscription",
        plan.currency,
        [{"description": f"AgroSyntra {plan.name} — 1 {interval}", "quantity": 1, "unit_cents": price, "amount_cents": price}],
        {"plan_id": str(plan.id), "interval": interval, "reason": "plan_change"},
    )
    if sub:
        sub.pending_plan_id = plan.id
        sub.payment_method = method
    result = {"status": "pending_payment", "invoice": inv, "checkout_url": None}
    if method == "stripe":
        result["checkout_url"] = payments.create_checkout(inv, org)["checkout_url"]
    elif method != "manual":
        raise BadRequest("method must be 'stripe' or 'manual'")
    audit(db, "subscription.change_requested", actor_id=actor_id, org_id=org.id, data={"plan": plan.code, "invoice": inv.number})
    return result


def buy_credit_pack(db: Session, org: Organization, pack: CreditPack, method: str) -> dict:
    if not pack.is_active:
        raise BadRequest("Credit pack is not available")
    inv = create_invoice(
        db,
        org.id,
        "credit_pack",
        pack.currency,
        [{"description": f"{pack.name} — {pack.credits} credits", "quantity": 1, "unit_cents": pack.price_cents, "amount_cents": pack.price_cents}],
        {"credits": pack.credits, "pack_id": str(pack.id)},
    )
    url = payments.create_checkout(inv, org)["checkout_url"] if method == "stripe" else None
    if method not in ("stripe", "manual"):
        raise BadRequest("method must be 'stripe' or 'manual'")
    return {"invoice": inv, "checkout_url": url}


def _activate(db: Session, org_id: uuid.UUID, sub: Subscription | None, plan: Plan, interval: str) -> Subscription:
    start = now()
    if sub is None:
        sub = Subscription(org_id=org_id, plan_id=plan.id, status="active", interval=interval, current_period_start=start, current_period_end=add_interval(start, interval))
        db.add(sub)
    else:
        sub.plan_id = plan.id
        sub.interval = interval
        sub.status = "active"
        sub.pending_plan_id = None
        sub.cancel_at_period_end = False
        sub.current_period_start = start
        sub.current_period_end = add_interval(start, interval)
    grant = plan.monthly_credits * (12 if interval == "year" else 1)
    if grant:
        credits.post(db, org_id, grant, "grant", action="plan_grant", reference=f"plan:{plan.code}", note=f"{plan.name} credits ({interval})")
    db.flush()
    return sub


def mark_invoice_paid(db: Session, inv: Invoice, provider: str, provider_ref: str | None = None, actor_id=None) -> Payment:
    """Idempotent: settles an invoice and applies its effect (plan activation / credit purchase)."""
    if inv.status == "paid":
        existing = db.scalars(select(Payment).where(Payment.invoice_id == inv.id, Payment.status != "failed")).first()
        if existing:
            return existing
    if inv.status != "open":
        raise Conflict(f"Invoice is {inv.status}")
    inv.status = "paid"
    inv.paid_at = now()
    pay = Payment(org_id=inv.org_id, invoice_id=inv.id, provider=provider, provider_ref=provider_ref, status="succeeded", amount_cents=inv.total_cents, currency=inv.currency)
    db.add(pay)
    if inv.kind == "subscription":
        plan = db.get(Plan, uuid.UUID(inv.meta["plan_id"]))
        _activate(db, inv.org_id, current_subscription(db, inv.org_id), plan, inv.meta.get("interval", "month"))
    elif inv.kind == "credit_pack":
        credits.post(db, inv.org_id, int(inv.meta["credits"]), "purchase", action="credit_pack", reference=f"invoice:{inv.number}")
    audit(db, "invoice.paid", actor_id=actor_id, org_id=inv.org_id, target_type="invoice", target_id=inv.id, data={"provider": provider})
    db.flush()
    return pay


def refund_payment(db: Session, pay: Payment, amount_cents: int | None, reason: str, actor_id) -> Refund:
    remaining = pay.amount_cents - pay.refunded_cents
    amount = remaining if amount_cents is None else amount_cents
    if amount <= 0 or amount > remaining:
        raise BadRequest(f"Refund amount must be between 1 and {remaining}")
    provider_ref = payments.refund(pay.provider_ref, amount) if pay.provider == "stripe" and pay.provider_ref else None
    pay.refunded_cents += amount
    pay.status = "refunded" if pay.refunded_cents == pay.amount_cents else "partially_refunded"
    inv = db.get(Invoice, pay.invoice_id)
    inv.status = "refunded" if pay.status == "refunded" else "partially_refunded"
    reversed_credits = 0
    if inv.kind == "credit_pack":
        purchased = int(inv.meta.get("credits", 0))
        target = round(purchased * amount / pay.amount_cents)
        balance = credits.get_wallet(db, pay.org_id).balance
        reversed_credits = min(target, max(balance, 0))
        if reversed_credits:
            credits.post(db, pay.org_id, -reversed_credits, "adjustment", action="refund", reference=f"invoice:{inv.number}", user_id=actor_id, note=reason)
    r = Refund(org_id=pay.org_id, payment_id=pay.id, amount_cents=amount, reason=reason, provider_ref=provider_ref, credits_reversed=reversed_credits, created_by=actor_id)
    db.add(r)
    audit(db, "payment.refunded", actor_id=actor_id, org_id=pay.org_id, target_type="payment", target_id=pay.id, data={"amount_cents": amount})
    db.flush()
    return r


# ---------------------------------------------------------------- renewals


def run_renewals(db: Session, at: datetime | None = None) -> dict:
    at = at or now()
    stats = {"renewed": 0, "invoiced": 0, "past_due": 0, "downgraded": 0}
    subs = db.scalars(select(Subscription).where(Subscription.current_period_end <= at, Subscription.status.in_(["active", "past_due", "trialing"])).with_for_update(skip_locked=True)).all()
    free = plan_by_code(db, "free")
    for sub in subs:
        plan = db.get(Plan, sub.plan_id)
        if sub.status == "trialing" and not sub.auto_renew:
            stats["trials_ended"] = stats.get("trials_ended", 0) + 1
            _activate(db, sub.org_id, sub, plan_by_code(db, get_setting(db, "default_plan_code") or "free"), "month")
            audit(db, "trial.ended", org_id=sub.org_id, data={"plan": plan.code})
            continue
        if sub.cancel_at_period_end or not sub.auto_renew:
            stats["downgraded" if plan.id != free.id else "renewed"] += 1
            _activate(db, sub.org_id, sub, free, "month")
            continue
        price = plan_price(plan, sub.interval)
        if price == 0:
            _activate(db, sub.org_id, sub, plan, sub.interval)
            stats["renewed"] += 1
            continue
        period_key = sub.current_period_end.isoformat()
        inv = db.scalars(select(Invoice).where(Invoice.org_id == sub.org_id, Invoice.kind == "subscription", Invoice.meta["renewal_of"].as_string() == period_key)).first()
        if inv is None:
            inv = create_invoice(
                db,
                sub.org_id,
                "subscription",
                plan.currency,
                [{"description": f"AgroSyntra {plan.name} renewal — 1 {sub.interval}", "quantity": 1, "unit_cents": price, "amount_cents": price}],
                {"plan_id": str(plan.id), "interval": sub.interval, "renewal_of": period_key},
            )
            stats["invoiced"] += 1
        if inv.status == "open" and sub.payment_method == "stripe" and sub.stripe_payment_method_id:
            org = db.get(Organization, sub.org_id)
            ok, ref, reason = payments.charge_off_session(inv, org, sub.stripe_payment_method_id)
            if ok:
                mark_invoice_paid(db, inv, "stripe", ref)
                stats["renewed"] += 1
                continue
            db.add(Payment(org_id=sub.org_id, invoice_id=inv.id, provider="stripe", provider_ref=ref, status="failed", amount_cents=inv.total_cents, currency=inv.currency, failure_reason=reason))
        if inv.status == "open":
            if at - sub.current_period_end > timedelta(days=GRACE_DAYS):
                inv.status = "void"
                _activate(db, sub.org_id, sub, free, "month")
                audit(db, "subscription.downgraded_unpaid", org_id=sub.org_id, data={"invoice": inv.number})
                stats["downgraded"] += 1
            elif sub.status != "past_due":
                sub.status = "past_due"
                stats["past_due"] += 1
    db.flush()
    return stats
