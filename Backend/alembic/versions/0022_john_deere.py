"""John Deere Operations Center: organisations, fields (with their mapping) and field operations of a connected account

Revision ID: 0022_john_deere
Revises: 0021_gis_layers
Create Date: 2026-11-07
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0022_john_deere"
down_revision = "0021_gis_layers"
branch_labels = None
depends_on = None


def _base() -> list:
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("connection_id", UUID(as_uuid=True), sa.ForeignKey("fleet_connections.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "deere_organizations", *_base(),
        sa.Column("deere_id", sa.String(64), nullable=False),
        sa.Column("name", sa.String(300), nullable=False, server_default=""),
        sa.Column("type", sa.String(40), nullable=False, server_default=""),
        sa.Column("access", sa.String(20), nullable=False, server_default="granted"),
        sa.Column("connections_url", sa.Text()),
        sa.Column("selected", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("fields_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_sync_at", sa.DateTime(timezone=True)),
        sa.Column("error", sa.Text()),
        sa.UniqueConstraint("connection_id", "deere_id", name="uq_deere_org"),
    )
    op.create_table(
        "deere_fields", *_base(),
        sa.Column("deere_org_id", sa.String(64), nullable=False),
        sa.Column("deere_id", sa.String(64), nullable=False),
        sa.Column("name", sa.String(300), nullable=False, server_default=""),
        sa.Column("farm_name", sa.String(300), nullable=False, server_default=""),
        sa.Column("client_name", sa.String(300), nullable=False, server_default=""),
        sa.Column("boundary", JSONB),
        sa.Column("boundary_sig", sa.String(40), nullable=False, server_default=""),
        sa.Column("area_ha", sa.Float()),
        sa.Column("archived", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("link", sa.String(12), nullable=False, server_default="none"),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL"), index=True),
        sa.Column("linked_sig", sa.String(40), nullable=False, server_default=""),
        sa.Column("suggestion_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL")),
        sa.Column("suggestion_score", sa.Float()),
        sa.Column("last_seen_at", sa.DateTime(timezone=True)),
        sa.Column("error", sa.Text()),
        sa.UniqueConstraint("connection_id", "deere_org_id", "deere_id", name="uq_deere_field"),
    )
    op.create_index("ix_deere_fields_org_link", "deere_fields", ["org_id", "link"])
    op.create_table(
        "deere_operations", *_base(),
        sa.Column("deere_field_id", UUID(as_uuid=True), sa.ForeignKey("deere_fields.id", ondelete="CASCADE"), index=True),
        sa.Column("deere_id", sa.String(80), nullable=False),
        sa.Column("type", sa.String(30), nullable=False, server_default="other"),
        sa.Column("crop", sa.String(120), nullable=False, server_default=""),
        sa.Column("season", sa.String(10), nullable=False, server_default=""),
        sa.Column("start_at", sa.DateTime(timezone=True)),
        sa.Column("end_at", sa.DateTime(timezone=True)),
        sa.Column("modified_at", sa.String(40), nullable=False, server_default=""),
        sa.Column("products", JSONB, nullable=False, server_default="[]"),
        sa.Column("varieties", JSONB, nullable=False, server_default="[]"),
        sa.Column("machines", JSONB, nullable=False, server_default="[]"),
        sa.Column("summary", JSONB, nullable=False, server_default="{}"),
        sa.Column("area_ha", sa.Float()),
        sa.Column("status", sa.String(12), nullable=False, server_default="new"),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL")),
        sa.Column("operation_id", UUID(as_uuid=True), sa.ForeignKey("operations.id", ondelete="SET NULL")),
        sa.Column("yield_map_id", UUID(as_uuid=True), sa.ForeignKey("yield_maps.id", ondelete="SET NULL")),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text()),
        sa.UniqueConstraint("connection_id", "deere_id", name="uq_deere_operation"),
    )
    op.create_index("ix_deere_ops_org_status", "deere_operations", ["org_id", "status"])


def downgrade() -> None:
    op.drop_table("deere_operations")
    op.drop_table("deere_fields")
    op.drop_table("deere_organizations")
