"""report delivery: e-mail schedules and share links

Revision ID: 0017_report_delivery
Revises: 0016_yield_rx_link
Create Date: 2026-11-01
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0017_report_delivery"
down_revision = "0016_yield_rx_link"
branch_labels = None
depends_on = None


def _common() -> list:
    return [sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    op.create_table(
        "report_schedules", *_common(),
        sa.Column("name", sa.String(120), nullable=False), sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("field_ids", JSONB, nullable=False, server_default="[]"),
        sa.Column("season_id", UUID(as_uuid=True), sa.ForeignKey("seasons.id", ondelete="SET NULL")),
        sa.Column("format", sa.String(5), nullable=False, server_default="pdf"), sa.Column("lang", sa.String(2), nullable=False, server_default="ar"),
        sa.Column("frequency", sa.String(8), nullable=False, server_default="weekly"),
        sa.Column("weekday", sa.Integer(), nullable=False, server_default="6"), sa.Column("day_of_month", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("hour", sa.Integer(), nullable=False, server_default="7"),
        sa.Column("recipients", JSONB, nullable=False, server_default="[]"), sa.Column("prices", JSONB, nullable=False, server_default="{}"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("next_run_at", sa.DateTime(timezone=True), index=True), sa.Column("last_sent_at", sa.DateTime(timezone=True)),
        sa.Column("last_status", sa.String(12)), sa.Column("last_error", sa.Text()),
    )
    op.create_table(
        "report_shares", *_common(),
        sa.Column("token", sa.String(64), nullable=False, unique=True, index=True), sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("params", JSONB, nullable=False, server_default="{}"), sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False), sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("opens", sa.Integer(), nullable=False, server_default="0"), sa.Column("last_opened_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("report_shares")
    op.drop_table("report_schedules")
