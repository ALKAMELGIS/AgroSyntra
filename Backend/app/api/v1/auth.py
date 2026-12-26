import logging
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import client_ip, client_platform, get_current_user
from app.core.config import get_settings
from app.core import totp
from app.core.errors import BadRequest, Conflict, Forbidden, TooManyRequests, TwoFactorRequired, Unauthorized
from app.core.permissions import ROLE_PERMISSIONS, Role
from app.core.ratelimit import limiter
from app.core.security import create_access_token, hash_password, hash_token, new_refresh_token, verify_password
from app.db.session import get_db
from app.models import EmailVerificationToken, Membership, Organization, PasswordResetToken, RefreshToken, User
from app.schemas.common import (
    ForgotPasswordIn,
    LoginIn,
    MembershipOut,
    MeOut,
    MeUpdate,
    PasswordChange,
    RefreshIn,
    RegisterIn,
    ResetPasswordIn,
    TokenOut,
    UserOut,
    VerifyEmailIn,
)
from app.services import billing, mailer
from app.services.audit import audit
from app.services.settings_store import get_setting

log = logging.getLogger("agrosyntra.auth")
router = APIRouter(prefix="/auth", tags=["auth"])

VERIFY_TOKEN_HOURS = 48
RESET_TOKEN_MINUTES = 60

_VERIFY_TEXT = {
    "en": ("Verify your AgroSyntra e-mail", "Welcome to AgroSyntra. Confirm this is your e-mail address:\n\n{link}\n\nThe link expires in 48 hours."),
    "ar": ("تأكيد البريد الإلكتروني - AgroSyntra", "مرحباً بك في AgroSyntra. لتأكيد بريدك الإلكتروني افتح الرابط التالي:\n\n{link}\n\nينتهي الرابط بعد 48 ساعة."),
}
_RESET_TEXT = {
    "en": ("Reset your AgroSyntra password", "Open this link to choose a new password:\n\n{link}\n\nThe link expires in 60 minutes. If you didn't ask to reset your password, ignore this e-mail."),
    "ar": ("إعادة تعيين كلمة المرور - AgroSyntra", "افتح الرابط التالي لاختيار كلمة مرور جديدة:\n\n{link}\n\nينتهي الرابط بعد 60 دقيقة. إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة."),
}


def _send_verification_email(db: Session, user: User) -> None:
    raw = secrets.token_urlsafe(32)
    db.add(EmailVerificationToken(user_id=user.id, token_hash=hash_token(raw), expires_at=datetime.now(UTC) + timedelta(hours=VERIFY_TOKEN_HOURS)))
    link = f"{get_settings().public_web_url.rstrip('/')}/verify-email?token={raw}"
    subject, body = _VERIFY_TEXT.get(user.locale, _VERIFY_TEXT["en"])
    try:
        mailer.send(db, [user.email], subject, body.format(link=link))
    except mailer.MailNotConfigured:
        log.info("Verification e-mail not sent (no SMTP server configured) for %s", user.email)
    except Exception:  # noqa: BLE001 - a broken SMTP server must never fail registration/login
        log.warning("Verification e-mail failed to send to %s", user.email, exc_info=True)


def _send_reset_email(db: Session, user: User) -> None:
    raw = secrets.token_urlsafe(32)
    db.add(PasswordResetToken(user_id=user.id, token_hash=hash_token(raw), expires_at=datetime.now(UTC) + timedelta(minutes=RESET_TOKEN_MINUTES)))
    link = f"{get_settings().public_web_url.rstrip('/')}/reset-password?token={raw}"
    subject, body = _RESET_TEXT.get(user.locale, _RESET_TEXT["en"])
    try:
        mailer.send(db, [user.email], subject, body.format(link=link))
    except mailer.MailNotConfigured:
        log.info("Password-reset e-mail not sent (no SMTP server configured) for %s", user.email)
    except Exception:  # noqa: BLE001 - never leak SMTP errors through this anti-enumeration endpoint
        log.warning("Password-reset e-mail failed to send to %s", user.email, exc_info=True)


def _issue(db: Session, user: User, platform: str) -> TokenOut:
    s = get_settings()
    raw, digest = new_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=digest, platform=platform, expires_at=datetime.now(UTC) + timedelta(days=s.refresh_token_days)))
    return TokenOut(access_token=create_access_token(user.id), refresh_token=raw, expires_in=s.access_token_minutes * 60)


def me_payload(db: Session, user: User) -> MeOut:
    rows = db.execute(select(Membership, Organization).join(Organization, Organization.id == Membership.org_id).where(Membership.user_id == user.id).order_by(Organization.name)).all()
    from app.services import billing

    def plan_of(org_id):
        plan = billing.current_plan(db, org_id)
        return plan.code, ["*"] if user.is_superadmin else sorted(plan.features or [])

    out = []
    for m, o in rows:
        code, feats = plan_of(o.id)
        out.append(MembershipOut(org_id=o.id, org_name=o.name, role=m.role, permissions=sorted(p.value for p in ROLE_PERMISSIONS[Role(m.role)]), plan=code, features=feats))
    return MeOut(user=UserOut.model_validate(user).model_copy(update={"two_factor": bool(user.totp_secret)}), memberships=out)


