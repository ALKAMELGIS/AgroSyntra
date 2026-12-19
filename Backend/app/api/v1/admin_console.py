"""The owner console: business figures, what needs attention today, every account with its drawer and actions.
Read and support actions (sign in as, password reset e-mail) are open to support staff; money, trials and deletion
to the platform owner only. Every action is in the audit log."""

import math
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Body, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import client_ip, client_platform, require_staff, require_superadmin
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound
from app.core.permissions import Role
from app.core.security import create_access_token, new_refresh_token
from app.db.compat import day_of
from app.db.session import get_db
from app.models import AuditLog, Field, Invoice, Membership, Organization, Plan, RefreshToken, Subscription, User
from app.schemas.common import TokenOut
from app.services import billing, credits, lifecycle, mailer
from app.services.audit import audit

router = APIRouter(prefix="/admin", tags=["owner console"])

SUPPORT_MINUTES = 30


def _aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=UTC)


def _monthly(plan: Plan, interval: str) -> float:
    return plan.price_yearly_cents / 12 if interval == "year" else plan.price_monthly_cents


@router.get("/console")
def console(staff: User = Depends(require_staff), db: Session = Depends(get_db), days: int = Query(default=30, ge=7, le=365)):
    now = datetime.now(UTC)
    since = now - timedelta(days=days)
    rows = db.execute(select(Subscription, Plan).join(Plan, Plan.id == Subscription.plan_id).where(Subscription.status != "cancelled")).all()
    paying = [(s, p) for s, p in rows if s.status in ("active", "past_due") and billing.plan_price(p, s.interval) > 0]
    trials = [s for s, _ in rows if s.status == "trialing"]
    ending = [s for s in trials if _aware(s.current_period_end) <= now + timedelta(days=7)]
    late = [(s, p) for s, p in rows if s.status == "past_due"]
    at_risk = sum(int(_monthly(p, s.interval)) for s, p in late)
    signups = db.scalar(select(func.count(User.id)).where(User.created_at >= since)) or 0
    verified = db.scalar(select(func.count(User.id)).where(User.created_at >= since, User.email_verified_at.is_not(None))) or 0
    day = day_of(User.created_at)
    per_day = {str(d): n for d, n in db.execute(select(day, func.count(User.id)).where(User.created_at >= now - timedelta(days=14)).group_by(day))}
    series = [{"day": (now - timedelta(days=13 - i)).date().isoformat(), "signups": per_day.get((now - timedelta(days=13 - i)).date().isoformat(), 0)} for i in range(14)]
    return {
        "mrr_cents": int(sum(_monthly(p, s.interval) for s, p in paying if s.status == "active")),
        "paying": len(paying),
        "trials": len(trials),
        "trials_ending_7d": len(ending),
        "past_due": len(late),
        "at_risk_cents": at_risk,
        "signups": signups,
        "signups_verified": verified,
        "signups_per_day": series,
        "attention": attention(db, now),
    }


def attention(db: Session, now: datetime) -> list[dict]:
    """What needs the owner today, most urgent first: failed payments, trials about to end, farms at their limit,
    farms waiting for deletion."""
    out: list[dict] = []
    rows = db.execute(select(Subscription, Plan, Organization).join(Plan, Plan.id == Subscription.plan_id).join(Organization, Organization.id == Subscription.org_id).where(Subscription.status != "cancelled")).all()
    for s, p, o in rows:
        if s.status == "past_due":
            out.append({"level": "bad", "org_id": str(o.id), "org": o.name, "kind": "payment_failed", "action": "open", "days": max(0, (now - _aware(s.current_period_end)).days)})
        elif s.status == "trialing":
            left = (_aware(s.current_period_end) - now).days
            if left <= 3:
                fields = db.scalar(select(func.count(Field.id)).where(Field.org_id == o.id)) or 0
                out.append({"level": "warn", "org_id": str(o.id), "org": o.name, "kind": "trial_ending", "action": "extend_trial", "days": max(0, left), "fields": fields})
        lim = (p.limits or {}).get("max_area_ha")
        if lim:
            area = float(db.scalar(select(func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == o.id)) or 0)
            if area >= 0.9 * lim:
                out.append({"level": "warn", "org_id": str(o.id), "org": o.name, "kind": "near_limit", "action": "change_plan", "pct": round(100 * area / lim)})
    for o in db.scalars(select(Organization).where(Organization.delete_after.is_not(None))):
        out.append({"level": "info", "org_id": str(o.id), "org": o.name, "kind": "deleting", "action": "restore", "date": _aware(o.delete_after).date().isoformat()})
    rank = {"bad": 0, "warn": 1, "info": 2}
    return sorted(out, key=lambda a: rank[a["level"]])[:20]


