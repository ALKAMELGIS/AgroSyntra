"""prescription deliveries (sent to a machine data platform)

Revision ID: 0014_rx_deliveries
Revises: 0013_fleet_work_sessions
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0014_rx_deliveries"
down_revision = "0013_fleet_work_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("prescriptions", sa.Column("deliveries", JSONB(), server_default="[]", nullable=False))


def downgrade() -> None:
    op.drop_column("prescriptions", "deliveries")