def _farm_name(user: User) -> str:
    who = (user.full_name or "").strip() or user.email.split("@")[0]
    return f"{who}'s farm"[:200]


def _new_farm(db: Session, user: User, name: str | None, country: str | None) -> Organization:
    """A new account's own farm, on the trial (billing.provision_org); it is named in the first step after sign-up."""
    db.flush()
    org = Organization(name=(name or "").strip() or _farm_name(user), country=country.upper() if country else None, billing_email=user.email)
    db.add(org)
    db.flush()
    db.add(Membership(user_id=user.id, org_id=org.id, role=Role.owner))
    billing.provision_org(db, org)
    return org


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
    db.add(user)
    org = _new_farm(db, user, body.org_name, body.country)
    if get_settings().local_owner and db.get_bind().dialect.name == "sqlite" and not db.scalar(select(func.count(User.id)).where(User.id != user.id)):
        billing.make_platform_owner(db, user)  # the first account on a single-machine install owns it
    audit(db, "user.registered", actor_id=user.id, org_id=org.id, ip=client_ip(request))
    tokens = _issue(db, user, platform)
    _send_verification_email(db, user)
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
    if user.totp_secret:
        if not body.otp:
            raise TwoFactorRequired("Enter the 6-digit code from your authenticator app")
        if not limiter.allow(f"otp:{user.id}", 6) or not totp.verify(user.totp_secret, body.otp):
            raise Unauthorized("That code is not right, or it has expired")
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


class AccountDeleteIn(BaseModel):
    password: str
    confirm_email: str


