"""Continue with Google / GitHub: sign-in by redirect (OAuth 2.0 authorization code).

1. The web app opens  GET /auth/oauth/{provider}/start?return=<its sign-in page>
   → a signed state (provider, return page, nonce) and a cookie holding the nonce, then the provider's consent page.
2. The provider sends the browser to  GET /auth/oauth/{provider}/callback?code&state
   → the state and cookie are checked, the code becomes the provider's verified e-mail, the account is found or made,
   and the browser goes back to the return page with a one-time code (?oauth=…), or with ?oauth_error=… .
3. The web app exchanges that code once:  POST /auth/oauth/exchange  → the session (access + refresh token).
The provider's tokens are used once, on the server, and never kept or shown to the browser.
"""
import re
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode, urlsplit

import httpx
import jwt
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import client_ip, client_platform
from app.api.v1.auth import _issue, _new_farm
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound, TooManyRequests, Unauthorized
from app.core.ratelimit import limiter
from app.core.security import hash_password, hash_token
from app.db.session import get_db
from app.models import OAuthCode, User
from app.schemas.common import TokenOut
from app.services.audit import audit
from app.services.settings_store import get_setting

router = APIRouter(prefix="/auth/oauth", tags=["auth"])

COOKIE = "ags_oauth"
STATE_MINUTES = 10
CODE_SECONDS = 120

PROVIDERS = {
    "google": {
        "authorize": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "scope": "openid email profile",
    },
    "github": {
        "authorize": "https://github.com/login/oauth/authorize",
        "token": "https://github.com/login/oauth/access_token",
        "scope": "read:user user:email",
    },
}


def credentials(db: Session, provider: str) -> tuple[str, str] | None:
    """The OAuth client of a provider, or None when it is not set up (the button then says so)."""
    s = get_settings()
    if provider == "google":
        cid = s.google_client_id or get_setting(db, "google_client_id") or ""
        sec = s.google_client_secret or ""
    elif provider == "github":
        cid, sec = s.github_client_id or "", s.github_client_secret or ""
    else:
        return None
    return (cid, sec) if cid and sec else None


def ready(db: Session) -> dict[str, bool]:
    return {p: credentials(db, p) is not None for p in PROVIDERS}


def _redirect_uri(provider: str) -> str:
    return f"{get_settings().public_api_url.rstrip('/')}{get_settings().api_prefix}/auth/oauth/{provider}/callback"


def _allowed_return(url: str) -> bool:
    """Only the platform's own web addresses: never send a sign-in code to another site."""
    s = get_settings()
    parts = urlsplit(url)
    if parts.scheme not in ("https", "http") or not parts.netloc:
        return False
    origin = f"{parts.scheme}://{parts.netloc}"
    allowed = {o.rstrip("/") for o in [*s.cors_origins, s.public_web_url]}
    return origin in allowed or bool(s.cors_origin_regex and re.fullmatch(s.cors_origin_regex, origin))


def _back(return_to: str, **params: str) -> RedirectResponse:
    sep = "&" if "?" in return_to else "?"
    r = RedirectResponse(f"{return_to}{sep}{urlencode(params)}", status_code=303)
    r.delete_cookie(COOKIE, path=f"{get_settings().api_prefix}/auth/oauth")
    return r


@router.get("/{provider}/start")
def start(provider: str, request: Request, db: Session = Depends(get_db), return_to: str = Query("", alias="return")):
    if provider not in PROVIDERS:
        raise NotFound("Sign-in provider")
    if not _allowed_return(return_to):
        raise BadRequest("This page cannot receive a sign-in")
    creds = credentials(db, provider)
    if not creds:
        return _back(return_to, oauth_error=f"{provider}_not_set_up")
    if not limiter.allow(f"oauth:{client_ip(request)}", 30):
        raise TooManyRequests("Too many attempts, try again in a minute")
    s = get_settings()
    nonce = secrets.token_urlsafe(24)
    state = jwt.encode({"p": provider, "r": return_to, "n": nonce, "exp": datetime.now(UTC) + timedelta(minutes=STATE_MINUTES)},
                       s.jwt_secret, algorithm=s.jwt_algorithm)
    p = PROVIDERS[provider]
    q = {"client_id": creds[0], "redirect_uri": _redirect_uri(provider), "scope": p["scope"], "state": state, "response_type": "code"}
    if provider == "google":
        q["prompt"] = "select_account"
    else:
        q["allow_signup"] = "true"
    r = RedirectResponse(f"{p['authorize']}?{urlencode(q)}", status_code=303)
    # the nonce ties the callback to this browser (no one can make you sign in to their account with their own link)
    r.set_cookie(COOKIE, nonce, max_age=STATE_MINUTES * 60, httponly=True, secure=s.public_api_url.startswith("https"),
                 samesite="lax", path=f"{s.api_prefix}/auth/oauth")
    return r


