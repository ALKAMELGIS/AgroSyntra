"""Unexpected errors, kept where the owner can see them (Admin → Errors) and, when SENTRY_DSN is set, sent to Sentry.

Server errors come from the API's last-resort exception handler; browser errors from the web app (window errors and
unhandled promise rejections, POST /client-errors). The same error within a day is one row with a count. Rows are kept
30 days. Recording never raises: a broken error log must not break the request that hit the error.
"""

from __future__ import annotations

import hashlib
import logging
import re
import uuid
from datetime import timedelta

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.db.base import utcnow
from app.db.session import SessionLocal
from app.models import ErrorReport

settings = get_settings()
log = logging.getLogger("agrosyntra.errors")
KEEP_DAYS = 30
_IDS = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b\d+\b", re.I)
_sentry = False


def init_sentry() -> None:
    """Sentry for the API when SENTRY_DSN is set (and the package is installed): errors only, no personal data."""
    global _sentry
    if not settings.sentry_dsn:
        return
    try:
        import sentry_sdk

        sentry_sdk.init(dsn=settings.sentry_dsn, environment=settings.env, release=settings.release or None, traces_sample_rate=0.0, send_default_pii=False)
        _sentry = True
        log.info("Sentry error reporting on")
    except Exception:  # noqa: BLE001 — optional
        log.warning("SENTRY_DSN is set but sentry-sdk could not start", exc_info=True)


def _clip(s: str | None, n: int) -> str | None:
    return None if s is None else s[:n]


def fingerprint(source: str, kind: str, message: str, where: str | None) -> str:
    """Same error = same kind, message and place, with ids and numbers left out (one row per bug, not per field)."""
    norm = _IDS.sub("#", f"{source}|{kind}|{message[:300]}|{(where or '').split('?')[0]}")
    return hashlib.sha1(norm.encode()).hexdigest()


def record(
    source: str,
    kind: str,
    message: str,
    *,
    detail: str | None = None,
    where: str | None = None,
    ref: str | None = None,
    release: str | None = None,
    user_agent: str | None = None,
    user_id: uuid.UUID | None = None,
    org_id: uuid.UUID | None = None,
) -> None:
    try:
        fp = fingerprint(source, kind, message, where)
        now = utcnow()
        with SessionLocal() as db:
            row = db.scalars(select(ErrorReport).where(ErrorReport.fingerprint == fp, ErrorReport.last_at >= now - timedelta(days=1)).order_by(ErrorReport.last_at.desc()).limit(1)).first()
            if row:
                row.count += 1
                row.last_at = now
                row.ref = ref or row.ref
                row.detail = _clip(detail, 8000) or row.detail
            else:
                db.add(
                    ErrorReport(
                        source=source,
                        fingerprint=fp,
                        kind=_clip(kind, 120) or "Error",
                        message=_clip(message, 2000) or "",
                        detail=_clip(detail, 8000),
                        where=_clip(where, 500),
                        ref=ref,
                        release=_clip(release, 40),
                        user_agent=_clip(user_agent, 300),
                        user_id=user_id,
                        org_id=org_id,
                        last_at=now,
                    )
                )
                if hash(fp) % 50 == 0:  # now and then, drop what is older than the keep window
                    db.execute(delete(ErrorReport).where(ErrorReport.last_at < now - timedelta(days=KEEP_DAYS)))
            db.commit()
    except Exception:  # noqa: BLE001 — never let the error log fail a request
        log.warning("could not record an error report", exc_info=True)
    if _sentry and source == "browser":
        try:
            import sentry_sdk

            with sentry_sdk.new_scope() as scope:
                scope.set_tag("source", "browser")
                scope.set_context("browser", {"where": where, "release": release, "user_agent": user_agent})
                sentry_sdk.capture_message(f"[browser] {kind}: {message[:300]}", level="error")
        except Exception:  # noqa: BLE001
            pass
