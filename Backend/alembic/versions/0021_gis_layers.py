"""GIS data layers (files and services) with their features

Revision ID: 0021_gis_layers
Revises: 0020_field_layers
Create Date: 2026-11-07
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0021_gis_layers"
down_revision = "0020_field_layers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "gis_layers",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False, server_default="vector"),
        sa.Column("source_type", sa.String(20), nullable=False),
        sa.Column("source_name", sa.String(500), nullable=False, server_default=""),
        sa.Column("source_layer", sa.String(300), nullable=False, server_default=""),
        sa.Column("geometry_type", sa.String(30), nullable=False, server_default=""),
        sa.Column("id_field", sa.String(120), nullable=False, server_default=""),
        sa.Column("schema", JSONB, nullable=False, server_default="[]"),
        sa.Column("style", JSONB, nullable=False, server_default="{}"),
        sa.Column("filter", JSONB, nullable=False, server_default="{}"),
        sa.Column("visible", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("feature_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("bbox", JSONB),
        sa.Column("meta", JSONB, nullable=False, server_default="{}"),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL"), index=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "gis_features",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("layer_id", UUID(as_uuid=True), sa.ForeignKey("gis_layers.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("seq", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("source_id", sa.String(200), nullable=False, server_default=""),
        sa.Column("geometry", JSONB),
        sa.Column("props", JSONB, nullable=False, server_default="{}"),
        sa.Column("minx", sa.Float()), sa.Column("miny", sa.Float()), sa.Column("maxx", sa.Float()), sa.Column("maxy", sa.Float()),
    )


def downgrade() -> None:
    op.drop_table("gis_features")
    op.drop_table("gis_layers")
