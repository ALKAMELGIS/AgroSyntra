"""The agent's recommendations, the person's decision and the outcome seen in the field

Revision ID: 0034_agent_recommendations
Revises: 0033_location_id
Create Date: 2026-11-29
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

from alembic import op

revision = "0034_agent_recommendations"
down_revision = "0033_location_id"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "agent_recommendations",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE"), index=True),
        sa.Column("location_id", sa.String(16), nullable=False, server_default=""),
        sa.Column("kind", sa.String(24), nullable=False, server_default="other"),
        sa.Column("text", sa.String(300), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("question", sa.String(500), nullable=False, server_default=""),
        sa.Column("evidence", JSONB(), nullable=False, server_default="{}"),
        sa.Column("confidence", sa.String(8), nullable=False, server_default=""),
        sa.Column("status", sa.String(10), nullable=False, server_default="proposed"),
        sa.Column("decided_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("feedback", sa.Text(), nullable=False, server_default=""),
        sa.Column("outcome", sa.String(12), nullable=False, server_default=""),
        sa.Column("outcome_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("outcome_at", sa.DateTime(timezone=True)),
        sa.Column("measured", JSONB(), nullable=False, server_default="{}"),
    )


def downgrade() -> None:
    op.drop_table("agent_recommendations")
