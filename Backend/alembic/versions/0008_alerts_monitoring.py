"""alerts, alert preferences, monitoring state

Revision ID: 0008_alerts_monitoring
Revises: 0007_yield_maps
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0008_alerts_monitoring"
down_revision = "0007_yield_maps"
branch_labels = None
depends_on = None


def _base(*cols):
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        *cols,
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table("alerts", *_base(
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), index=True),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("severity", sa.String(10), nullable=False, server_default="info"),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("data", JSONB, nullable=False, server_default="{}"),
        sa.Column("dedupe_key", sa.String(200), nullable=False),
        sa.Column("read_by", JSONB, nullable=False, server_default="[]"),
        sa.Column("emailed_at", sa.DateTime(timezone=True)),
    ), sa.UniqueConstraint("org_id", "dedupe_key", name="uq_alert_org_key"))
    op.create_index("ix_alerts_org_created", "alerts", ["org_id", "created_at"])
    op.create_table("alert_preferences", *_base(
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("prefs", JSONB, nullable=False, server_default="{}"),
    ), sa.UniqueConstraint("org_id", "user_id", name="uq_alert_pref_user"))
    op.create_table("monitoring_state", *_base(
        sa.Column("last_run_at", sa.DateTime(timezone=True)),
        sa.Column("last_result", JSONB, nullable=False, server_default="{}"),
    ), sa.UniqueConstraint("org_id", name="uq_monitoring_org"))


def downgrade() -> None:
    op.drop_table("monitoring_state")
    op.drop_table("alert_preferences")
    op.drop_index("ix_alerts_org_created", "alerts")
    op.drop_table("alerts")