def _profile(provider: str, code: str, creds: tuple[str, str]) -> tuple[str, str, str]:
    """(provider's user id, verified e-mail, name) for this authorization code."""
    p = PROVIDERS[provider]
    data = {"client_id": creds[0], "client_secret": creds[1], "code": code, "redirect_uri": _redirect_uri(provider), "grant_type": "authorization_code"}
    with httpx.Client(timeout=15, headers={"Accept": "application/json", "User-Agent": "AgroSyntra"}) as c:
        t = c.post(p["token"], data=data)
        token = t.json().get("access_token") if t.status_code == 200 else None
        if not token:
            raise Unauthorized("sign_in_refused")
        auth = {"Authorization": f"Bearer {token}"}
        if provider == "google":
            u = c.get("https://openidconnect.googleapis.com/v1/userinfo", headers=auth).json()
            if not u.get("email") or not u.get("email_verified"):
                raise Unauthorized("email_not_verified")
            return str(u["sub"]), u["email"].lower(), u.get("name") or ""
        u = c.get("https://api.github.com/user", headers=auth).json()
        emails = c.get("https://api.github.com/user/emails", headers=auth).json()
        primary = next((e for e in emails if isinstance(e, dict) and e.get("primary") and e.get("verified")), None) \
            or next((e for e in emails if isinstance(e, dict) and e.get("verified")), None)
        if not primary or not u.get("id"):
            raise Unauthorized("email_not_verified")
        return str(u["id"]), primary["email"].lower(), u.get("name") or u.get("login") or ""


@router.get("/{provider}/callback")
def callback(provider: str, request: Request, db: Session = Depends(get_db)):
    s = get_settings()
    try:
        st = jwt.decode(request.query_params.get("state", ""), s.jwt_secret, algorithms=[s.jwt_algorithm])
    except jwt.PyJWTError as e:
        raise BadRequest("This sign-in link has expired, start again") from e
    return_to = st.get("r", "")
    if st.get("p") != provider or not _allowed_return(return_to):
        raise BadRequest("This sign-in link is not valid")
    if not secrets.compare_digest(request.cookies.get(COOKIE, ""), st.get("n", "")):
        return _back(return_to, oauth_error="expired")
    if request.query_params.get("error") or not request.query_params.get("code"):
        return _back(return_to, oauth_error="cancelled")
    creds = credentials(db, provider)
    if not creds:
        return _back(return_to, oauth_error=f"{provider}_not_set_up")
    try:
        ext_id, email, name = _profile(provider, request.query_params["code"], creds)
    except Unauthorized as e:
        return _back(return_to, oauth_error=str(e.detail.get("message")) if isinstance(e.detail, dict) else "sign_in_refused")
    except (httpx.HTTPError, ValueError):
        return _back(return_to, oauth_error="unreachable")

    col = User.google_sub if provider == "google" else User.github_id
    user = db.scalars(select(User).where(col == ext_id)).first() or db.scalars(select(User).where(User.email == email)).first()
    created = user is None
    if created:
        if not get_setting(db, "signup_enabled"):
            return _back(return_to, oauth_error="signup_disabled")
        user = User(email=email, password_hash=hash_password(secrets.token_urlsafe(32)), full_name=name, email_verified_at=datetime.now(UTC))
        db.add(user)
        _new_farm(db, user, None, None)
        db.flush()
    if not user.is_active:
        return _back(return_to, oauth_error="disabled")
    if user.totp_secret:
        return _back(return_to, oauth_error="two_factor")  # two-step accounts sign in with password and code
    if provider == "google":
        user.google_sub = user.google_sub or ext_id
    else:
        user.github_id = user.github_id or ext_id
    user.email_verified_at = user.email_verified_at or datetime.now(UTC)  # the provider has checked the address
    raw = secrets.token_urlsafe(32)
    db.add(OAuthCode(user_id=user.id, code_hash=hash_token(raw), provider=provider, created=created,
                     expires_at=datetime.now(UTC) + timedelta(seconds=CODE_SECONDS)))
    db.commit()
    return _back(return_to, oauth=raw)


class ExchangeIn(BaseModel):
    code: str


@router.post("/exchange", response_model=TokenOut)
def exchange(body: ExchangeIn, request: Request, db: Session = Depends(get_db), platform: str = Depends(client_platform)):
    if not limiter.allow(f"oauth-exchange:{client_ip(request)}", 30):
        raise TooManyRequests("Too many attempts, try again in a minute")
    row = db.scalars(select(OAuthCode).where(OAuthCode.code_hash == hash_token(body.code))).first()
    now = datetime.now(UTC)
    exp = row.expires_at.replace(tzinfo=row.expires_at.tzinfo or UTC) if row else None
    if not row or row.used_at or exp < now:
        raise Unauthorized("This sign-in has expired, start again")
    row.used_at = now
    user = db.get(User, row.user_id)
    if not user or not user.is_active:
        raise Unauthorized("Account disabled")
    user.last_login_at = now
    tokens = _issue(db, user, platform)
    audit(db, "user.registered" if row.created else "user.login", actor_id=user.id, ip=client_ip(request),
          data={"platform": platform, "via": row.provider})
    db.commit()
    return tokens