def _account_row(db: Session, o: Organization, now: datetime) -> dict:
    sub = billing.current_subscription(db, o.id)
    plan = db.get(Plan, sub.plan_id) if sub else None
    last = db.scalar(select(func.max(User.last_login_at)).join(Membership, Membership.user_id == User.id).where(Membership.org_id == o.id))
    owner = db.scalars(select(User).join(Membership, Membership.user_id == User.id).where(Membership.org_id == o.id, Membership.role == Role.owner).order_by(Membership.created_at)).first()
    status = "deleting" if o.delete_after else "suspended" if o.is_suspended else (sub.status if sub else "none")
    return {
        "id": str(o.id),
        "name": o.name,
        "country": o.country,
        "owner_email": owner.email if owner else None,
        "owner_name": owner.full_name if owner else None,
        "plan": plan.code if plan else None,
        "plan_name": plan.name if plan else None,
        "status": status,
        "period_end": _aware(sub.current_period_end).isoformat() if sub else None,
        "trial_days_left": max(0, math.ceil((_aware(sub.current_period_end) - now).total_seconds() / 86400)) if sub and sub.status == "trialing" else None,
        "members": db.scalar(select(func.count(Membership.id)).where(Membership.org_id == o.id)) or 0,
        "fields": db.scalar(select(func.count(Field.id)).where(Field.org_id == o.id)) or 0,
        "area_ha": round(float(db.scalar(select(func.coalesce(func.sum(Field.area_ha), 0)).where(Field.org_id == o.id)) or 0), 1),
        "last_active": _aware(last).isoformat() if last else None,
        "created_at": _aware(o.created_at).isoformat(),
        "delete_after": _aware(o.delete_after).isoformat() if o.delete_after else None,
    }


@router.get("/accounts")
def accounts(
    staff: User = Depends(require_staff),
    db: Session = Depends(get_db),
    q: str | None = None,
    status: str | None = Query(default=None, description="trialing, active, past_due, suspended, deleting, inactive"),
    plan: str | None = None,
    page: int = Query(default=1, ge=1),
    size: int = Query(default=50, le=200),
):
    now = datetime.now(UTC)
    stmt = select(Organization).order_by(Organization.created_at.desc())
    if q:
        like = f"%{q.strip()}%"
        members = select(Membership.org_id).join(User, User.id == Membership.user_id).where(or_(User.email.ilike(like), User.full_name.ilike(like)))
        stmt = stmt.where(or_(Organization.name.ilike(like), Organization.id.in_(members)))
    rows = [_account_row(db, o, now) for o in db.scalars(stmt)]
    if status == "inactive":
        cut = (now - timedelta(days=30)).isoformat()
        rows = [r for r in rows if not r["last_active"] or r["last_active"] < cut]
    elif status:
        rows = [r for r in rows if r["status"] == status]
    if plan:
        rows = [r for r in rows if r["plan"] == plan]
    return {"total": len(rows), "items": rows[(page - 1) * size : page * size]}


def _org(db: Session, org_id: uuid.UUID) -> Organization:
    o = db.get(Organization, org_id)
    if o is None:
        raise NotFound("Account")
    return o


@router.get("/accounts/{org_id}")
def account(org_id: uuid.UUID, staff: User = Depends(require_staff), db: Session = Depends(get_db)):
    now = datetime.now(UTC)
    o = _org(db, org_id)
    plan = billing.current_plan(db, o.id)
    lim = plan.limits or {}
    row = _account_row(db, o, now)
    members = db.execute(select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.org_id == o.id).order_by(Membership.created_at)).all()
    history = db.scalars(select(AuditLog).where(AuditLog.org_id == o.id).order_by(AuditLog.created_at.desc()).limit(25)).all()
    return {
        **row,
        "crops": o.crops or [],
        "usage": [
            {"key": "area", "used": row["area_ha"], "limit": lim.get("max_area_ha"), "unit": "ha"},
            {"key": "fields", "used": row["fields"], "limit": lim.get("max_fields")},
            {"key": "members", "used": row["members"], "limit": lim.get("max_members")},
            {"key": "credits", "used": credits.get_wallet(db, o.id).balance, "limit": None, "unit": "left"},
        ],
        "members_list": [{"user_id": str(u.id), "email": u.email, "full_name": u.full_name, "role": m.role, "last_login_at": _aware(u.last_login_at).isoformat() if u.last_login_at else None, "two_factor": bool(u.totp_secret)} for m, u in members],
        "open_invoices": db.scalar(select(func.count(Invoice.id)).where(Invoice.org_id == o.id, Invoice.status == "open")) or 0,
        "history": [{"at": _aware(a.created_at).isoformat(), "action": a.action, "data": a.data or {}} for a in history],
    }


