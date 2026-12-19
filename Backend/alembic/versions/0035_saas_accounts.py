"""Accounts and SaaS: support staff, two-step sign-in, Google sign-in, onboarding, deletion grace

Revision ID: 0035_saas_accounts
Revises: 0034_agent_recommendations
Create Date: 2026-12-19
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0035_saas_accounts"
down_revision = "0034_agent_recommendations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("platform_role", sa.String(20)))
    op.add_column("users", sa.Column("totp_secret", sa.String(64)))
    op.add_column("users", sa.Column("google_sub", sa.String(64)))
    op.create_unique_constraint("uq_users_google_sub", "users", ["google_sub"])
    op.add_column("organizations", sa.Column("crops", JSONB(), nullable=False, server_default="[]"))
    op.add_column("organizations", sa.Column("onboarded_at", sa.DateTime(timezone=True)))
    op.add_column("organizations", sa.Column("delete_after", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("organizations", "delete_after")
    op.drop_column("organizations", "onboarded_at")
    op.drop_column("organizations", "crops")
    op.drop_constraint("uq_users_google_sub", "users")
    op.drop_column("users", "google_sub")
    op.drop_column("users", "totp_secret")
    op.drop_column("users", "platform_role")
