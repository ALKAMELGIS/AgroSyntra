"""irrigation planning: per-field irrigation system configuration

Revision ID: 0009_irrigation
Revises: 0008_alerts_monitoring
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0009_irrigation"
down_revision = "0008_alerts_monitoring"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fields", sa.Column("irrigation_config", JSONB, nullable=False, server_default="{}"))


def downgrade() -> None:
    op.drop_column("fields", "irrigation_config")
