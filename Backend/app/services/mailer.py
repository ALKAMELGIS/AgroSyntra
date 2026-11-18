"""Outgoing e-mail. The server set in Admin → E-mail wins; otherwise the SMTP_* environment settings are used."""

from __future__ import annotations

import smtplib
from email.message import EmailMessage

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.services.fleet.secrets import seal, unseal
from app.services.settings_store import get_setting, set_setting


class MailNotConfigured(Exception):
    pass


def config(db: Session) -> dict:
    p = get_setting(db, "smtp") or {}
    if p.get("host"):
        return {
            "host": p["host"],
            "port": int(p.get("port") or 587),
            "user": p.get("user") or "",
            "password": unseal(p.get("password_enc")).get("p", ""),
            "sender": p.get("sender") or get_settings().smtp_from,
            "tls": bool(p.get("tls", True)),
            "source": "admin",
        }
    s = get_settings()
    return {
        "host": s.smtp_host or "",
        "port": s.smtp_port,
        "user": s.smtp_user or "",
        "password": s.smtp_password or "",
        "sender": s.smtp_from,
        "tls": s.smtp_tls,
        "source": "environment" if s.smtp_host else None,
    }


def configured(db: Session) -> bool:
    return bool(config(db)["host"])


def public_config(db: Session) -> dict:
    """What the admin screen shows — never the password."""
    p = get_setting(db, "smtp") or {}
    c = config(db)
    return {
        "host": p.get("host") or "",
        "port": int(p.get("port") or 587),
        "user": p.get("user") or "",
        "sender": p.get("sender") or "",
        "tls": bool(p.get("tls", True)),
        "has_password": bool(p.get("password_enc")),
        "active_source": c["source"],
    }


def save_config(db: Session, body: dict) -> None:
    cur = get_setting(db, "smtp") or {}
    new = {
        "host": (body.get("host") or "").strip(),
        "port": int(body.get("port") or 587),
        "user": (body.get("user") or "").strip(),
        "sender": (body.get("sender") or "").strip(),
        "tls": bool(body.get("tls", True)),
        "password_enc": cur.get("password_enc"),
    }
    if body.get("password"):
        new["password_enc"] = seal({"p": body["password"]})
    if body.get("clear_password"):
        new["password_enc"] = None
    set_setting(db, "smtp", new)


def send(db: Session, to: list[str], subject: str, text: str, html: str | None = None, attachments: list[tuple[str, bytes, str]] | None = None) -> None:
    c = config(db)
    if not c["host"]:
        raise MailNotConfigured("No e-mail server is set up — an administrator can add one in Admin → E-mail.")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = c["sender"], ", ".join(to), subject
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    for name, data, mime in attachments or []:
        main, _, sub = mime.partition("/")
        msg.add_attachment(data, maintype=main, subtype=sub, filename=name)
    with smtplib.SMTP(c["host"], c["port"], timeout=30) as smtp:
        if c["tls"]:
            smtp.starttls()
        if c["user"]:
            smtp.login(c["user"], c["password"])
        smtp.send_message(msg)
