import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Forbidden, NotFound, Unauthorized
from app.core.permissions import Perm, Role, has_perm
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models import Membership, Organization, User

_bearer = HTTPBearer(auto_error=False)
PLATFORMS = {"web", "android", "ios"}


def client_platform(x_client_platform: str | None = Header(default=None)) -> str:
    p = (x_client_platform or "web").lower()
    return p if p in PLATFORMS else "web"


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise Unauthorized("Missing bearer token")
    user_id = decode_access_token(creds.credentials)
    if user_id is None:
        raise Unauthorized("Invalid or expired token")
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise Unauthorized("Account disabled")
    return user


@dataclass
class OrgContext:
    user: User
    org: Organization
    role: Role
    platform: str
    db: Session

    def require(self, perm: Perm) -> None:
        if not has_perm(self.role, perm):
            raise Forbidden(f"Role '{self.role}' lacks permission '{perm}'")


def get_org_context(
    x_org_id: str | None = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    platform: str = Depends(client_platform),
) -> OrgContext:
    if not x_org_id:
        raise Forbidden("X-Org-Id header required")
    try:
        org_id = uuid.UUID(x_org_id)
    except ValueError as e:
        raise Forbidden("Invalid X-Org-Id") from e
    m = db.scalars(select(Membership).where(Membership.user_id == user.id, Membership.org_id == org_id)).first()
    if m is None:
        raise NotFound("Organization")
    org = db.get(Organization, org_id)
    if org.is_suspended:
        raise Forbidden("Organization is suspended")
    return OrgContext(user=user, org=org, role=Role(m.role), platform=platform, db=db)


def require(perm: Perm):
    def dep(ctx: OrgContext = Depends(get_org_context)) -> OrgContext:
        ctx.require(perm)
        return ctx

    return dep


def require_staff(user: User = Depends(get_current_user)) -> User:
    """The platform owner, or support staff (sees every farm and may sign in as a customer; no money, no settings)."""
    if not (user.is_superadmin or user.platform_role == "support"):
        raise Forbidden("Platform staff access required")
    return user


def require_superadmin(user: User = Depends(get_current_user)) -> User:
    if not user.is_superadmin:
        raise Forbidden("Platform owner access required")
    return user


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "unknown")


def get_owned(db: Session, model, obj_id: uuid.UUID, org_id: uuid.UUID, what: str):
    """Fetch a tenant row; 404 when it belongs to another tenant."""
    obj = db.get(model, obj_id)
    if obj is None or obj.org_id != org_id:
        raise NotFound(what)
    return obj
