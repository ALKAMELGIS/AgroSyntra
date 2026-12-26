import re
from pathlib import Path
from functools import lru_cache

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


# One .env for the whole repo (its root), with Backend/.env still read if present (it wins); found from this file, not
# from the folder the server was started in, so keys are picked up however the API is launched.
_BACKEND = Path(__file__).resolve().parents[2]
ENV_FILES = (_BACKEND.parent / ".env", _BACKEND / ".env")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILES, env_file_encoding="utf-8", extra="ignore")

    env: str = "development"
    app_name: str = "AgroSyntra API"
    api_prefix: str = "/api/v1"

    # single-machine install (SQLite): the first account owns the installation (admin, top plan, every feature)
    local_owner: bool = True
    # empty → SQLite file in the storage folder (nothing to install). Servers: postgresql+psycopg://user:pass@host:5432/agrosyntra
    database_url: str = ""
    # connections each API worker keeps open (a managed database's pooler has a cap: Supabase Nano 15 per pooler)
    db_pool_size: int = 10
    db_max_overflow: int = 20

    jwt_secret: str = Field(default="change-me-in-production-please-32+chars")
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 30

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:5174"]
    # the web app's public copies call the API from there: GitHub Pages (https://<owner>.github.io) and agrosyntra.org
    cors_origin_regex: str | None = r"https://(alkamelgis\.github\.io|(www\.)?agrosyntra\.org)"

    storage_dir: str = "./storage"
    max_upload_mb: int = 20
    # GIS services on the local network (ArcGIS Enterprise, GeoServer…); unset = allowed on single-machine (SQLite) installs only
    gis_allow_private_urls: bool | None = None

    stac_url: str = "https://earth-search.aws.element84.com/v1"
    stac_collection: str = "sentinel-2-l2a"
    # Sentinel Hub Process/Catalog API — https://www.sentinel-hub.com/develop/api/
    sentinel_hub_base_url: str = "https://services.sentinel-hub.com"
    sentinel_hub_client_id: str | None = None
    sentinel_hub_client_secret: str | None = None
    # Dashboard → Data collections → Public Data (featured collections)
    sentinel_hub_instance_id: str | None = None
    open_meteo_url: str = "https://api.open-meteo.com/v1"
    open_meteo_archive_url: str = "https://archive-api.open-meteo.com/v1"
    openweather_api_key: str | None = None
    # the Advisor's language model, set on the server only (never in the app): a key turns that provider on.
    # AI_PROVIDER picks the primary when both have keys; the other backs it up, then the built-in advisor.
    ai_provider: str = ""
    gemini_api_key: str = ""
    gemini_model: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = ""
    openai_api_key: str = ""
    openai_model: str = ""
    # seconds the AI may take for one answer (all its look-ups); past it the built-in advisor answers
    ai_time_budget: float = 10.0
    openweather_url: str = "https://api.openweathermap.org/data/2.5"
    weather_provider: str | None = None  # "openweathermap" | "open-meteo"; default: Open-Meteo

    stripe_secret_key: str | None = None
    stripe_webhook_secret: str | None = None
    public_web_url: str = "http://localhost:5173"
    # Public address of this API (OAuth redirect for John Deere / Trimble and the device ingest URLs shown to users)
    public_api_url: str = "http://localhost:8000"
    # "Continue with Google / GitHub" (sign-in by redirect). Google: a Google Cloud OAuth web client (its ID may also be set in
    # Admin → Settings); redirect URI <PUBLIC_API_URL>/api/v1/auth/oauth/google/callback. GitHub: an OAuth App
    # (github.com/settings/developers), callback URL <PUBLIC_API_URL>/api/v1/auth/oauth/github/callback.
    google_client_id: str | None = None
    google_client_secret: str | None = None
    github_client_id: str | None = None
    github_client_secret: str | None = None
    fleet_poll_seconds: int = 60
    # John Deere Operations Center application (developer.deere.com → My Applications). Usually set by the platform owner in
    # Admin → Platform settings; these environment values are the fallback. Customers only sign in with their own account.
    deere_client_id: str | None = None
    deere_client_secret: str | None = None
    deere_environment: str = "production"  # production | sandbox

    login_rate_limit_per_minute: int = 10
    # the Advisor's questions: per person per minute, and per farm (organisation) per day; caps the AI provider's bill
    assistant_rate_limit_per_minute: int = 12
    assistant_daily_limit_per_org: int = 400

    # Automatic monitoring: new Sentinel-2 images → stats + alerts, weather alerts. Runs inside the API process every
    # `monitoring_interval_hours` (one worker wins a database lock); or run `python -m app.cli monitor` from cron.
    monitoring_enabled: bool = True
    monitoring_interval_hours: float = 3.0
    # error reporting: Sentry for the API and the forwarded browser errors (optional; Admin → Errors works without it)
    sentry_dsn: str = ""
    release: str = ""
    monitoring_max_fields_per_org: int = 300
    # Alert e-mails (optional): leave SMTP_HOST empty to keep alerts in the app only.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "AgroSyntra <alerts@agrosyntra.app>"
    smtp_tls: bool = True

    @model_validator(mode="after")
    def _default_database(self):
        if not (self.database_url or "").strip():
            import os

            path = os.path.abspath(os.path.join(self.storage_dir, "agrosyntra.db")).replace("\\", "/")
            self.database_url = f"sqlite:///{path}"
        return self

    @field_validator("sentinel_hub_client_secret", mode="before")
    @classmethod
    def _clean_sentinel_hub_secret(cls, v):
        """Ignore placeholder text pasted from the dashboard UI instead of the OAuth client secret."""
        if v is None:
            return None
        if not isinstance(v, str):
            return v
        v = v.strip().strip("'\"")
        if not v:
            return None
        low = v.lower()
        if "public data" in low or "featured collection" in low or "client secret" in low:
            return None
        if len(v) < 12:
            return None
        return v

    @field_validator("openweather_api_key", mode="before")
    @classmethod
    def _clean_openweather_key(cls, v):
        """Accept a bare key or a pasted sample request URL (…&appid=<key>); store only the key."""
        if not isinstance(v, str):
            return v
        v = v.strip().strip("'\"")
        m = re.search(r"(?i)appid=([0-9a-f]{32})(?![0-9a-f])", v)
        return (m.group(1) if m else v) or None

    @property
    def active_weather_provider(self) -> str:
        p = (self.weather_provider or "").strip().lower()
        if p in ("openweathermap", "open-meteo"):
            return p
        return "open-meteo"  # hourly, free of keys and richer; OpenWeatherMap only when WEATHER_PROVIDER says so

    @property
    def stripe_enabled(self) -> bool:
        return bool(self.stripe_secret_key)

    @property
    def sentinel_hub_enabled(self) -> bool:
        """OAuth client credentials present — and not the configuration Instance ID pasted into the client id slot
        (a common mix-up that would otherwise break every analysis on authentication)."""
        cid = (self.sentinel_hub_client_id or "").strip()
        if not cid or not (self.sentinel_hub_client_secret or "").strip():
            return False
        return cid != (self.sentinel_hub_instance_id or "").strip()


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.env == "production" and s.jwt_secret.startswith("change-me"):
        raise RuntimeError("JWT_SECRET must be set in production")
    if s.sentinel_hub_client_id and not s.sentinel_hub_client_secret:
        import logging

        logging.getLogger("app.config").warning(
            "SENTINEL_HUB_CLIENT_ID is set but SENTINEL_HUB_CLIENT_SECRET is missing/invalid — using Earth Search STAC instead. Paste the OAuth client secret from Sentinel Hub Dashboard."
        )
    return s
