"""John Deere Operations Center API client for one connected account.

- OAuth 2.0 authorization code with PKCE, refresh tokens (offline_access), revoke on disconnect.
- Refreshes are serialised per connection and the newest tokens are saved the moment they arrive: John Deere may rotate
  the refresh token, and losing the new one would silently disconnect the customer.
- Retries rate limits (429, honouring Retry-After) and transient 5xx errors; follows `nextPage` links.
- Errors are typed so the sync can tell "sign in again" from "grant access to this organisation" from "try later".
"""

from __future__ import annotations

import base64
import hashlib
import logging
import secrets as pysecrets
import threading
import time
from collections import defaultdict
from typing import Any
from urllib.parse import urlencode

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FleetConnection
from app.services.deere import app as deere_app
from app.services.fleet.secrets import seal, unseal

log = logging.getLogger("agrosyntra.deere")
JSON = "application/vnd.deere.axiom.v3+json"
TIMEOUT = httpx.Timeout(40.0, connect=10.0)
MAX_PAGES = 400
_TRANSPORT: dict[str, httpx.BaseTransport] = {}  # tests plug an httpx.MockTransport in under "deere"
_refresh_locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)
TOKEN_KEYS = ("access_token", "refresh_token", "expires_at", "scope", "id_token_sub")


class DeereError(Exception):
    """Talking to John Deere failed (shown on the connection)."""


class DeereAuthError(DeereError):
    """The account must sign in again (refresh token revoked / expired, access removed)."""


class DeereAccessError(DeereError):
    """John Deere refused this resource (organisation not shared with AgroSyntra, or a permission missing)."""


class DeereNotFound(DeereError):
    pass


def transport() -> httpx.BaseTransport | None:
    return _TRANSPORT.get("deere")


# ------------------------------------------------------------------ authorisation
def pkce_pair() -> tuple[str, str]:
    verifier = pysecrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge


def authorize_url(cfg: dict, state: str, challenge: str) -> str:
    q = {"response_type": "code", "client_id": cfg["client_id"], "redirect_uri": deere_app.redirect_uri(), "scope": cfg["scopes"], "state": state, "code_challenge": challenge, "code_challenge_method": "S256"}
    return f"{deere_app.AUTHORIZE}?{urlencode(q)}"


def _token_request(cfg: dict, data: dict) -> dict:
    try:
        with httpx.Client(timeout=TIMEOUT, transport=transport()) as c:
            r = c.post(deere_app.TOKEN, data=data, auth=(cfg["client_id"], cfg["client_secret"]), headers={"Accept": "application/json"})
    except httpx.HTTPError as e:
        raise DeereError(f"John Deere sign-in unreachable: {e}") from e
    if r.status_code >= 400:
        try:
            err = r.json()
        except ValueError:
            err = {}
        code = str(err.get("error") or r.status_code)
        if code in ("invalid_grant", "invalid_token", "access_denied") or r.status_code in (400, 401):
            raise DeereAuthError(f"John Deere ended the sign-in ({code}) — connect again")
        raise DeereError(f"John Deere sign-in failed ({code})")
    t = r.json()
    if not t.get("access_token"):
        raise DeereError("John Deere did not return an access token")
    return {
        "access_token": t["access_token"],
        "refresh_token": t.get("refresh_token"),
        "expires_at": time.time() + float(t.get("expires_in") or 3600),
        "scope": t.get("scope") or data.get("scope") or cfg["scopes"],
    }


def exchange_code(cfg: dict, code: str, verifier: str) -> dict:
    return _token_request(cfg, {"grant_type": "authorization_code", "code": code, "redirect_uri": deere_app.redirect_uri(), "code_verifier": verifier})


