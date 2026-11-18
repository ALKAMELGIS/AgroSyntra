"""The platform's John Deere application (one per AgroSyntra installation).

The platform owner registers one application on developer.deere.com and enters its client id / secret in Admin → Platform
settings (or the DEERE_* environment variables). Every customer organisation then connects its own John Deere account with
the official OAuth 2.0 sign-in — customers never see or handle application credentials. The secret is stored sealed and is
never returned by the API.
"""

from __future__ import annotations

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.services.fleet.secrets import seal, unseal
from app.services.settings_store import get_setting, set_setting

AUTH_SERVER = "https://signin.johndeere.com/oauth2/aus78tnlaysMraFhC1t7"
AUTHORIZE = f"{AUTH_SERVER}/v1/authorize"
TOKEN = f"{AUTH_SERVER}/v1/token"
REVOKE = f"{AUTH_SERVER}/v1/revoke"
USERINFO = f"{AUTH_SERVER}/v1/userinfo"
WELL_KNOWN = f"{AUTH_SERVER}/.well-known/oauth-authorization-server"
API = {"production": "https://partnerapi.deere.com/platform", "sandbox": "https://sandboxapi.deere.com/platform"}
CONNECTIONS = "https://connections.deere.com/connections/{client_id}/select-organizations"
# openid/profile: who signed in · offline_access: refresh token (automatic sync) · ag1: fields and boundaries ·
# ag2: field operations (production data) · eq1: machines (fleet) · files: prescriptions to the displays
DEFAULT_SCOPES = "openid profile offline_access ag1 ag2 eq1 files"


class DeereNotConfigured(Exception):
    pass


def redirect_uri() -> str:
    return f"{get_settings().public_api_url.rstrip('/')}/api/v1/integrations/john-deere/callback"


def config(db: Session) -> dict:
    """{client_id, client_secret, environment, scopes, api_base, source} — admin settings first, then the environment."""
    s = get_settings()
    c = get_setting(db, "john_deere") or {}
    if c.get("client_id") and c.get("secret_enc"):
        cid, secret, env, src = c["client_id"], unseal(c["secret_enc"]).get("secret", ""), c.get("environment") or "production", "admin"
    elif s.deere_client_id and s.deere_client_secret:
        cid, secret, env, src = s.deere_client_id, s.deere_client_secret, s.deere_environment or "production", "environment"
    else:
        cid, secret, env, src = c.get("client_id") or "", "", c.get("environment") or "production", None
    env = env if env in API else "production"
    return {
        "client_id": cid,
        "client_secret": secret,
        "environment": env,
        "scopes": (c.get("scopes") or "").strip() or DEFAULT_SCOPES,
        "api_base": API[env],
        "source": src if secret and cid else None,
        "enabled": c.get("enabled", True) is not False,
    }


def configured(db: Session) -> bool:
    c = config(db)
    return bool(c["source"] and c["enabled"])


def require(db: Session) -> dict:
    c = config(db)
    if not c["source"]:
        raise DeereNotConfigured("John Deere isn't set up on this platform yet — the platform owner adds the John Deere application in Admin → Platform settings")
    if not c["enabled"]:
        raise DeereNotConfigured("John Deere connections are switched off on this platform")
    return c


def public_config(db: Session) -> dict:
    c = config(db)
    raw = get_setting(db, "john_deere") or {}
    return {
        "client_id": raw.get("client_id") or (c["client_id"] if c["source"] == "environment" else ""),
        "environment": c["environment"],
        "scopes": raw.get("scopes") or "",
        "default_scopes": DEFAULT_SCOPES,
        "enabled": c["enabled"],
        "has_secret": bool(raw.get("secret_enc")),
        "active_source": c["source"],
        "redirect_uri": redirect_uri(),
        "configured": bool(c["source"] and c["enabled"]),
    }


def save_config(db: Session, body: dict) -> None:
    cur = dict(get_setting(db, "john_deere") or {})
    if "client_id" in body:
        cur["client_id"] = str(body.get("client_id") or "").strip()[:200]
    if body.get("client_secret"):
        cur["secret_enc"] = seal({"secret": str(body["client_secret"]).strip()})
    if body.get("clear_secret"):
        cur["secret_enc"] = None
    if "environment" in body:
        env = str(body.get("environment") or "production")
        if env not in API:
            raise ValueError("Environment must be production or sandbox")
        cur["environment"] = env
    if "scopes" in body:
        sc = " ".join(str(body.get("scopes") or "").split())
        if sc and "offline_access" not in sc.split():
            raise ValueError("Keep offline_access in the scopes — without it connections stop after an hour")
        cur["scopes"] = sc
    if "enabled" in body:
        cur["enabled"] = bool(body["enabled"])
    set_setting(db, "john_deere", cur)


def test(db: Session, transport: httpx.BaseTransport | None = None) -> dict:
    """The sign-in server answers and the application is complete (Deere has no app-only token to try the secret with)."""
    c = config(db)
    if not c["source"]:
        return {"ok": False, "error": "Enter the application's client id and secret"}
    try:
        with httpx.Client(timeout=15, transport=transport) as h:
            r = h.get(WELL_KNOWN)
        if r.status_code >= 400:
            return {"ok": False, "error": f"John Deere sign-in answered {r.status_code}"}
        meta = r.json()
    except (httpx.HTTPError, ValueError) as e:
        return {"ok": False, "error": f"John Deere sign-in unreachable: {e}"}
    return {"ok": True, "environment": c["environment"], "api_base": c["api_base"], "issuer": meta.get("issuer"), "redirect_uri": redirect_uri(), "scopes": c["scopes"]}
