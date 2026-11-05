"""measured field layers: soil EC, soil-lab properties, as-applied rates

Revision ID: 0020_field_layers
Revises: 0019_email_verification
Create Date: 2026-11-05
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0020_field_layers"
down_revision = "0019_email_verification"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "field_layers",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("attribute", sa.String(80), nullable=False),
        sa.Column("unit", sa.String(30), nullable=False, server_default=""),
        sa.Column("measured_on", sa.Date()),
        sa.Column("source_file", sa.String(255), nullable=False, server_default=""),
        sa.Column("method", sa.String(20), nullable=False, server_default="grid"),
        sa.Column("stats", JSONB, nullable=False, server_default="{}"),
        sa.Column("value_range", JSONB),
        sa.Column("ramp", JSONB),
        sa.Column("points", JSONB),
        sa.Column("grid_key", sa.String(300)),
        sa.Column("image_key", sa.String(300)),
        sa.Column("corners", JSONB),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("field_layers")
