"""fleet alerts: per-machine geofence switch and alert state

Revision ID: 0011_fleet_alerts
Revises: 0010_fleet
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0011_fleet_alerts"
down_revision = "0010_fleet"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fleet_assets", sa.Column("geofence", sa.Boolean(), nullable=True))
    op.add_column("fleet_assets", sa.Column("alert_state", JSONB(), server_default="{}", nullable=False))


def downgrade() -> None:
    op.drop_column("fleet_assets", "alert_state")
    op.drop_column("fleet_assets", "geofence")
