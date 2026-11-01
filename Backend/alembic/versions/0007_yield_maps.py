"""yield maps (cleaned yield-monitor data)

Revision ID: 0007_yield_maps
Revises: 0006_scouting_notes
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0007_yield_maps"
down_revision = "0006_scouting_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "yield_maps",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("season_id", UUID(as_uuid=True), sa.ForeignKey("seasons.id", ondelete="SET NULL")),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("crop", sa.String(80), nullable=False, server_default=""),
        sa.Column("harvested_on", sa.Date()),
        sa.Column("source_file", sa.String(255), nullable=False, server_default=""),
        sa.Column("yield_column", sa.String(80), nullable=False),
        sa.Column("unit", sa.String(10), nullable=False),
        sa.Column("stats", JSONB, nullable=False, server_default="{}"),
        sa.Column("value_range", JSONB),
        sa.Column("grid_key", sa.String(300)),
        sa.Column("image_key", sa.String(300)),
        sa.Column("corners", JSONB),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("yield_maps")
