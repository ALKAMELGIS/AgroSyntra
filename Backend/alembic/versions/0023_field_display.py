"""Per-field map style (color, transparency, outline) set from the field's options menu

Revision ID: 0023_field_display
Revises: 0022_john_deere
Create Date: 2026-11-07
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0023_field_display"
down_revision = "0022_john_deere"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fields", sa.Column("display", JSONB, nullable=False, server_default="{}"))


def downgrade() -> None:
    op.drop_column("fields", "display")
