"""Greenhouse registry (a field with a greenhouse profile) and attachments

Revision ID: 0032_greenhouses
Revises: 0031_fleet_asset_field
Create Date: 2026-11-28
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0032_greenhouses"
down_revision = "0031_fleet_asset_field"
branch_labels = None
depends_on = None


def _base() -> list:
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
    ]


def upgrade() -> None:
    op.create_table(
        "greenhouses",
        *_base(),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("gh_type", sa.String(60), nullable=False, server_default="plastic"),
        sa.Column("structure_type", sa.String(60), nullable=False, server_default=""),
        sa.Column("status", sa.String(20), nullable=False, server_default="active"),
        sa.Column("manager", sa.String(120), nullable=False, server_default=""),
        sa.Column("supervisor", sa.String(120), nullable=False, server_default=""),
        sa.Column("registered_on", sa.Date()),
        sa.Column("total_area_m2", sa.Float()),
        sa.Column("cultivated_m2", sa.Float()),
        sa.Column("length_m", sa.Float()),
        sa.Column("width_m", sa.Float()),
        sa.Column("height_m", sa.Float()),
        sa.Column("sections", sa.Integer()),
        sa.Column("rows", sa.Integer()),
        sa.Column("plants", sa.Integer()),
        sa.Column("production_system", sa.String(60), nullable=False, server_default=""),
        sa.Column("structure_material", sa.String(80), nullable=False, server_default=""),
        sa.Column("roof_type", sa.String(80), nullable=False, server_default=""),
        sa.Column("ventilation", sa.String(80), nullable=False, server_default=""),
        sa.Column("shading", sa.String(80), nullable=False, server_default=""),
        sa.Column("infrastructure", JSONB, nullable=False, server_default="[]"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.UniqueConstraint("org_id", "code", name="uq_greenhouses_org_code"),
    )
    op.create_index("ix_greenhouses_org_id", "greenhouses", ["org_id"])
    op.create_table(
        "attachments",
        *_base(),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE")),
        sa.Column("entity", sa.String(30), nullable=False),
        sa.Column("entity_id", UUID(as_uuid=True), nullable=False),
        sa.Column("category", sa.String(40), nullable=False, server_default="general"),
        sa.Column("caption", sa.String(300), nullable=False, server_default=""),
        sa.Column("filename", sa.String(200), nullable=False),
        sa.Column("content_type", sa.String(120), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("key", sa.String(300), nullable=False),
        sa.Column("uploaded_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
    )
    op.create_index("ix_attachments_org_id", "attachments", ["org_id"])
    op.create_index("ix_attachments_field_id", "attachments", ["field_id"])
    op.create_index("ix_attachments_entity_id", "attachments", ["entity_id"])


def downgrade() -> None:
    op.drop_table("attachments")
    op.drop_table("greenhouses")
