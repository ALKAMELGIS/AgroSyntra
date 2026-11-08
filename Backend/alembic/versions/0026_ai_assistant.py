"""AI assistant: attached files and plant detections

Revision ID: 0026_ai_assistant
Revises: 0025_sensors
Create Date: 2026-11-08
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0026_ai_assistant"
down_revision = "0025_sensors"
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
        "assistant_files", *_base(),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("size", sa.Integer, nullable=False, server_default="0"),
        sa.Column("storage_key", sa.String(300), nullable=False),
        sa.Column("extract", JSONB, nullable=False, server_default="{}"),
        sa.Column("analysis", JSONB, nullable=False, server_default="{}"),
    )
    op.create_table(
        "plant_detections", *_base(),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="SET NULL"), index=True),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("note_id", UUID(as_uuid=True), sa.ForeignKey("notes.id", ondelete="SET NULL")),
        sa.Column("image_key", sa.String(300)),
        sa.Column("taken_at", sa.DateTime(timezone=True)),
        sa.Column("lat", sa.Float), sa.Column("lon", sa.Float),
        sa.Column("model", sa.String(80), nullable=False, server_default=""),
        sa.Column("runtime", sa.String(40), nullable=False, server_default=""),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("crop", sa.String(80), nullable=False, server_default=""),
        sa.Column("condition", sa.String(120), nullable=False, server_default=""),
        sa.Column("confidence", sa.Float, nullable=False, server_default="0"),
        sa.Column("top", JSONB, nullable=False, server_default="[]"),
        sa.Column("boxes", JSONB, nullable=False, server_default="[]"),
        sa.Column("advice", JSONB, nullable=False, server_default="{}"),
        sa.Column("status", sa.String(20), nullable=False, server_default="auto"),
        sa.Column("notes", sa.Text, nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_table("plant_detections")
    op.drop_table("assistant_files")
