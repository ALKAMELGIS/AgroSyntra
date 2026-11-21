"""Share of each field's clear pixels per legend class, on every index observation

Revision ID: 0029_class_shares
Revises: 0028_error_reports
Create Date: 2026-11-21
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0029_class_shares"
down_revision = "0028_error_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("index_observations", sa.Column("class_shares", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("index_observations", "class_shares")
