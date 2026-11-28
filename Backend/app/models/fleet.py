"""Fleet & live tracking: provider connections, machines (assets) and their GPS positions."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime, Geometry


class FleetConnection(IdMixin, TimestampMixin, TenantMixin, Base):
    """One link to a data source: John Deere Operations Center, Trimble, a Traccar server, phones, any HTTP device…"""

    __tablename__ = "fleet_connections"

    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active | needs_auth | error | disabled
    config: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # non-secret settings
    secret_enc: Mapped[str | None] = mapped_column(Text)  # encrypted credentials / tokens (Fernet)
    ingest_token: Mapped[str | None] = mapped_column(String(64), unique=True, index=True)  # push endpoints
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    cursor: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # per-device "positions fetched until"


class FleetAsset(IdMixin, TimestampMixin, TenantMixin, Base):
    """A machine, vehicle, implement carrier, drone or person with a tracker."""

    __tablename__ = "fleet_assets"
    __table_args__ = (UniqueConstraint("org_id", "connection_id", "external_id", name="uq_fleet_asset_ext"),)

    connection_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_connections.id", ondelete="SET NULL"), index=True)
    external_id: Mapped[str] = mapped_column(String(120), nullable=False)  # provider machine id / IMEI / device id
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), default="tractor", nullable=False)  # tractor sprayer combine truck pickup drone worker other
    make: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    model: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    color: Mapped[str] = mapped_column(String(9), default="#16B364", nullable=False)
    implement_width_m: Mapped[float | None] = mapped_column(Float)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # latest normalised position + derived state
    last_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    geofence: Mapped[bool | None] = mapped_column(Boolean)  # alert when it leaves the farm; None = by kind (field machinery yes, road vehicles no)
    alert_state: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    default_operation: Mapped[str | None] = mapped_column(String(40))  # last operation kind recorded from this machine
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)  # its home field (set by the user)


class FleetPosition(IdMixin, TenantMixin, Base):
    __tablename__ = "fleet_positions"
    __table_args__ = (UniqueConstraint("asset_id", "ts", name="uq_fleet_pos_asset_ts"), Index("ix_fleet_pos_asset_ts", "asset_id", "ts"))

    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_assets.id", ondelete="CASCADE"), nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    geom: Mapped[object] = mapped_column(Geometry("POINT", srid=4326), nullable=False)
    speed_kmh: Mapped[float | None] = mapped_column(Float)
    heading: Mapped[float | None] = mapped_column(Float)
    altitude_m: Mapped[float | None] = mapped_column(Float)
    fuel_pct: Mapped[float | None] = mapped_column(Float)
    engine_hours: Mapped[float | None] = mapped_column(Float)
    engine_on: Mapped[bool | None] = mapped_column(Boolean)
    working: Mapped[bool | None] = mapped_column(Boolean)  # implement engaged / PTO on, when the source reports it
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)
    extra: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)


class FleetWorkSession(IdMixin, TimestampMixin, TenantMixin, Base):
    """A machine's continuous work inside one field, detected from its track; suggested as an operation when it ends."""

    __tablename__ = "fleet_work_sessions"
    __table_args__ = (Index("ix_fleet_sessions_org_status", "org_id", "status"),)

    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_assets.id", ondelete="CASCADE"), nullable=False, index=True)
    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    work_min: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    distance_km: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    covered_ha: Mapped[float | None] = mapped_column(Float)
    covered_pct: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(12), default="open", nullable=False)  # open | suggested | recorded | dismissed
    operation_kind: Mapped[str] = mapped_column(String(40), default="other", nullable=False)
    operation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("operations.id", ondelete="SET NULL"))
    coverage: Mapped[dict | None] = mapped_column(JSONB)  # worked strips (GeoJSON) for the map


class ExternalImport(IdMixin, TimestampMixin, TenantMixin, Base):
    """A field operation (harvest, application, seeding, tillage) imported from a machine-data platform."""

    __tablename__ = "external_imports"
    __table_args__ = (UniqueConstraint("connection_id", "external_id", name="uq_external_import"),)

    connection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    external_id: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)  # harvest | application | seeding | tillage | other
    status: Mapped[str] = mapped_column(String(12), default="pending", nullable=False)  # pending | imported | skipped | failed
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"))
    operation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("operations.id", ondelete="SET NULL"))
    yield_map_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("yield_maps.id", ondelete="SET NULL"))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    info: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # crop, product, area, averages, field name at the provider
    error: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
