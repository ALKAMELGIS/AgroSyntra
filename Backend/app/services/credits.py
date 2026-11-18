"""Credit wallet with an append-only ledger and automatic deduction/refund."""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import PaymentRequired
from app.models import CreditTransaction, CreditWallet, UsageEvent, User
from app.services.settings_store import credit_cost


def get_wallet(db: Session, org_id: uuid.UUID, *, lock: bool = False) -> CreditWallet:
    stmt = select(CreditWallet).where(CreditWallet.org_id == org_id)
    if lock:
        stmt = stmt.with_for_update()
    wallet = db.scalars(stmt).first()
    if wallet is None:
        wallet = CreditWallet(org_id=org_id, balance=0)
        db.add(wallet)
        db.flush()
        if lock:
            wallet = db.scalars(select(CreditWallet).where(CreditWallet.org_id == org_id).with_for_update()).one()
    return wallet


def post(
    db: Session,
    org_id: uuid.UUID,
    amount: int,
    kind: str,
    *,
    action: str | None = None,
    reference: str | None = None,
    user_id: uuid.UUID | None = None,
    note: str = "",
    reverses_id: uuid.UUID | None = None,
    allow_negative: bool = False,
) -> CreditTransaction:
    """Apply a signed amount to the wallet and append a ledger row. Caller commits."""
    wallet = get_wallet(db, org_id, lock=True)
    new_balance = wallet.balance + amount
    if new_balance < 0 and not allow_negative:
        raise PaymentRequired(f"Insufficient credits: balance {wallet.balance}, required {-amount}")
    wallet.balance = new_balance
    txn = CreditTransaction(
        org_id=org_id,
        kind=kind,
        amount=amount,
        balance_after=new_balance,
        action=action,
        reference=reference,
        user_id=user_id,
        note=note,
        reverses_id=reverses_id,
    )
    db.add(txn)
    db.flush()
    return txn


def charge(db: Session, org_id: uuid.UUID, action: str, *, user_id=None, reference=None, platform="web") -> CreditTransaction | None:
    cost = credit_cost(db, action)
    waived = False
    if user_id is not None:
        actor = db.get(User, user_id)
        waived = bool(actor and actor.is_superadmin)
    billed = 0 if waived else cost
    db.add(UsageEvent(org_id=org_id, user_id=user_id, action=action, platform=platform, credits=billed, meta={"reference": reference, "waived": waived}))
    if cost <= 0 or waived:
        return None
    return post(db, org_id, -cost, "charge", action=action, reference=reference, user_id=user_id)


def refund_charge(db: Session, txn_id: uuid.UUID, note: str = "Automatic refund: action failed") -> CreditTransaction | None:
    txn = db.get(CreditTransaction, txn_id)
    if txn is None or txn.kind != "charge":
        return None
    already = db.scalars(select(CreditTransaction).where(CreditTransaction.reverses_id == txn.id)).first()
    if already:
        return already
    return post(db, txn.org_id, -txn.amount, "refund", action=txn.action, reference=txn.reference, user_id=txn.user_id, note=note, reverses_id=txn.id)


@contextmanager
def metered(db: Session, org_id: uuid.UUID, action: str, *, user_id=None, reference=None, platform="web") -> Iterator[CreditTransaction | None]:
    """Deduct credits before the action (committed), refund automatically if the action raises."""
    txn = charge(db, org_id, action, user_id=user_id, reference=reference, platform=platform)
    db.commit()
    try:
        yield txn
    except Exception:
        db.rollback()
        if txn is not None:
            refund_charge(db, txn.id)
            db.commit()
        raise
