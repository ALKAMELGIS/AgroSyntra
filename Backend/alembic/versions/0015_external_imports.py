"""field operations imported from machine-data platforms (John Deere Operations Center)

Revision ID: 0015_external_imports
Revises: 0014_rx_deliveries
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0015_external_imports"
down_revision = "0014_rx_deliveries"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "external_imports", sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("connection_id", UUID(as_uuid=True), sa.ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("external_id", sa.String(120), nullable=False), sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL")),
        sa.Column("operation_id", UUID(as_uuid=True), sa.ForeignKey("operations.id", ondelete="SET NULL")),
        sa.Column("yield_map_id", UUID(as_uuid=True), sa.ForeignKey("yield_maps.id", ondelete="SET NULL")),
        sa.Column("started_at", sa.DateTime(timezone=True)), sa.Column("info", JSONB, nullable=False, server_default="{}"),
        sa.Column("error", sa.Text()), sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("connection_id", "external_id", name="uq_external_import"))


def downgrade() -> None:
    op.drop_table("external_imports")
