"""Weather / soil sensor networks connected by an organisation (FieldClimate for METOS stations by Pessl Instruments).

A SensorConnection is one linked account (credentials encrypted); SensorStation rows are the stations that account
can see, refreshed by the sync. Deleting the connection removes its stations, never the fields they were linked to.
"""

import uuid
from datetime import datetime

from sqlalchemy import Float, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime


class SensorConnection(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "sensor_connections"
    __table_args__ = (UniqueConstraint("org_id", "provider", "account", name="uq_sensor_connection"),)

    provider: Mapped[str] = mapped_column(String(30), nullable=False)  # fieldclimate
    account: Mapped[str] = mapped_column(String(200), nullable=False, default="")  # user name / e-mail on the provider
    secret_enc: Mapped[str | None] = mapped_column(Text)  # encrypted credentials (Fernet)
    key_hint: Mapped[str] = mapped_column(String(20), nullable=False, default="")  # last characters of the public key, to recognise it
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ok")  # ok | error
    last_error: Mapped[str | None] = mapped_column(Text)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))


class SensorStation(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "sensor_stations"
    __table_args__ = (UniqueConstraint("connection_id", "external_id", name="uq_sensor_station"),)

    connection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("sensor_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    external_id: Mapped[str] = mapped_column(String(80), nullable=False)  # FieldClimate station id (name.original)
    name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    device: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)
    altitude_m: Mapped[float | None] = mapped_column(Float)
    last_communication: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # latest readings as the provider reports them: {air_temp_c, rh_pct, rain_last_mm, rain_24h_mm, wind_ms, solar_wm2, battery_mv, leaf_wetness, soil_moisture, ...}
    latest: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)
    field_link: Mapped[str] = mapped_column(String(10), nullable=False, default="auto")  # auto (nearest field) | manual
