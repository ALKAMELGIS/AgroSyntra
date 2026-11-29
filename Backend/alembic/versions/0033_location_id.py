"""Location ID: a permanent number for each field in its organization (LOC-0042)

Revision ID: 0033_location_id
Revises: 0032_greenhouses
Create Date: 2026-11-29
"""
import sqlalchemy as sa

from alembic import op

revision = "0033_location_id"
down_revision = "0032_greenhouses"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fields", sa.Column("loc_seq", sa.Integer(), nullable=True))
    # existing fields are numbered per organization in the order they were made
    op.execute(
        """
        UPDATE fields SET loc_seq = n.rn FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY org_id ORDER BY created_at, id) AS rn FROM fields
        ) AS n WHERE fields.id = n.id
        """
    )
    op.create_unique_constraint("uq_fields_org_loc", "fields", ["org_id", "loc_seq"])


def downgrade() -> None:
    op.drop_constraint("uq_fields_org_loc", "fields", type_="unique")
    op.drop_column("fields", "loc_seq")
