"""Report delivery: scheduled e-mails of the season / field reports, and share links that open a fresh report without signing in."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin


class ReportSchedule(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "report_schedules"

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # season | field
    field_ids: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)  # field kind: [] = every active field
    season_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="SET NULL"))
    format: Mapped[str] = mapped_column(String(5), default="pdf", nullable=False)
    lang: Mapped[str] = mapped_column(String(2), default="ar", nullable=False)
    frequency: Mapped[str] = mapped_column(String(8), default="weekly", nullable=False)  # weekly | monthly
    weekday: Mapped[int] = mapped_column(Integer, default=6, nullable=False)  # 0 = Monday … 6 = Sunday
    day_of_month: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    hour: Mapped[int] = mapped_column(Integer, default=7, nullable=False)  # local time of the organisation
    recipients: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    prices: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # crop → price per tonne (season report money figures)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_status: Mapped[str | None] = mapped_column(String(12))  # sent | failed | skipped
    last_error: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))


class ReportShare(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "report_shares"

    token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # season | field
    params: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # field_id, season_id, format, lang, prices
    title: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    opens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