def userinfo(cfg: dict, access_token: str) -> dict:
    """Name / e-mail of the signed-in John Deere user (best effort)."""
    try:
        with httpx.Client(timeout=TIMEOUT, transport=transport()) as c:
            r = c.get(deere_app.USERINFO, headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"})
        if r.status_code == 200:
            u = r.json()
            name = u.get("name") or " ".join(x for x in (u.get("given_name"), u.get("family_name")) if x) or u.get("preferred_username") or ""
            return {"name": str(name)[:200], "email": str(u.get("email") or u.get("preferred_username") or "")[:200], "sub": str(u.get("sub") or "")[:120]}
    except (httpx.HTTPError, ValueError):
        pass
    return {}


def revoke(cfg: dict, token: str | None, hint: str = "refresh_token") -> bool:
    if not token:
        return False
    try:
        with httpx.Client(timeout=TIMEOUT, transport=transport()) as c:
            r = c.post(deere_app.REVOKE, data={"token": token, "token_type_hint": hint}, auth=(cfg["client_id"], cfg["client_secret"]))
        return r.status_code < 400
    except httpx.HTTPError:
        return False


def save_tokens(db: Session, conn: FleetConnection, tokens: dict) -> None:
    """Persist new tokens at once (their own commit) — keep only token fields, never the application secret."""
    cur = unseal(conn.secret_enc)
    cur.update({k: v for k, v in tokens.items() if k in TOKEN_KEYS and v is not None})
    cur.pop("client_secret", None)
    conn.secret_enc = seal(cur)
    cfg = dict(conn.config or {})
    cfg["token_refreshed_at"] = time.time()
    conn.config = cfg
    db.commit()


def refresh_tokens(db: Session, conn: FleetConnection, cfg: dict, force: bool = False) -> dict:
    """Fresh access token for the connection (serialised per connection; re-reads the stored tokens first, so a refresh done by
    another worker a moment ago is reused instead of spending the rotated refresh token twice)."""
    with _refresh_locks[str(conn.id)]:
        stored = unseal(db.scalar(select(FleetConnection.secret_enc).where(FleetConnection.id == conn.id)) or conn.secret_enc)
        if not force and stored.get("access_token") and float(stored.get("expires_at") or 0) > time.time() + 120:
            return stored
        if not stored.get("refresh_token"):
            raise DeereAuthError("John Deere sign-in has no refresh token — connect again")
        t = _token_request(cfg, {"grant_type": "refresh_token", "refresh_token": stored["refresh_token"], "scope": stored.get("scope") or cfg["scopes"]})
        if not t.get("refresh_token"):
            t["refresh_token"] = stored["refresh_token"]
        save_tokens(db, conn, t)
        return {**stored, **t}


class DeereClient:
    """API calls for one connection (one John Deere account); tokens are refreshed as needed."""

    def __init__(self, db: Session, conn: FleetConnection, cfg: dict | None = None):
        self.db, self.conn = db, conn
        self.cfg = cfg or deere_app.require(db)
        self.base = (conn.config or {}).get("api_base") or self.cfg["api_base"]
        self.tokens = unseal(conn.secret_enc)
        self.calls = 0

    # ---- tokens
    def ensure_token(self, force: bool = False) -> str:
        if force or not self.tokens.get("access_token") or float(self.tokens.get("expires_at") or 0) < time.time() + 60:
            self.tokens = refresh_tokens(self.db, self.conn, self.cfg, force=force)
        return self.tokens["access_token"]

    # ---- HTTP
    def _url(self, path: str) -> str:
        return path if path.startswith("http") else f"{self.base}{path if path.startswith('/') else '/' + path}"

    def request(self, method: str, path: str, *, params: dict | None = None, accept: str = JSON, ok404: bool = False, raw: bool = False, follow_redirects: bool = True) -> Any:
        url = self._url(path)
        refreshed = False
        for attempt in range(5):
            tok = self.ensure_token()
            try:
                with httpx.Client(timeout=TIMEOUT, transport=transport(), follow_redirects=follow_redirects) as c:
                    r = c.request(method, url, params=params, headers={"Authorization": f"Bearer {tok}", "Accept": accept})
            except httpx.HTTPError as e:
                if attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise DeereError(f"John Deere unreachable: {e}") from e
            self.calls += 1
            if r.status_code == 401 and not refreshed:
                refreshed = True
                self.ensure_token(force=True)
                continue
            if r.status_code == 429 or r.status_code >= 500:
                if attempt < 4:
                    wait = r.headers.get("Retry-After")
                    time.sleep(min(30.0, float(wait)) if wait and wait.replace(".", "", 1).isdigit() else min(20.0, 2.0**attempt))
                    continue
                raise DeereError("John Deere is busy — the sync will try again" if r.status_code == 429 else f"John Deere error {r.status_code}")
            if r.status_code == 401:
                raise DeereAuthError("John Deere no longer accepts this sign-in — connect again")
            if r.status_code == 403:
                raise DeereAccessError("John Deere refused access — check that the organisation is shared with AgroSyntra and the permissions were granted")
            if r.status_code == 404:
                if ok404:
                    return None
                raise DeereNotFound(f"Not found in John Deere: {url.replace(self.base, '')}")
            if r.status_code >= 400:
                raise DeereError(f"John Deere error {r.status_code}: {r.text[:200]}")
            if raw:
                return r
            if not r.content:
                return {}
            try:
                return r.json()
            except ValueError as e:
                raise DeereError("John Deere sent an unreadable answer") from e
        raise DeereError("John Deere did not answer")

    def get(self, path: str, **kw) -> Any:
        return self.request("GET", path, **kw)

    def pages(self, path: str, params: dict | None = None) -> list[dict]:
        out: list[dict] = []
        url, p = path, params
        for _ in range(MAX_PAGES):
            data = self.get(url, params=p) or {}
            out += [v for v in (data.get("values") or []) if isinstance(v, dict)]
            nxt = next((ln.get("uri") for ln in data.get("links") or [] if isinstance(ln, dict) and ln.get("rel") == "nextPage"), None)
            if not nxt:
                break
            url, p = nxt, None
        return out

    # ---- resources
    def organizations(self) -> list[dict]:
        return self.pages("/organizations")

    def fields(self, org_id: str) -> list[dict]:
        try:
            return self.pages(f"/organizations/{org_id}/fields", {"embed": "clients,farms,boundaries", "recordFilter": "all"})
        except DeereError as e:
            if isinstance(e, (DeereAuthError, DeereAccessError)):
                raise
            return self.pages(f"/organizations/{org_id}/fields")  # older accounts reject some embeds

    def boundaries(self, org_id: str, field_id: str) -> list[dict]:
        try:
            return self.pages(f"/organizations/{org_id}/fields/{field_id}/boundaries")
        except DeereNotFound:
            return []

    def field_operations(self, org_id: str, field_id: str, season: str | None = None) -> list[dict]:
        params = {"cropSeason": season} if season else None
        try:
            return self.pages(f"/organizations/{org_id}/fields/{field_id}/fieldOperations", params)
        except DeereNotFound:
            return []

    def measurements(self, op_id: str) -> list[dict]:
        try:
            return self.pages(f"/fieldOperations/{op_id}/measurementTypes")
        except (DeereNotFound, DeereAccessError):
            return []

    def operation_shapefile(self, op_id: str) -> bytes | None:
        """Point shapefile (zip) of the operation; None while Operations Center is still preparing it (HTTP 202)."""
        r = self.request("GET", f"/fieldOps/{op_id}", params={"shapeType": "Point", "resolution": "EachSensor"}, accept="application/zip", raw=True)
        if r.status_code == 202:
            return None
        return r.content