@router.post("/accounts/{org_id}/extend-trial")
def extend_trial(org_id: uuid.UUID, request: Request, days: int = Body(7, embed=True, ge=1, le=90), admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    o = _org(db, org_id)
    sub = billing.extend_trial(db, o.id, days)
    audit(db, "admin.trial_extended", actor_id=admin.id, org_id=o.id, data={"days": days, "until": _aware(sub.current_period_end).isoformat()}, ip=client_ip(request))
    db.commit()
    return _account_row(db, o, datetime.now(UTC))


@router.post("/accounts/{org_id}/impersonate", response_model=TokenOut)
def impersonate(org_id: uuid.UUID, request: Request, staff: User = Depends(require_staff), db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    """Support signs in as the farm's owner for 30 minutes: logged, and the owner gets an e-mail saying so."""
    o = _org(db, org_id)
    owner = db.scalars(select(User).join(Membership, Membership.user_id == User.id).where(Membership.org_id == o.id, Membership.role == Role.owner, User.is_active)).first()
    if owner is None:
        raise BadRequest("This farm has no active owner to sign in as")
    if owner.is_superadmin and owner.id != staff.id:
        raise BadRequest("Platform staff accounts cannot be signed into")
    raw, digest = new_refresh_token()
    db.add(RefreshToken(user_id=owner.id, token_hash=digest, platform="support", expires_at=datetime.now(UTC) + timedelta(minutes=SUPPORT_MINUTES)))
    audit(db, "support.signed_in_as", actor_id=staff.id, org_id=o.id, target_type="user", target_id=owner.id, data={"minutes": SUPPORT_MINUTES, "by": staff.email}, ip=client_ip(request))
    try:
        lang = "ar" if (owner.locale or "").startswith("ar") else "en"
        subject = "دخل فريق دعم AgroSyntra إلى حسابك" if lang == "ar" else "AgroSyntra support opened your account"
        body = (f"فتح فريق الدعم حساب مزرعتك {o.name} لمدة {SUPPORT_MINUTES} دقيقة للمساعدة. إذا لم تطلب ذلك فراسلنا." if lang == "ar"
                else f"Our support team opened your farm {o.name} for {SUPPORT_MINUTES} minutes to help. If you did not ask for this, reply to this e-mail.")
        mailer.send(db, [owner.email], subject, body)
    except Exception:  # noqa: BLE001 - the audit record stays the proof
        pass
    db.commit()
    return TokenOut(access_token=create_access_token(owner.id), refresh_token=raw, expires_in=min(get_settings().access_token_minutes, SUPPORT_MINUTES) * 60)


@router.post("/accounts/{org_id}/reset-password", status_code=204)
def reset_password(org_id: uuid.UUID, request: Request, staff: User = Depends(require_staff), db: Session = Depends(get_db)):
    from app.api.v1.auth import _send_reset_email

    o = _org(db, org_id)
    for u in lifecycle.owners(db, o.id):
        _send_reset_email(db, u)
    audit(db, "support.password_reset_sent", actor_id=staff.id, org_id=o.id, ip=client_ip(request))
    db.commit()


@router.post("/accounts/{org_id}/delete")
def schedule_delete(org_id: uuid.UUID, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    o = _org(db, org_id)
    if db.scalar(select(func.count(Membership.id)).join(User, User.id == Membership.user_id).where(Membership.org_id == o.id, User.is_superadmin)):
        raise BadRequest("This farm belongs to platform staff: it cannot be deleted from here")
    lifecycle.schedule_deletion(db, o, actor_id=admin.id)
    db.commit()
    return _account_row(db, o, datetime.now(UTC))


@router.post("/accounts/{org_id}/restore")
def restore(org_id: uuid.UUID, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    o = _org(db, org_id)
    lifecycle.cancel_deletion(db, o, actor_id=admin.id)
    db.commit()
    return _account_row(db, o, datetime.now(UTC))


@router.post("/lifecycle/run")
def run_lifecycle(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    r = lifecycle.run(db)
    db.commit()
    return r


@router.get("/accounts/{org_id}/export.geojson")
def export_fields(org_id: uuid.UUID, request: Request, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    """The farm's fields with their crops, as the farm itself would export them (for a hand-over or a deletion)."""
    import json

    from fastapi.responses import Response
    from sqlalchemy.orm import selectinload

    from app.api.v1.fields import _fields_fc

    o = _org(db, org_id)
    fc = _fields_fc(db.scalars(select(Field).where(Field.org_id == o.id).options(selectinload(Field.crops)).order_by(Field.name)).all())
    audit(db, "admin.data_exported", actor_id=admin.id, org_id=o.id, ip=client_ip(request))
    db.commit()
    return Response(json.dumps(fc), media_type="application/geo+json", headers={"Content-Disposition": 'attachment; filename="fields.geojson"'})
