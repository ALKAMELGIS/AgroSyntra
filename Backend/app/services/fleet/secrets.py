"""Connection credentials are stored encrypted (Fernet, key derived from the server's JWT secret)."""

import base64
import hashlib
import json

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings


def _f() -> Fernet:
    key = hashlib.sha256(("fleet:" + get_settings().jwt_secret).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def seal(d: dict) -> str | None:
    return _f().encrypt(json.dumps(d).encode()).decode() if d else None


def unseal(s: str | None) -> dict:
    if not s:
        return {}
    try:
        return json.loads(_f().decrypt(s.encode()))
    except (InvalidToken, ValueError):
        return {}
