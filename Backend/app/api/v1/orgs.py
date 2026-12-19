import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import OrgContext, get_current_user, get_org_context, require
from app.core.errors import BadRequest, Conflict, Forbidden, NotFound
from app.core.permissions import ASSIGNABLE_BY, Perm, Role
from app.core.security import hash_token
from app.db.session import get_db
from app.models import Invitation, Membership, Organization, User
from app.schemas.common import AcceptInviteIn, InviteIn, InviteOut, MemberOut, OrgIn, OrgOut, OrgUpdate, RoleUpdate
from app.services import billing
from app.services.audit import audit

router = APIRouter(tags=["organizations"])


@router.post("/orgs", response_model=OrgOut, status_code=201)
def create_org(body: OrgIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    org = Organization(name=body.name, country=body.country.upper() if body.country else None, billing_email=body.billing_email or user.email)
    db.add(org)
    db.flush()
    db.add(Membership(user_id=user.id, org_id=org.id, role=Role.owner))
    billing.provision_org(db, org)
    audit(db, "org.created", actor_id=user.id, org_id=org.id)
    db.commit()
    return org


@router.get("/orgs/current/limits")
def current_limits(ctx: OrgContext = Depends(get_org_context)):
    """Field-area budget for live drawing feedback: how many ha are left on the current plan."""
    bypass = bool(ctx.user.is_superadmin)
    plan = billing.current_plan(ctx.db, ctx.org.id)
    limits = plan.limits or {}
    from sqlalchemy import func
    from sqlalchemy import select as _select

    from app.models import Field as _Field

    used = ctx.db.scalar(_select(func.coalesce(func.sum(_Field.area_ha), 0)).where(_Field.org_id == ctx.org.id)) or 0
    max_area = None if bypass else limits.get("max_area_ha")
    return {
        "plan": plan.code,
        "bypass": bypass,
        "max_area_ha": max_area,
        "used_area_ha": round(float(used), 4),
        "remaining_ha": None if max_area is None else round(max(max_area - float(used), 0), 4),
    }


@router.get("/orgs/current", response_model=OrgOut)
def current_org(ctx: OrgContext = Depends(get_org_context)):
    return ctx.org


@router.patch("/orgs/current", response_model=OrgOut)
def update_org(body: OrgUpdate, ctx: OrgContext = Depends(require(Perm.org_manage))):
    for k, v in body.model_dump(exclude_unset=True).items():
        if k == "onboarded":
            ctx.org.onboarded_at = datetime.now(UTC) if v else None
            continue
        if k == "crops":
            v = [c.strip()[:40] for c in (v or []) if c and c.strip()]
        setattr(ctx.org, k, v.upper() if k == "country" and v else v)
    audit(ctx.db, "org.updated", actor_id=ctx.user.id, org_id=ctx.org.id, data=body.model_dump(exclude_unset=True, mode="json"))
    ctx.db.commit()
    return ctx.org


@router.get("/orgs/current/members", response_model=list[MemberOut])
def members(ctx: OrgContext = Depends(get_org_context)):
    rows = ctx.db.execute(select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.org_id == ctx.org.id).order_by(User.email)).all()
    return [MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, role=m.role, joined_at=m.created_at) for m, u in rows]


def _check_assign(ctx: OrgContext, role: str) -> Role:
    try:
        r = Role(role)
    except ValueError as e:
        raise BadRequest(f"Unknown role '{role}'") from e
    if r not in ASSIGNABLE_BY.get(ctx.role, set()):
        raise Forbidden(f"Role '{ctx.role}' cannot assign '{r}'")
    return r


@router.post("/orgs/current/invitations", response_model=InviteOut, status_code=201)
def invite(body: InviteIn, ctx: OrgContext = Depends(require(Perm.members_manage))):
    role = _check_assign(ctx, body.role)
    billing.check_member_limit(ctx.db, ctx.org.id, user=ctx.user)
    email = body.email.lower()
    existing = ctx.db.execute(select(Membership).join(User, User.id == Membership.user_id).where(Membership.org_id == ctx.org.id, User.email == email)).first()
    if existing:
        raise Conflict("User is already a member")
    raw = secrets.token_urlsafe(32)
    inv = Invitation(org_id=ctx.org.id, email=email, role=role, token_hash=hash_token(raw), invited_by=ctx.user.id, expires_at=datetime.now(UTC) + timedelta(days=7))
    ctx.db.add(inv)
    audit(ctx.db, "member.invited", actor_id=ctx.user.id, org_id=ctx.org.id, data={"email": email, "role": role})
    ctx.db.commit()
    return InviteOut(id=inv.id, email=inv.email, role=inv.role, expires_at=inv.expires_at, token=raw)