@router.post("/me/delete", status_code=204)
def delete_account(body: AccountDeleteIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Close the account for good (App Store 5.1.1(v), Google Play account deletion). Organisations where this person
    is the only member are deleted with all their farm data and files; in shared ones only their membership goes. An
    organisation whose only owner this person is, but which has other members, blocks it: ownership is handed over first."""
    from sqlalchemy import delete as sql_delete

    from app.services import storage

    if (body.confirm_email or "").strip().lower() != user.email.lower():
        raise BadRequest("Type your email address to confirm")
    if not verify_password(body.password, user.password_hash):
        raise BadRequest("Password is incorrect")
    if user.is_superadmin and db.scalar(select(func.count()).select_from(User).where(User.is_superadmin.is_(True), User.id != user.id)) == 0:
        raise Conflict("You are the only platform owner: make another person owner first")
    alone, blocked = [], []
    for m in db.scalars(select(Membership).where(Membership.user_id == user.id)):
        others = list(db.scalars(select(Membership).where(Membership.org_id == m.org_id, Membership.user_id != user.id)))
        if not others:
            alone.append(m.org_id)
        elif m.role == Role.owner and not any(o.role == Role.owner for o in others):
            blocked.append(db.get(Organization, m.org_id).name)
    if blocked:
        raise Conflict("Make another member owner of " + ", ".join(blocked) + " first, or remove the other members")
    audit(db, "user.deleted", actor_id=None, target_type="user", target_id=str(user.id))
    for org_id in alone:
        storage.delete_prefix(f"orgs/{org_id}")
        db.execute(sql_delete(Organization).where(Organization.id == org_id))  # the database cascades to every farm table
    db.execute(sql_delete(User).where(User.id == user.id))
    db.commit()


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


@router.post("/verify/request", status_code=204)
def request_email_verification(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.email_verified_at is not None:
        return
    if not limiter.allow(f"verify-request:{user.id}", 3):
        raise TooManyRequests("Too many verification e-mails requested, try again in a minute")
    _send_verification_email(db, user)
    db.commit()


@router.post("/verify/confirm", status_code=204)
def confirm_email_verification(body: VerifyEmailIn, db: Session = Depends(get_db)):
    row = db.scalars(select(EmailVerificationToken).where(EmailVerificationToken.token_hash == hash_token(body.token))).first()
    if row is None or row.used_at is not None or row.expires_at < datetime.now(UTC):
        raise BadRequest("This verification link is invalid or has expired")
    user = db.get(User, row.user_id)
    if user is None:
        raise BadRequest("This verification link is invalid or has expired")
    row.used_at = datetime.now(UTC)
    if user.email_verified_at is None:
        user.email_verified_at = datetime.now(UTC)
        audit(db, "user.email_verified", actor_id=user.id)
    db.commit()


@router.post("/password/forgot", status_code=204)
def forgot_password(body: ForgotPasswordIn, request: Request, db: Session = Depends(get_db)):
    email = body.email.lower()
    # Same response whether or not the account exists, and whether or not e-mail is configured — never reveal which.
    if limiter.allow(f"forgot-password:{client_ip(request)}:{email}", 5):
        user = db.scalars(select(User).where(User.email == email)).first()
        if user is not None and user.is_active:
            _send_reset_email(db, user)
            db.commit()


@router.post("/password/reset", status_code=204)
def reset_password(body: ResetPasswordIn, db: Session = Depends(get_db)):
    row = db.scalars(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(body.token))).first()
    if row is None or row.used_at is not None or row.expires_at < datetime.now(UTC):
        raise BadRequest("This password-reset link is invalid or has expired")
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise BadRequest("This password-reset link is invalid or has expired")
    row.used_at = datetime.now(UTC)
    user.password_hash = hash_password(body.new_password)
    now = datetime.now(UTC)
    for t in db.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))):
        t.revoked_at = now
    for t in db.scalars(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))):
        t.used_at = now
    audit(db, "user.password_reset", actor_id=user.id)
    db.commit()


# ------------------------------------------------------------------ two-step sign-in (authenticator app)
class OtpIn(BaseModel):
    code: str


@router.post("/2fa/setup")
def two_factor_setup(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A new secret for the authenticator app; it is kept only once confirmed (enable). Shown once."""
    if user.totp_secret:
        raise Conflict("Two-step sign-in is already on")
    secret = totp.new_secret()
    return {"secret": secret, "otpauth_url": totp.otpauth_url(secret, user.email)}


class OtpEnableIn(BaseModel):
    secret: str
    code: str


@router.post("/2fa/enable", status_code=204)
def two_factor_enable(body: OtpEnableIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not totp.verify(body.secret, body.code):
        raise BadRequest("That code is not right: check the time on the phone and try the new code")
    user.totp_secret = body.secret
    audit(db, "user.2fa_enabled", actor_id=user.id)
    db.commit()


@router.post("/2fa/disable", status_code=204)
def two_factor_disable(body: OtpIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not user.totp_secret or not totp.verify(user.totp_secret, body.code):
        raise BadRequest("That code is not right")
    user.totp_secret = None
    audit(db, "user.2fa_disabled", actor_id=user.id)
    db.commit()


# ------------------------------------------------------------------ Continue with Google
@router.get("/providers")
def providers(db: Session = Depends(get_db)):
    """What the sign-in and sign-up pages can offer (no secrets: a Google client ID is public by design)."""
    from app.api.v1.oauth import ready  # sign-in by redirect (Google / GitHub): which providers are set up

    return {"google_client_id": get_setting(db, "google_client_id") or "", "signup_enabled": bool(get_setting(db, "signup_enabled")),
            "oauth": ready(db)}


class GoogleIn(BaseModel):
    credential: str  # the ID token Google's sign-in button returns


def _google_claims(credential: str, client_id: str) -> dict:
    """Google checks its own token (signature, expiry) at its tokeninfo endpoint; we check it was made for us."""
    import httpx

    try:
        r = httpx.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": credential}, timeout=10)
    except httpx.HTTPError as e:
        raise BadRequest("Google could not be reached, try again") from e
    if r.status_code != 200:
        raise Unauthorized("Google did not accept this sign-in")
    c = r.json()
    if c.get("aud") != client_id or c.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise Unauthorized("This Google sign-in was not made for AgroSyntra")
    if str(c.get("email_verified")).lower() != "true" or not c.get("email"):
        raise Unauthorized("Google has not verified this e-mail address")
    return c


@router.post("/google", response_model=TokenOut)
def google(body: GoogleIn, request: Request, db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    client_id = get_setting(db, "google_client_id") or ""
    if not client_id:
        raise BadRequest("Google sign-in is not set up")
    if not limiter.allow(f"google:{client_ip(request)}", 20):
        raise TooManyRequests("Too many attempts, try again in a minute")
    c = _google_claims(body.credential, client_id)
    email, sub = c["email"].lower(), str(c["sub"])
    user = db.scalars(select(User).where(User.google_sub == sub)).first() or db.scalars(select(User).where(User.email == email)).first()
    created = user is None
    if created:
        if not get_setting(db, "signup_enabled"):
            raise Forbidden("Sign-up is currently disabled")
        user = User(email=email, password_hash=hash_password(secrets.token_urlsafe(32)), full_name=c.get("name") or "", email_verified_at=datetime.now(UTC))
        db.add(user)
        _new_farm(db, user, None, None)
    if not user.is_active:
        raise Forbidden("Account disabled")
    if user.totp_secret:
        raise TwoFactorRequired("This account uses two-step sign-in: sign in with your password and code")
    user.google_sub = user.google_sub or sub
    user.email_verified_at = user.email_verified_at or datetime.now(UTC)  # Google has checked the address
    user.last_login_at = datetime.now(UTC)
    tokens = _issue(db, user, platform)
    audit(db, "user.registered" if created else "user.login", actor_id=user.id, ip=client_ip(request), data={"platform": platform, "via": "google"})
    db.commit()
    return tokens
