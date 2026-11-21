import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, Float, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime


class IndexObservation(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "index_observations"
    __table_args__ = (UniqueConstraint("field_id", "scene_id", "index", name="uq_obs_field_scene_index"),)

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    scene_id: Mapped[str] = mapped_column(String(120), nullable=False)
    acquired_on: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    index: Mapped[str] = mapped_column(String(10), nullable=False)
    mean: Mapped[float | None] = mapped_column(Float)
    median: Mapped[float | None] = mapped_column(Float)
    std: Mapped[float | None] = mapped_column(Float)
    p10: Mapped[float | None] = mapped_column(Float)
    p90: Mapped[float | None] = mapped_column(Float)
    min: Mapped[float | None] = mapped_column(Float)
    max: Mapped[float | None] = mapped_column(Float)
    valid_fraction: Mapped[float] = mapped_column(Float, nullable=False)
    scene_cloud_cover: Mapped[float | None] = mapped_column(Float)
    image_key: Mapped[str | None] = mapped_column(String(300))
    corners: Mapped[list | None] = mapped_column(JSONB)  # [[lon,lat] x4] TL,TR,BR,BL
    class_shares: Mapped[list | None] = mapped_column(JSONB)  # share of clear pixels per legend class, low to high


class Job(IdMixin, TimestampMixin, TenantMixin, Base):
    """Background job (time series, zoning). Executed in-process; see Platform/docs/DEPLOYMENT.md for scaling."""

    __tablename__ = "jobs"

    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="queued", nullable=False)  # queued, running, succeeded, failed
    params: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    result: Mapped[dict | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)
    progress: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    credit_txn_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
