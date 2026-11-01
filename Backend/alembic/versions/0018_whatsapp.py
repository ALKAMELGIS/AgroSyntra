"""alerts sent on WhatsApp

Revision ID: 0018_whatsapp
Revises: 0017_report_delivery
Create Date: 2026-11-01
"""
import sqlalchemy as sa

from alembic import op

revision = "0018_whatsapp"
down_revision = "0017_report_delivery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("alerts", sa.Column("whatsapp_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("alerts", "whatsapp_at")
