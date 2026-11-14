"""Error reports from the API and from browsers (admin → Errors)

Revision ID: 0028_error_reports
Revises: 0027_field_env_profiles
Create Date: 2026-11-15
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0028_error_reports"
down_revision = "0027_field_env_profiles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "error_reports",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("fingerprint", sa.String(40), nullable=False),
        sa.Column("kind", sa.String(120), nullable=False),
        sa.Column("message", sa.Text, nullable=False),
        sa.Column("detail", sa.Text),
        sa.Column("where", sa.String(500)),
        sa.Column("ref", sa.String(16)),
        sa.Column("release", sa.String(40)),
        sa.Column("user_agent", sa.String(300)),
        sa.Column("count", sa.Integer, nullable=False, server_default="1"),
        sa.Column("last_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="SET NULL")),
    )
    op.create_index("ix_error_reports_source", "error_reports", ["source"])
    op.create_index("ix_error_reports_fingerprint", "error_reports", ["fingerprint"])
    op.create_index("ix_error_reports_last_at", "error_reports", ["last_at"])


def downgrade() -> None:
    op.drop_table("error_reports")
