"""The life of a customer account after sign-up, run every hour by the API (main._billing_loop):

* renewals and trial ends (billing.run_renewals: a trial that ends moves the farm to the default plan, data kept);
* trial reminders to the farm's owners: 7 days, 2 days and on the last day;
* failed payment: the owners are told on days 1, 3 and 7 after the renewal date (billing keeps the farm past due,
  then moves it to the free plan, never deleting anything);
* deletion asked by the farm (or the platform owner): after the 30-day grace the farm and everything in it are removed.

Every e-mail is recorded in the audit log (action "email.<kind>", data {"step": n}); the record is also what keeps
one reminder from being sent twice."""
import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.permissions import Role
from app.models import AuditLog, Membership, Organization, Plan, Subscription, User
from app.services import billing, mailer
from app.services.audit import audit

log = logging.getLogger("agrosyntra.lifecycle")

TRIAL_STEPS = (7, 2, 0)  # days left when the owners hear about the trial
DUNNING_STEPS = (1, 3, 7)  # days after a missed renewal
DELETE_GRACE_DAYS = 30

TEXTS = {
    "trial": {
        "en": ("Your AgroSyntra trial: {left}", "Your farm {farm} is on the {plan} trial. {left_sentence}\n\nChoose a plan to keep every tool: {link}\n\nIf you do nothing, the farm moves to the free plan and keeps all its fields and data."),
        "ar": ("تجربتك في AgroSyntra: {left}", "مزرعتك {farm} في فترة تجربة باقة {plan}. {left_sentence}\n\nاختر باقة لتحتفظ بكل الأدوات: {link}\n\nإن لم تفعل شيئاً تنتقل المزرعة إلى الباقة المجانية مع الاحتفاظ بكل حقولها وبياناتها."),
    },
    "dunning": {
        "en": ("Payment for AgroSyntra did not go through", "We could not take the payment for {farm} ({plan}). Please update the card or pay the open invoice: {link}\n\nNothing is deleted. After {grace} days without payment the farm moves to the free plan."),
        "ar": ("لم تتم عملية الدفع في AgroSyntra", "لم نتمكن من تحصيل دفعة {farm} (باقة {plan}). حدّث البطاقة أو ادفع الفاتورة المفتوحة: {link}\n\nلا يُحذف شيء. بعد {grace} أيام دون دفع تنتقل المزرعة إلى الباقة المجانية."),
    },
}


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def owners(db: Session, org_id: uuid.UUID) -> list[User]:
    return list(db.scalars(select(User).join(Membership, Membership.user_id == User.id).where(Membership.org_id == org_id, Membership.role == Role.owner, User.is_active)))


def _sent(db: Session, org_id: uuid.UUID, kind: str, step: int, since: datetime) -> bool:
    db.flush()
    rows = db.scalars(select(AuditLog).where(AuditLog.org_id == org_id, AuditLog.action == f"email.{kind}")).all()
    # compared here, not in SQL: SQLite keeps its timestamps as text in another format
    return any((r.data or {}).get("step") == step and (r.created_at is None or _aware(r.created_at) >= since - timedelta(minutes=1)) for r in rows)


def _tell(db: Session, org: Organization, kind: str, step: int, fmt: dict) -> bool:
    """E-mails the farm's owners (each in their language) and records it; True when recorded."""
    link = f"{get_settings().public_web_url.rstrip('/')}/billing"
    for u in owners(db, org.id):
        lang = "ar" if (u.locale or "").startswith("ar") else "en"
        subject, body = TEXTS[kind][lang]
        words = {**fmt.get(lang, {}), "farm": org.name, "link": link}
        try:
            mailer.send(db, [u.email], subject.format(**words), body.format(**words))
        except mailer.MailNotConfigured:
            log.info("%s e-mail not sent (no e-mail server) for %s", kind, u.email)
        except Exception:  # noqa: BLE001 - one bad address must not stop the run
            log.warning("%s e-mail failed for %s", kind, u.email, exc_info=True)
    audit(db, f"email.{kind}", org_id=org.id, data={"step": step})
    return True


def trial_reminders(db: Session, at: datetime) -> int:
    sent = 0
    for sub in db.scalars(select(Subscription).where(Subscription.status == "trialing")):
        end = _aware(sub.current_period_end)
        left = (end - at).total_seconds() / 86400
        if left < 0:
            continue
        step = next((s for s in TRIAL_STEPS if left <= s + 1 and left > s - 1), None)  # within a day of the step
        if step is None or _sent(db, sub.org_id, "trial", step, _aware(sub.current_period_start)):
            continue
        org, plan = db.get(Organization, sub.org_id), db.get(Plan, sub.plan_id)
        n = max(0, round(left))
        fmt = {
            "en": {"plan": plan.name, "left": "last day today" if step == 0 else f"{n} days left", "left_sentence": "It ends today." if step == 0 else f"It ends in {n} days."},
            "ar": {"plan": plan.name, "left": "اليوم آخر يوم" if step == 0 else f"بقي {n} أيام", "left_sentence": "تنتهي اليوم." if step == 0 else f"تنتهي بعد {n} أيام."},
        }
        sent += _tell(db, org, "trial", step, fmt)
    return sent


def dunning(db: Session, at: datetime) -> int:
    sent = 0
    for sub in db.scalars(select(Subscription).where(Subscription.status == "past_due")):
        due = _aware(sub.current_period_end)
        late = (at - due).total_seconds() / 86400
        step = max((s for s in DUNNING_STEPS if late >= s), default=None)
        if step is None or _sent(db, sub.org_id, "dunning", step, due):
            continue
        org, plan = db.get(Organization, sub.org_id), db.get(Plan, sub.plan_id)
        words = {"plan": plan.name, "grace": billing.GRACE_DAYS}
        sent += _tell(db, org, "dunning", step, {"en": words, "ar": words})
    return sent


def schedule_deletion(db: Session, org: Organization, actor_id=None) -> datetime:
    """The farm stops at once (sign-in refused for it) and is removed after the grace period; undo with cancel_deletion."""
    org.delete_after = _now() + timedelta(days=DELETE_GRACE_DAYS)
    org.is_suspended = True
    audit(db, "org.deletion_scheduled", actor_id=actor_id, org_id=org.id, data={"delete_after": org.delete_after.isoformat()})
    return org.delete_after


def cancel_deletion(db: Session, org: Organization, actor_id=None) -> None:
    org.delete_after = None
    org.is_suspended = False
    audit(db, "org.deletion_cancelled", actor_id=actor_id, org_id=org.id)


def purge_deleted(db: Session, at: datetime) -> int:
    gone = 0
    for org in db.scalars(select(Organization).where(Organization.delete_after.is_not(None))).all():
        if _aware(org.delete_after) > at:
            continue
        audit(db, "org.deleted", data={"org_id": str(org.id), "name": org.name})
        db.delete(org)  # fields, memberships, subscriptions… go with it (ON DELETE CASCADE)
        gone += 1
    return gone


def run(db: Session, at: datetime | None = None) -> dict:
    at = at or _now()
    stats = billing.run_renewals(db, at=at)
    stats["trial_reminders"] = trial_reminders(db, at)
    stats["payment_reminders"] = dunning(db, at)
    stats["deleted"] = purge_deleted(db, at)
    db.flush()
    return stats
