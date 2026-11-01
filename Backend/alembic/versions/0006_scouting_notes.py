"""scouting notes: status (open/resolved), offline client id, severity

Revision ID: 0006_scouting_notes
Revises: 0005_workspace_zones_vra
Create Date: 2026-11-01

- notes.status / resolved_at / resolved_by: OneSoil-style open → resolved workflow
- notes.client_id: id generated on the phone, so a note queued offline and synced twice is stored once
- notes.severity: 1 low · 2 medium · 3 high
"""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0006_scouting_notes"
down_revision = "0005_workspace_zones_vra"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notes", sa.Column("status", sa.String(12), nullable=False, server_default="open"))
    op.add_column("notes", sa.Column("resolved_at", sa.DateTime(timezone=True)))
    op.add_column("notes", sa.Column("resolved_by", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.add_column("notes", sa.Column("client_id", UUID(as_uuid=True)))
    op.add_column("notes", sa.Column("severity", sa.SmallInteger()))
    op.create_index("ix_notes_org_status", "notes", ["org_id", "status"])
    op.create_unique_constraint("uq_notes_org_client", "notes", ["org_id", "client_id"])


def downgrade() -> None:
    op.drop_constraint("uq_notes_org_client", "notes", type_="unique")
    op.drop_index("ix_notes_org_status", "notes")
    for c in ("severity", "client_id", "resolved_by", "resolved_at", "status"):
        op.drop_column("notes", c)
