"""The Advisor's memory of the farm, and the log of what it prepared and what was confirmed

Revision ID: 0030_agent_actions
Revises: 0029_class_shares
Create Date: 2026-11-23
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0030_agent_actions"
down_revision = "0029_class_shares"
branch_labels = None
depends_on = None


def _base() -> list:
    return [
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
    ]


def upgrade() -> None:
    op.create_table(
        "farm_facts",
        *_base(),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("text", sa.String(500), nullable=False),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.UniqueConstraint("org_id", "key", name="uq_farm_facts_org_key"),
    )
    op.create_index("ix_farm_facts_org_id", "farm_facts", ["org_id"])
    op.create_table(
        "agent_actions",
        *_base(),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False, server_default=""),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE")),
        sa.Column("summary", sa.String(300), nullable=False),
        sa.Column("payload", JSONB(), nullable=False, server_default="{}"),
        sa.Column("source", sa.String(12), nullable=False, server_default="chat"),
        sa.Column("dedupe", sa.String(120)),
        sa.Column("status", sa.String(10), nullable=False, server_default="proposed"),
        sa.Column("result", JSONB(), nullable=False, server_default="{}"),
        sa.Column("decided_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_agent_actions_org_id", "agent_actions", ["org_id"])
    op.create_index("ix_agent_actions_org_dedupe", "agent_actions", ["org_id", "dedupe"])


def downgrade() -> None:
    op.drop_table("agent_actions")
    op.drop_table("farm_facts")
