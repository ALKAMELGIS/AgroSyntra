from copy import deepcopy
from typing import Any

from sqlalchemy.orm import Session

from app.models import PlatformSetting

DEFAULTS: dict[str, Any] = {
    "credit_costs": {
        "index_analysis": 1,
        "superres": 2,
        "timeseries": 3,
        "productivity_zones": 5,
        "prescription_export": 2,
        "sampling_plan": 1,
        "report_pdf": 2,
        "trial_analysis": 1,
    },
    "signup_enabled": True,
    # "Continue with Google": the OAuth client ID of a Google Cloud web client (empty = the button is hidden)
    "google_client_id": "",
    "default_plan_code": "free",
    # a new farm starts with every tool for this many days on the trial plan, no card; then the default plan (0 = no trial)
    "trial_days": 14,
    "trial_plan_code": "professional",
    "trial_credits": 300,
    "invoice_prefix": "AGS",
    "tax_rate_percent": 0,
    "company": {"name": "AgroSyntra", "address": "", "tax_id": "", "email": "billing@agrosyntra.app"},
    "maintenance_message": "",
    # outgoing e-mail (report delivery, alerts); the password is stored sealed and never returned by the API
    "smtp": {"host": "", "port": 587, "user": "", "password_enc": None, "sender": "", "tls": True},
    # WhatsApp Business (Meta Cloud API or Twilio); the token is stored sealed and never returned
    "whatsapp": {"provider": "", "mode": "template", "secret_enc": None},
    # satellite imagery: provider order (auto | sentinel_hub | earth_search) and the STAC catalogue (empty = environment)
    "imagery": {"provider": "auto", "stac_url": "", "stac_collection": ""},
    # AI assistant (language model); the API key is stored sealed and never returned
    "assistant": {"provider": "", "model": "claude-sonnet-5-5", "secret_enc": None},
    # John Deere Operations Center application used by every organisation's "Connect John Deere"; the secret is sealed
    "john_deere": {"client_id": "", "secret_enc": None, "environment": "production", "scopes": "", "enabled": True},
}
PRIVATE = {"smtp", "whatsapp", "assistant", "imagery", "john_deere"}  # edited through their own endpoints, never listed with the generic settings


def get_setting(db: Session, key: str) -> Any:
    row = db.get(PlatformSetting, key)
    if row is not None:
        if isinstance(DEFAULTS.get(key), dict) and isinstance(row.value, dict):
            return {**DEFAULTS[key], **row.value}
        return row.value
    return deepcopy(DEFAULTS.get(key))


def set_setting(db: Session, key: str, value: Any) -> None:
    if key not in DEFAULTS:
        raise KeyError(key)
    row = db.get(PlatformSetting, key)
    if row is None:
        db.add(PlatformSetting(key=key, value=value))
    else:
        row.value = value


def all_settings(db: Session) -> dict[str, Any]:
    return {k: get_setting(db, k) for k in DEFAULTS if k not in PRIVATE}


def credit_cost(db: Session, action: str) -> int:
    costs = get_setting(db, "credit_costs")
    if action not in costs:
        raise KeyError(f"No credit cost configured for '{action}'")
    return int(costs[action])
