"""fleet & live tracking: connections, assets, positions

Revision ID: 0010_fleet
Revises: 0009_irrigation
Create Date: 2026-11-01
"""
import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0010_fleet"
down_revision = "0009_irrigation"
branch_labels = None
depends_on = None


def _org():
    return sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)


def _ts():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    op.create_table(
        "fleet_connections", sa.Column("id", UUID(as_uuid=True), primary_key=True), _org(),
        sa.Column("provider", sa.String(30), nullable=False), sa.Column("name", sa.String(200), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="active"), sa.Column("config", JSONB, nullable=False, server_default="{}"),
        sa.Column("secret_enc", sa.Text()), sa.Column("ingest_token", sa.String(64), unique=True, index=True),
        sa.Column("last_sync_at", sa.DateTime(timezone=True)), sa.Column("last_error", sa.Text()), sa.Column("cursor", JSONB, nullable=False, server_default="{}"),
        *_ts())
    op.create_table(
        "fleet_assets", sa.Column("id", UUID(as_uuid=True), primary_key=True), _org(),
        sa.Column("connection_id", UUID(as_uuid=True), sa.ForeignKey("fleet_connections.id", ondelete="SET NULL"), index=True),
        sa.Column("external_id", sa.String(120), nullable=False), sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False, server_default="tractor"), sa.Column("make", sa.String(80), nullable=False, server_default=""),
        sa.Column("model", sa.String(120), nullable=False, server_default=""), sa.Column("color", sa.String(9), nullable=False, server_default="#16B364"),
        sa.Column("implement_width_m", sa.Float()), sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("last", JSONB, nullable=False, server_default="{}"), sa.Column("last_at", sa.DateTime(timezone=True), index=True),
        *_ts(), sa.UniqueConstraint("org_id", "connection_id", "external_id", name="uq_fleet_asset_ext"))
    op.create_table(
        "fleet_positions", sa.Column("id", UUID(as_uuid=True), primary_key=True), _org(),
        sa.Column("asset_id", UUID(as_uuid=True), sa.ForeignKey("fleet_assets.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("geom", geoalchemy2.Geometry("POINT", srid=4326, spatial_index=False), nullable=False),
        sa.Column("speed_kmh", sa.Float()), sa.Column("heading", sa.Float()), sa.Column("altitude_m", sa.Float()), sa.Column("fuel_pct", sa.Float()),
        sa.Column("engine_hours", sa.Float()), sa.Column("engine_on", sa.Boolean()), sa.Column("working", sa.Boolean()),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL"), index=True),
        sa.Column("extra", JSONB, nullable=False, server_default="{}"),
        sa.UniqueConstraint("asset_id", "ts", name="uq_fleet_pos_asset_ts"))
    op.create_index("ix_fleet_pos_asset_ts", "fleet_positions", ["asset_id", "ts"])


def downgrade() -> None:
    op.drop_index("ix_fleet_pos_asset_ts", "fleet_positions")
    op.drop_table("fleet_positions")
    op.drop_table("fleet_assets")
    op.drop_table("fleet_connections")