@router.get("/orgs/current/invitations", response_model=list[InviteOut])
def list_invites(ctx: OrgContext = Depends(require(Perm.members_manage))):
    rows = ctx.db.scalars(select(Invitation).where(Invitation.org_id == ctx.org.id, Invitation.accepted_at.is_(None), Invitation.expires_at > datetime.now(UTC)))
    return [InviteOut(id=i.id, email=i.email, role=i.role, expires_at=i.expires_at) for i in rows]


@router.delete("/orgs/current/invitations/{invite_id}", status_code=204)
def revoke_invite(invite_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.members_manage))):
    inv = ctx.db.get(Invitation, invite_id)
    if inv is None or inv.org_id != ctx.org.id:
        raise NotFound("Invitation")
    ctx.db.delete(inv)
    ctx.db.commit()


@router.post("/invitations/accept", response_model=OrgOut)
def accept_invite(body: AcceptInviteIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    inv = db.scalars(select(Invitation).where(Invitation.token_hash == hash_token(body.token))).first()
    if inv is None or inv.accepted_at or inv.expires_at < datetime.now(UTC):
        raise NotFound("Invitation")
    if inv.email != user.email:
        raise Forbidden("This invitation was issued to a different email address")
    if not db.scalars(select(Membership).where(Membership.user_id == user.id, Membership.org_id == inv.org_id)).first():
        billing.check_member_limit(db, inv.org_id, user=user)
        db.add(Membership(user_id=user.id, org_id=inv.org_id, role=inv.role))
    inv.accepted_at = datetime.now(UTC)
    audit(db, "member.joined", actor_id=user.id, org_id=inv.org_id)
    db.commit()
    return db.get(Organization, inv.org_id)


def _membership(ctx: OrgContext, user_id) -> Membership:
    m = ctx.db.scalars(select(Membership).where(Membership.org_id == ctx.org.id, Membership.user_id == user_id)).first()
    if m is None:
        raise NotFound("Member")
    return m


def _owner_count(ctx: OrgContext) -> int:
    return len(ctx.db.scalars(select(Membership).where(Membership.org_id == ctx.org.id, Membership.role == Role.owner)).all())


@router.patch("/orgs/current/members/{user_id}", response_model=MemberOut)
def change_role(user_id: uuid.UUID, body: RoleUpdate, ctx: OrgContext = Depends(require(Perm.members_manage))):
    m = _membership(ctx, user_id)
    role = _check_assign(ctx, body.role)
    if Role(m.role) not in ASSIGNABLE_BY.get(ctx.role, set()):
        raise Forbidden("You cannot change this member's role")
    if m.role == Role.owner and role != Role.owner and _owner_count(ctx) <= 1:
        raise Conflict("An organization must keep at least one owner")
    m.role = role
    audit(ctx.db, "member.role_changed", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="user", target_id=user_id, data={"role": role})
    ctx.db.commit()
    u = ctx.db.get(User, m.user_id)
    return MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, role=m.role, joined_at=m.created_at)


@router.delete("/orgs/current/members/{user_id}", status_code=204)
def remove_member(user_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    m = _membership(ctx, user_id)
    is_self = m.user_id == ctx.user.id
    if not is_self:
        ctx.require(Perm.members_manage)
        if Role(m.role) not in ASSIGNABLE_BY.get(ctx.role, set()):
            raise Forbidden("You cannot remove this member")
    if m.role == Role.owner and _owner_count(ctx) <= 1:
        raise Conflict("An organization must keep at least one owner")
    ctx.db.delete(m)
    audit(ctx.db, "member.removed", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="user", target_id=user_id)
    ctx.db.commit()
