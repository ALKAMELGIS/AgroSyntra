"""Open environmental data per field (OpenLandMap soil, land cover, terrain, climate)

Revision ID: 0027_field_env_profiles
Revises: 0026_ai_assistant
Create Date: 2026-11-08
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0027_field_env_profiles"
down_revision = "0026_ai_assistant"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "field_env_profiles",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("source", sa.String(30), nullable=False, server_default="openlandmap"),
        sa.Column("status", sa.String(20), nullable=False, server_default="ok"),
        sa.Column("data", JSONB, nullable=False, server_default="{}"),
        sa.Column("error", sa.Text),
        sa.Column("fetched_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("field_id", "source", name="uq_field_env_profile"),
    )


def downgrade() -> None:
    op.drop_table("field_env_profiles")
