"""WhatsApp messages through the official WhatsApp Business Cloud API (Meta) or Twilio.

Messages a business starts must use a template approved by Meta. AgroSyntra needs one utility template per language with two
body variables — {{1}} a short heading, {{2}} the details — e.g. "*{{1}}*\\n{{2}}". "Text" mode sends free text instead, which
only works inside the 24-hour window after the farmer wrote to the number (handy for testing and the Twilio sandbox).
"""

from __future__ import annotations

import json
import re

import httpx
from sqlalchemy.orm import Session

from app.services.fleet.secrets import seal, unseal
from app.services.settings_store import get_setting, set_setting

GRAPH = "https://graph.facebook.com/v21.0"
TWILIO = "https://api.twilio.com/2010-04-01"
_TRANSPORT: dict = {}  # tests plug an httpx.MockTransport here
PUBLIC_KEYS = ("provider", "mode", "meta_phone_number_id", "twilio_sid", "twilio_from", "template_ar", "template_en", "lang_code_ar", "lang_code_en")


class WhatsAppError(Exception):
    pass


class WhatsAppNotConfigured(WhatsAppError):
    pass


def phone(raw: str) -> str:
    """'+971 50 123 4567' / '00971501234567' → '+971501234567' (E.164)."""
    s = re.sub(r"[\s\-().]", "", raw or "")
    if s.startswith("00"):
        s = "+" + s[2:]
    if not re.fullmatch(r"\+[1-9]\d{7,14}", s):
        raise WhatsAppError("Enter the number with the country code, e.g. +971 50 123 4567")
    return s


def _cfg(db: Session) -> dict:
    return get_setting(db, "whatsapp") or {}


def configured(db: Session) -> bool:
    c = _cfg(db)
    if c.get("provider") == "meta":
        return bool(c.get("meta_phone_number_id") and c.get("secret_enc"))
    if c.get("provider") == "twilio":
        return bool(c.get("twilio_sid") and c.get("twilio_from") and c.get("secret_enc"))
    return False


def public_config(db: Session) -> dict:
    c = _cfg(db)
    return {**{k: c.get(k) or "" for k in PUBLIC_KEYS}, "mode": c.get("mode") or "template", "has_secret": bool(c.get("secret_enc")), "configured": configured(db)}


def save_config(db: Session, body: dict) -> None:
    cur = _cfg(db)
    prov = body.get("provider") or ""
    if prov not in ("", "meta", "twilio"):
        raise WhatsAppError("Provider must be meta or twilio")
    new = {k: (str(body.get(k) or "").strip()) for k in PUBLIC_KEYS}
    new["mode"] = "text" if body.get("mode") == "text" else "template"
    new["secret_enc"] = None if prov != cur.get("provider") and not body.get("secret") else cur.get("secret_enc")
    if body.get("secret"):
        new["secret_enc"] = seal({"s": body["secret"]})
    if new["twilio_from"] and not new["twilio_from"].startswith("whatsapp:"):
        new["twilio_from"] = "whatsapp:" + phone(new["twilio_from"])
    set_setting(db, "whatsapp", new)


def _clean(s: str, limit: int) -> str:
    """Template variables may not contain new lines, tabs or more than four spaces in a row."""
    s = re.sub(r"\s*\n+\s*", " · ", s or "").replace("\t", " ")
    s = re.sub(r" {4,}", "   ", s).strip()
    return s[: limit - 1] + "…" if len(s) > limit else s


def send(db: Session, to: str, heading: str, details: str, lang: str = "ar") -> str:
    """Send one message; returns the provider's message id."""
    c = _cfg(db)
    if not configured(db):
        raise WhatsAppNotConfigured("WhatsApp is not set up — an administrator can connect it in Admin → Platform settings.")
    secret = unseal(c.get("secret_enc")).get("s", "")
    to = phone(to)
    tpl = c.get(f"template_{lang}") or c.get("template_en") or c.get("template_ar")
    text_mode = c.get("mode") == "text" or not tpl
    try:
        if c["provider"] == "meta":
            body: dict = {"messaging_product": "whatsapp", "to": to.lstrip("+")}
            if text_mode:
                body |= {"type": "text", "text": {"body": f"*{heading}*\n{details}"[:4000], "preview_url": False}}
            else:
                code = c.get(f"lang_code_{lang}") or ("ar" if lang == "ar" else "en")
                body |= {
                    "type": "template",
                    "template": {
                        "name": tpl,
                        "language": {"code": code},
                        "components": [{"type": "body", "parameters": [{"type": "text", "text": _clean(heading, 120)}, {"type": "text", "text": _clean(details, 900)}]}],
                    },
                }
            with httpx.Client(timeout=httpx.Timeout(20, connect=10), transport=_TRANSPORT.get("meta")) as h:
                r = h.post(f"{GRAPH}/{c['meta_phone_number_id']}/messages", json=body, headers={"Authorization": f"Bearer {secret}"})
            if r.status_code >= 400:
                err = (r.json().get("error") or {}) if r.headers.get("content-type", "").startswith("application/json") else {}
                raise WhatsAppError(f"WhatsApp (Meta) {r.status_code}: {err.get('message') or r.text[:200]}")
            return ((r.json().get("messages") or [{}])[0]).get("id", "")
        form = {"From": c["twilio_from"], "To": f"whatsapp:{to}"}
        if text_mode:
            form["Body"] = f"*{heading}*\n{details}"[:1500]
        else:
            form |= {"ContentSid": tpl, "ContentVariables": json.dumps({"1": _clean(heading, 120), "2": _clean(details, 900)}, ensure_ascii=False)}
        with httpx.Client(timeout=httpx.Timeout(20, connect=10), transport=_TRANSPORT.get("twilio")) as h:
            r = h.post(f"{TWILIO}/Accounts/{c['twilio_sid']}/Messages.json", data=form, auth=(c["twilio_sid"], secret))
        if r.status_code >= 400:
            msg = r.json().get("message") if r.headers.get("content-type", "").startswith("application/json") else r.text[:200]
            raise WhatsAppError(f"WhatsApp (Twilio) {r.status_code}: {msg}")
        return r.json().get("sid", "")
    except httpx.HTTPError as e:
        raise WhatsAppError(f"WhatsApp provider unreachable: {e.__class__.__name__}") from e
