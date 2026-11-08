"""Sensor networks: FieldClimate (METOS) connections and their stations

Revision ID: 0025_sensors
Revises: 0024_crop_rotation
Create Date: 2026-11-08
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0025_sensors"
down_revision = "0024_crop_rotation"
branch_labels = None
depends_on = None


def _base():
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "sensor_connections", *_base(),
        sa.Column("provider", sa.String(30), nullable=False),
        sa.Column("account", sa.String(200), nullable=False, server_default=""),
        sa.Column("secret_enc", sa.Text),
        sa.Column("key_hint", sa.String(20), nullable=False, server_default=""),
        sa.Column("status", sa.String(20), nullable=False, server_default="ok"),
        sa.Column("last_error", sa.Text),
        sa.Column("last_sync_at", sa.DateTime(timezone=True)),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.UniqueConstraint("org_id", "provider", "account", name="uq_sensor_connection"),
    )
    op.create_table(
        "sensor_stations", *_base(),
        sa.Column("connection_id", UUID(as_uuid=True), sa.ForeignKey("sensor_connections.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("provider", sa.String(30), nullable=False),
        sa.Column("external_id", sa.String(80), nullable=False),
        sa.Column("name", sa.String(200), nullable=False, server_default=""),
        sa.Column("device", sa.String(80), nullable=False, server_default=""),
        sa.Column("lat", sa.Float), sa.Column("lon", sa.Float), sa.Column("altitude_m", sa.Float),
        sa.Column("last_communication", sa.DateTime(timezone=True)),
        sa.Column("latest", JSONB, nullable=False, server_default="{}"),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL"), index=True),
        sa.Column("field_link", sa.String(10), nullable=False, server_default="auto"),
        sa.UniqueConstraint("connection_id", "external_id", name="uq_sensor_station"),
    )


def downgrade() -> None:
    op.drop_table("sensor_stations")
    op.drop_table("sensor_connections")
