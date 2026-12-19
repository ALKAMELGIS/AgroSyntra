"""Time-based one-time codes (RFC 6238, the authenticator-app standard: SHA-1, 30 s, 6 digits), without a library."""
import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def code_at(secret: str, t: float, step: int = 30, digits: int = 6) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    mac = hmac.new(key, struct.pack(">Q", int(t // step)), hashlib.sha1).digest()
    o = mac[-1] & 0x0F
    n = (struct.unpack(">I", mac[o : o + 4])[0] & 0x7FFFFFFF) % 10**digits
    return str(n).zfill(digits)


def verify(secret: str, code: str | None, at: float | None = None, window: int = 1) -> bool:
    """True for the current code or one step either side (clocks drift)."""
    code = (code or "").replace(" ", "")
    if not secret or len(code) != 6 or not code.isdigit():
        return False
    t = time.time() if at is None else at
    return any(hmac.compare_digest(code_at(secret, t + i * 30), code) for i in range(-window, window + 1))


def otpauth_url(secret: str, email: str, issuer: str = "AgroSyntra") -> str:
    return f"otpauth://totp/{quote(issuer)}:{quote(email)}?secret={secret}&issuer={quote(issuer)}&digits=6&period=30"
