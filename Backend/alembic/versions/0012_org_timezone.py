"""organisation time zone and working hours (fleet after-hours alerts, local times)

Revision ID: 0012_org_timezone
Revises: 0011_fleet_alerts
Create Date: 2026-11-01
"""
import sqlalchemy as sa

from alembic import op

revision = "0012_org_timezone"
down_revision = "0011_fleet_alerts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("timezone", sa.String(64), nullable=True))
    op.add_column("organizations", sa.Column("work_start_h", sa.Float(), server_default="5", nullable=False))
    op.add_column("organizations", sa.Column("work_end_h", sa.Float(), server_default="20", nullable=False))


def downgrade() -> None:
    op.drop_column("organizations", "work_end_h")
    op.drop_column("organizations", "work_start_h")
    op.drop_column("organizations", "timezone")
