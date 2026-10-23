from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import client_ip, client_platform, get_current_user
from app.core.config import get_settings
from app.core.errors import BadRequest, Conflict, Forbidden, TooManyRequests, Unauthorized
from app.core.permissions import ROLE_PERMISSIONS, Role
from app.core.ratelimit import limiter
from app.core.security import create_access_token, hash_password, hash_token, new_refresh_token, verify_password
from app.db.session import get_db
from app.models import Membership, Organization, RefreshToken, User
from app.schemas.common import LoginIn, MembershipOut, MeOut, MeUpdate, PasswordChange, RefreshIn, RegisterIn, TokenOut, UserOut
from app.services import billing
from app.services.audit import audit
from app.services.settings_store import get_setting

router = APIRouter(prefix="/auth", tags=["auth"])


def _issue(db: Session, user: User, platform: str) -> TokenOut:
    s = get_settings()
    raw, digest = new_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=digest, platform=platform,
                        expires_at=datetime.now(UTC) + timedelta(days=s.refresh_token_days)))
    return TokenOut(access_token=create_access_token(user.id), refresh_token=raw, expires_in=s.access_token_minutes * 60)


def me_payload(db: Session, user: User) -> MeOut:
    rows = db.execute(select(Membership, Organization).join(Organization, Organization.id == Membership.org_id)
                      .where(Membership.user_id == user.id).order_by(Organization.name)).all()
    return MeOut(user=UserOut.model_validate(user), memberships=[
        MembershipOut(org_id=o.id, org_name=o.name, role=m.role, permissions=sorted(p.value for p in ROLE_PERMISSIONS[Role(m.role)]))
        for m, o in rows])


@router.post("/register", response_model=TokenOut, status_code=201)
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    if not get_setting(db, "signup_enabled"):
        raise Forbidden("Sign-up is currently disabled")
    if not limiter.allow(f"register:{client_ip(request)}", 5):
        raise TooManyRequests("Too many sign-up attempts")
    email = body.email.lower()
    if db.scalars(select(User).where(User.email == email)).first():
        raise Conflict("An account with this email already exists")
    user = User(email=email, password_hash=hash_password(body.password), full_name=body.full_name)
    org = Organization(name=body.org_name, country=body.country.upper() if body.country else None, billing_email=email)
    db.add_all([user, org])
    db.flush()
    db.add(Membership(user_id=user.id, org_id=org.id, role=Role.owner))
    billing.provision_org(db, org)
    audit(db, "user.registered", actor_id=user.id, org_id=org.id, ip=client_ip(request))
    tokens = _issue(db, user, platform)
    db.commit()
    return tokens


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    email = body.email.lower()
    s = get_settings()
    if not limiter.allow(f"login:{client_ip(request)}:{email}", s.login_rate_limit_per_minute):
        raise TooManyRequests("Too many login attempts, try again in a minute")
    user = db.scalars(select(User).where(User.email == email)).first()
    if user is None or not verify_password(body.password, user.password_hash):
        raise Unauthorized("Invalid email or password")
    if not user.is_active:
        raise Forbidden("Account disabled")
    user.last_login_at = datetime.now(UTC)
    tokens = _issue(db, user, platform)
    audit(db, "user.login", actor_id=user.id, ip=client_ip(request), data={"platform": platform})
    db.commit()
    return tokens


@router.post("/refresh", response_model=TokenOut)
def refresh(body: RefreshIn, db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    row = db.scalars(select(RefreshToken).where(RefreshToken.token_hash == hash_token(body.refresh_token)).with_for_update()).first()
    now = datetime.now(UTC)
    if row is None:
        raise Unauthorized("Invalid refresh token")
    if row.revoked_at is not None:
        # Reuse of a rotated token: revoke the whole family for safety.
        for t in db.scalars(select(RefreshToken).where(RefreshToken.user_id == row.user_id, RefreshToken.revoked_at.is_(None))):
            t.revoked_at = now
        db.commit()
        raise Unauthorized("Refresh token reuse detected; please sign in again")
    if row.expires_at < now:
        raise Unauthorized("Refresh token expired")
    user = db.get(User, row.user_id)
    if not user or not user.is_active:
        raise Unauthorized("Account disabled")
    row.revoked_at = now
    tokens = _issue(db, user, platform)
    db.commit()
    return tokens


@router.post("/logout", status_code=204)
def logout(body: RefreshIn, db: Session = Depends(get_db)):
    row = db.scalars(select(RefreshToken).where(RefreshToken.token_hash == hash_token(body.refresh_token))).first()
    if row and row.revoked_at is None:
        row.revoked_at = datetime.now(UTC)
        db.commit()


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return me_payload(db, user)


@router.patch("/me", response_model=MeOut)
def update_me(body: MeUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(user, k, v)
    db.commit()
    return me_payload(db, user)


@router.post("/change-password", status_code=204)
def change_password(body: PasswordChange, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise BadRequest("Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    now = datetime.now(UTC)
    for t in db.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))):
        t.revoked_at = now
    audit(db, "user.password_changed", actor_id=user.id)
    db.commit()
