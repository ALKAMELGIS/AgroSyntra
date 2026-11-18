"""Open environmental data about a field, fetched from public sources (OpenLandMap: soil, land cover, terrain, climate).

One row per field and source; ``data`` is the full per-field profile, kept so pages and the assistant read it instantly
and it is refreshed on demand (and not more than needed: the source layers change yearly at most).
"""

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime


class FieldEnvProfile(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "field_env_profiles"
    __table_args__ = (UniqueConstraint("field_id", "source", name="uq_field_env_profile"),)

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(30), nullable=False, default="openlandmap")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ok")  # ok | error
    data: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    error: Mapped[str | None] = mapped_column(Text)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
