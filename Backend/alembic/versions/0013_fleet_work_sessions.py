"""fleet work sessions (machine work in a field, suggested as operations)

Revision ID: 0013_fleet_work_sessions
Revises: 0012_org_timezone
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0013_fleet_work_sessions"
down_revision = "0012_org_timezone"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fleet_work_sessions", sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("asset_id", UUID(as_uuid=True), sa.ForeignKey("fleet_assets.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False), sa.Column("ended_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("work_min", sa.Float(), nullable=False, server_default="0"), sa.Column("distance_km", sa.Float(), nullable=False, server_default="0"),
        sa.Column("covered_ha", sa.Float()), sa.Column("covered_pct", sa.Float()),
        sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        sa.Column("operation_kind", sa.String(40), nullable=False, server_default="other"),
        sa.Column("operation_id", UUID(as_uuid=True), sa.ForeignKey("operations.id", ondelete="SET NULL")),
        sa.Column("coverage", JSONB),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    op.create_index("ix_fleet_sessions_org_status", "fleet_work_sessions", ["org_id", "status"])
    op.add_column("fleet_assets", sa.Column("default_operation", sa.String(40), nullable=True))


def downgrade() -> None:
    op.drop_column("fleet_assets", "default_operation")
    op.drop_index("ix_fleet_sessions_org_status", "fleet_work_sessions")
    op.drop_table("fleet_work_sessions")
