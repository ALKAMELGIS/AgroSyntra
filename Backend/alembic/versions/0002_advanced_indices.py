"""grant the advanced_indices feature to paid plans

Revision ID: 0002_advanced_indices
Revises: 0001_initial
Create Date: 2026-10-23

SAVI, MSAVI, EVI, GNDVI, NDRE, CIre, NDII and NBR are gated by the `advanced_indices` plan feature.
New databases get it from the seeded catalog; this adds it to existing basic/professional/enterprise plans.
"""
from alembic import op

revision = "0002_advanced_indices"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

PLANS = "('basic', 'professional', 'enterprise')"


def upgrade() -> None:
    op.execute(f"""
        UPDATE plans SET features = features || '["advanced_indices"]'::jsonb
        WHERE code IN {PLANS} AND NOT features @> '["advanced_indices"]'::jsonb
    """)


def downgrade() -> None:
    op.execute(f"UPDATE plans SET features = features - 'advanced_indices' WHERE code IN {PLANS}")
