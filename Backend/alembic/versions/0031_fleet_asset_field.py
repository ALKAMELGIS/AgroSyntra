"""A machine's own field (chosen by the user), besides the field its position falls in

Revision ID: 0031_fleet_asset_field
Revises: 0030_agent_actions
Create Date: 2026-11-28
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0031_fleet_asset_field"
down_revision = "0030_agent_actions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fleet_assets", sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL")))
    op.create_index("ix_fleet_assets_field_id", "fleet_assets", ["field_id"])


def downgrade() -> None:
    op.drop_index("ix_fleet_assets_field_id", table_name="fleet_assets")
    op.drop_column("fleet_assets", "field_id")
