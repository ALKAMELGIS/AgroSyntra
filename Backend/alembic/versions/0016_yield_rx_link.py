"""yield map ↔ prescription applied that season

Revision ID: 0016_yield_rx_link
Revises: 0015_external_imports
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0016_yield_rx_link"
down_revision = "0015_external_imports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("yield_maps", sa.Column("prescription_id", UUID(as_uuid=True), sa.ForeignKey("prescriptions.id", ondelete="SET NULL"), nullable=True))


def downgrade() -> None:
    op.drop_column("yield_maps", "prescription_id")
