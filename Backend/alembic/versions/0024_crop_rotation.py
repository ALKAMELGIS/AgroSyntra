"""Crop rotation: second (and later) crops of a season on a field, and fields left out of a season

Revision ID: 0024_crop_rotation
Revises: 0023_field_display
Create Date: 2026-11-08
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0024_crop_rotation"
down_revision = "0023_field_display"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("field_seasons", sa.Column("extra", JSONB, nullable=False, server_default="[]"))
    op.add_column("seasons", sa.Column("excluded_fields", JSONB, nullable=False, server_default="[]"))


def downgrade() -> None:
    op.drop_column("seasons", "excluded_fields")
    op.drop_column("field_seasons", "extra")
