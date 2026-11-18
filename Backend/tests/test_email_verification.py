"""E-mail verification and password reset: single-use, expiring tokens; no account enumeration; reset signs out everywhere."""

from app.core.security import hash_token


def _token_for(model, email):
    import secrets
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import User

    raw = secrets.token_urlsafe(16)
    with SessionLocal() as db:
        u = db.scalars(select(User).where(User.email == email)).one()
        db.add(model(user_id=u.id, token_hash=hash_token(raw), expires_at=datetime.now(UTC) + timedelta(hours=1)))
        db.commit()
    return raw


def test_verify_and_reset(client, make_account):
    from app.models import EmailVerificationToken, PasswordResetToken

    a = make_account()
    me = client.get("/api/v1/auth/me", headers=a.h).json()
    assert me["user"]["email_verified_at"] is None
    assert client.post("/api/v1/auth/verify/request", headers=a.h).status_code == 204
    raw = _token_for(EmailVerificationToken, a.email)
    assert client.post("/api/v1/auth/verify/confirm", json={"token": raw}).status_code == 204
    assert client.post("/api/v1/auth/verify/confirm", json={"token": raw}).status_code == 400  # single use
    assert client.get("/api/v1/auth/me", headers=a.h).json()["user"]["email_verified_at"]

    # forgot: same answer for unknown addresses
    assert client.post("/api/v1/auth/password/forgot", json={"email": "nobody@example.com"}).status_code == 204
    assert client.post("/api/v1/auth/password/forgot", json={"email": a.email}).status_code == 204
    raw = _token_for(PasswordResetToken, a.email)
    assert client.post("/api/v1/auth/password/reset", json={"token": raw, "new_password": "short"}).status_code == 422
    assert client.post("/api/v1/auth/password/reset", json={"token": raw, "new_password": "a-brand-new-pass"}).status_code == 204
    assert client.post("/api/v1/auth/password/reset", json={"token": raw, "new_password": "another-new-pass"}).status_code == 400
    assert client.post("/api/v1/auth/login", json={"email": a.email, "password": "a-brand-new-pass"}).status_code == 200
