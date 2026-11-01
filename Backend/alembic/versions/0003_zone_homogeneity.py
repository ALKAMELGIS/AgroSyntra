"""add homogeneity_pct to zones (for productivity-based sampling zones)

Revision ID: 0003_zone_homogeneity
Revises: 0002_advanced_indices
Create Date: 2026-10-24

Adaptive soil-sampling zones carry a within-zone homogeneity score (0-100%) alongside the
existing mean_value, shown next to each zone so an agronomist can see how uniform it is
before deciding whether to sample it.
"""
from alembic import op
import sqlalchemy as sa

revision = "0003_zone_homogeneity"
down_revision = "0002_advanced_indices"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("zones", sa.Column("homogeneity_pct", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("zones", "homogeneity_pct")
