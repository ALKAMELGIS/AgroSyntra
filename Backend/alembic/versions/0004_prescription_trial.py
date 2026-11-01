"""add trial strip-design columns to prescriptions

Revision ID: 0004_prescription_trial
Revises: 0003_zone_homogeneity
Create Date: 2026-10-28

A prescription can carry an optional on-farm strip trial: alternating control/treatment strips
generated from the field boundary at a chosen equipment-pass angle. `trial_config` stores the
agronomist's inputs (enabled, direction_deg, orientation, n_strips, control_width_m); `trial_geojson`
stores the generated strip FeatureCollection (regenerated whenever the trial config is created/edited).
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0004_prescription_trial"
down_revision = "0003_zone_homogeneity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("prescriptions", sa.Column("trial_config", JSONB(), nullable=True))
    op.add_column("prescriptions", sa.Column("trial_geojson", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("prescriptions", "trial_geojson")
    op.drop_column("prescriptions", "trial_config")
