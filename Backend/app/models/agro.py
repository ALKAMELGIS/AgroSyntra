import uuid
from datetime import date, datetime

from geoalchemy2 import Geometry
from sqlalchemy import Date, DateTime, Float, ForeignKey, Index, Integer, SmallInteger, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin


class Farm(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "farms"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)


class FieldGroup(IdMixin, TimestampMixin, TenantMixin, Base):
    """User-defined group of fields (cuts across farms: e.g. "Pivots", "Organic", "Contract A")."""

    __tablename__ = "field_groups"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_field_group_org_name"),)

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    color: Mapped[str] = mapped_column(String(9), default="#16B364", nullable=False)


class Season(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "seasons"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_season_org_name"),)

    name: Mapped[str] = mapped_column(String(60), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)


class Field(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "fields"

    farm_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("farms.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    geom: Mapped[object] = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=True), nullable=False)
    area_ha: Mapped[float] = mapped_column(Float, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    group_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("field_groups.id", ondelete="SET NULL"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="active", server_default="active", nullable=False)  # active, fallow, archived
    irrigation: Mapped[str] = mapped_column(String(40), default="", server_default="", nullable=False)  # rainfed, pivot, drip, sprinkler, flood, ...
    soil_type: Mapped[str] = mapped_column(String(60), default="", server_default="", nullable=False)
    # Set whenever the boundary changes: analyses computed before this moment describe an old boundary.
    geom_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    crops: Mapped[list["FieldSeason"]] = relationship(back_populates="field", cascade="all, delete-orphan")


class FieldSeason(IdMixin, TimestampMixin, TenantMixin, Base):
    """Crop grown on a field in a season."""

    __tablename__ = "field_seasons"
    __table_args__ = (UniqueConstraint("field_id", "season_id", name="uq_field_season"),)

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    season_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="CASCADE"), index=True)
    crop: Mapped[str] = mapped_column(String(80), nullable=False)
    variety: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    sowing_date: Mapped[date | None] = mapped_column(Date)
    harvest_date: Mapped[date | None] = mapped_column(Date)
    expected_yield_t_ha: Mapped[float | None] = mapped_column(Float)
    actual_yield_t_ha: Mapped[float | None] = mapped_column(Float)

    field: Mapped[Field] = relationship(back_populates="crops")


class Operation(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "operations"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    season_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="SET NULL"))
    prescription_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("prescriptions.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(40), nullable=False)  # tillage, planting, fertilizing, spraying, irrigation, harvest, other
    status: Mapped[str] = mapped_column(String(20), default="planned", nullable=False)  # planned, in_progress, done, cancelled
    planned_date: Mapped[date | None] = mapped_column(Date)
    completed_date: Mapped[date | None] = mapped_column(Date)
    area_ha: Mapped[float | None] = mapped_column(Float)
    inputs: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)  # [{product, rate, unit}]
    cost: Mapped[float | None] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(3), default="USD", nullable=False)
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class Note(IdMixin, TimestampMixin, TenantMixin, Base):
    """Geo-referenced scouting note."""

    __tablename__ = "notes"
    __table_args__ = (UniqueConstraint("org_id", "client_id", name="uq_notes_org_client"), Index("ix_notes_org_status", "org_id", "status"))

    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    geom: Mapped[object] = mapped_column(Geometry("POINT", srid=4326), nullable=False)
    color: Mapped[str] = mapped_column(String(9), default="#E5484D", nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="other", nullable=False)
    subcategory: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    photos: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)  # storage keys
    observed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(12), default="open", server_default="open", nullable=False)  # open | resolved
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    client_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))  # generated on the device (offline queue)
    severity: Mapped[int | None] = mapped_column(SmallInteger)


class WeatherCache(IdMixin, TimestampMixin, Base):
    __tablename__ = "weather_cache"

    key: Mapped[str] = mapped_column(String(200), unique=True, nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    hits: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class FieldFavorite(IdMixin, TimestampMixin, TenantMixin, Base):
    """Per-user starred field."""

    __tablename__ = "field_favorites"
    __table_args__ = (UniqueConstraint("user_id", "field_id", name="uq_field_favorite_user_field"),)

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
