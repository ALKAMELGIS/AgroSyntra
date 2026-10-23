import re
from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    env: str = "development"
    app_name: str = "AgroSyntra API"
    api_prefix: str = "/api/v1"

    database_url: str = "postgresql+psycopg://agrosyntra:agrosyntra@localhost:5432/agrosyntra"

    jwt_secret: str = Field(default="change-me-in-production-please-32+chars")
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 30

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:5174"]

    storage_dir: str = "./storage"
    max_upload_mb: int = 20

    stac_url: str = "https://earth-search.aws.element84.com/v1"
    stac_collection: str = "sentinel-2-l2a"
    open_meteo_url: str = "https://api.open-meteo.com/v1"
    open_meteo_archive_url: str = "https://archive-api.open-meteo.com/v1"
    openweather_api_key: str | None = None
    openweather_url: str = "https://api.openweathermap.org/data/2.5"
    weather_provider: str | None = None  # "openweathermap" | "open-meteo"; default: OWM when a key is set

    stripe_secret_key: str | None = None
    stripe_webhook_secret: str | None = None
    public_web_url: str = "http://localhost:5173"

    login_rate_limit_per_minute: int = 10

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
        return "openweathermap" if self.openweather_api_key else "open-meteo"

    @property
    def stripe_enabled(self) -> bool:
        return bool(self.stripe_secret_key)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if s.env == "production" and s.jwt_secret.startswith("change-me"):
        raise RuntimeError("JWT_SECRET must be set in production")
    return s
