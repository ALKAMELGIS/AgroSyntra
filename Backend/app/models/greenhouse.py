"""Greenhouses: a field (its polygon, farm, crops, operations, notes, sensors) with a greenhouse profile, and files
attached to a greenhouse or to any of its records."""

import uuid
from datetime import date

from sqlalchemy import BigInteger, Date, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID


class Greenhouse(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "greenhouses"
    __table_args__ = (UniqueConstraint("org_id", "code", name="uq_greenhouses_org_code"),)

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), unique=True, nullable=False)
    code: Mapped[str] = mapped_column(String(40), nullable=False)  # GH-07
    gh_type: Mapped[str] = mapped_column(String(60), default="plastic", nullable=False)
    structure_type: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active, idle, cleaning, maintenance, closed
    manager: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    supervisor: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    registered_on: Mapped[date | None] = mapped_column(Date)
    total_area_m2: Mapped[float | None] = mapped_column(Float)
    cultivated_m2: Mapped[float | None] = mapped_column(Float)
    length_m: Mapped[float | None] = mapped_column(Float)
    width_m: Mapped[float | None] = mapped_column(Float)
    height_m: Mapped[float | None] = mapped_column(Float)
    sections: Mapped[int | None] = mapped_column(Integer)
    rows: Mapped[int | None] = mapped_column(Integer)
    plants: Mapped[int | None] = mapped_column(Integer)
    production_system: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    structure_material: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    roof_type: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    ventilation: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    shading: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    infrastructure: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class Attachment(IdMixin, TimestampMixin, TenantMixin, Base):
    """A photo or document of a greenhouse (entity "greenhouse") or of one of its records (later phases)."""

    __tablename__ = "attachments"

    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    entity: Mapped[str] = mapped_column(String(30), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True, nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="general", nullable=False)
    caption: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    filename: Mapped[str] = mapped_column(String(200), nullable=False)
    content_type: Mapped[str] = mapped_column(String(120), nullable=False)
    size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    key: Mapped[str] = mapped_column(String(300), nullable=False)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
