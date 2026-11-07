"""John Deere Operations Center: what one AgroSyntra organisation sees of its connected John Deere account.

The account itself (tokens, status, settings) is a FleetConnection with provider "john_deere" and config.managed = True, so the
same sign-in also feeds machine tracking and prescription sending. Every row here belongs to one AgroSyntra organisation
(org_id) and one connection; deleting the connection removes them, never the fields / operations imported from them.
"""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime


class DeereOrganization(IdMixin, TimestampMixin, TenantMixin, Base):
    """A John Deere organisation the signed-in account belongs to."""

    __tablename__ = "deere_organizations"
    __table_args__ = (UniqueConstraint("connection_id", "deere_id", name="uq_deere_org"),)

    connection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    deere_id: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    type: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    access: Mapped[str] = mapped_column(String(20), nullable=False, default="granted")  # granted | needs_access
    connections_url: Mapped[str | None] = mapped_column(Text)  # where the user grants AgroSyntra access to this organisation
    selected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fields_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(Text)


class DeereField(IdMixin, TimestampMixin, TenantMixin, Base):
    """A field in Operations Center and how it maps to an AgroSyntra field."""

    __tablename__ = "deere_fields"
    __table_args__ = (UniqueConstraint("connection_id", "deere_org_id", "deere_id", name="uq_deere_field"),
                      Index("ix_deere_fields_org_link", "org_id", "link"))

    connection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    deere_org_id: Mapped[str] = mapped_column(String(64), nullable=False)
    deere_id: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    farm_name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    client_name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    boundary: Mapped[dict | None] = mapped_column(JSONB)  # GeoJSON MultiPolygon (WGS 84) of the active boundary
    boundary_sig: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    area_ha: Mapped[float | None] = mapped_column(Float)
    archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # link: none (not mapped yet) | linked (to an existing field) | imported (created from this one) | ignored
    link: Mapped[str] = mapped_column(String(12), nullable=False, default="none")
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)
    linked_sig: Mapped[str] = mapped_column(String(40), nullable=False, default="")  # boundary when it was linked / last applied
    suggestion_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"))
    suggestion_score: Mapped[float | None] = mapped_column(Float)  # overlap (IoU) with the suggested field, 0–1
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(Text)


class DeereOperation(IdMixin, TimestampMixin, TenantMixin, Base):
    """A field operation (harvest, application, seeding, tillage) in Operations Center and what it became here."""

    __tablename__ = "deere_operations"
    __table_args__ = (UniqueConstraint("connection_id", "deere_id", name="uq_deere_operation"), Index("ix_deere_ops_org_status", "org_id", "status"))

    connection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True)
    deere_field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("deere_fields.id", ondelete="CASCADE"), index=True)
    deere_id: Mapped[str] = mapped_column(String(80), nullable=False)
    type: Mapped[str] = mapped_column(String(30), nullable=False, default="other")  # harvest | application | seeding | tillage | other
    crop: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    season: Mapped[str] = mapped_column(String(10), nullable=False, default="")
    start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    modified_at: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    products: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    varieties: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    machines: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    summary: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)  # readable measurement totals / averages
    area_ha: Mapped[float | None] = mapped_column(Float)
    # status: new (field not linked yet) | ready | pending (data still being prepared) | imported | failed | skipped
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="new")
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"))
    operation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("operations.id", ondelete="SET NULL"))
    yield_map_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("yield_maps.id", ondelete="SET NULL"))
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error: Mapped[str | None] = mapped_column(Text)
