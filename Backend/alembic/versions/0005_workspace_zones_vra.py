"""field workspace, productivity-zone versioning and VRA upgrades

Revision ID: 0005_workspace_zones_vra
Revises: 0004_prescription_trial
Create Date: 2026-10-31

- fields: status / irrigation / soil_type / group / geom_updated_at; field groups; per-user favourites
- zone_maps: full analysis params, stats, algorithm version, class names, edit versioning (parent/version)
- zones: per-zone stability
- prescriptions: per-zone notes, free notes
- jobs: cooperative cancellation flag
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0005_workspace_zones_vra"
down_revision = "0004_prescription_trial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "field_groups",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE", name="fk_field_groups_org_id_organizations"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("color", sa.String(9), nullable=False, server_default="#16B364"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_field_groups"),
        sa.UniqueConstraint("org_id", "name", name="uq_field_group_org_name"),
    )
    op.create_index("ix_field_groups_org_id", "field_groups", ["org_id"])

    op.add_column("fields", sa.Column("group_id", UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_fields_group_id_field_groups", "fields", "field_groups", ["group_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_fields_group_id", "fields", ["group_id"])
    op.add_column("fields", sa.Column("status", sa.String(20), nullable=False, server_default="active"))
    op.add_column("fields", sa.Column("irrigation", sa.String(40), nullable=False, server_default=""))
    op.add_column("fields", sa.Column("soil_type", sa.String(60), nullable=False, server_default=""))
    op.add_column("fields", sa.Column("geom_updated_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "field_favorites",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE", name="fk_field_favorites_org_id_organizations"), nullable=False),
        sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE", name="fk_field_favorites_user_id_users"), nullable=False),
        sa.Column("field_id", UUID(as_uuid=True), sa.ForeignKey("fields.id", ondelete="CASCADE", name="fk_field_favorites_field_id_fields"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_field_favorites"),
        sa.UniqueConstraint("user_id", "field_id", name="uq_field_favorite_user_field"),
    )
    for col in ("org_id", "user_id", "field_id"):
        op.create_index(f"ix_field_favorites_{col}", "field_favorites", [col])

    op.add_column("zone_maps", sa.Column("params", JSONB(), nullable=False, server_default="{}"))
    op.add_column("zone_maps", sa.Column("stats", JSONB(), nullable=False, server_default="{}"))
    op.add_column("zone_maps", sa.Column("algorithm_version", sa.String(20), nullable=False, server_default=""))
    op.add_column("zone_maps", sa.Column("class_names", JSONB(), nullable=True))
    op.add_column("zone_maps", sa.Column("parent_id", UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_zone_maps_parent_id_zone_maps", "zone_maps", "zone_maps", ["parent_id"], ["id"], ondelete="SET NULL")
    op.add_column("zone_maps", sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("zones", sa.Column("stable_pct", sa.Float(), nullable=True))

    op.add_column("prescriptions", sa.Column("zone_notes", JSONB(), nullable=False, server_default="{}"))
    op.add_column("prescriptions", sa.Column("notes", sa.Text(), nullable=False, server_default=""))

    op.add_column("jobs", sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default="false"))


def downgrade() -> None:
    op.drop_column("jobs", "cancel_requested")
    op.drop_column("prescriptions", "notes")
    op.drop_column("prescriptions", "zone_notes")
    op.drop_column("zones", "stable_pct")
    op.drop_column("zone_maps", "version")
    op.drop_constraint("fk_zone_maps_parent_id_zone_maps", "zone_maps", type_="foreignkey")
    op.drop_column("zone_maps", "parent_id")
    op.drop_column("zone_maps", "class_names")
    op.drop_column("zone_maps", "algorithm_version")
    op.drop_column("zone_maps", "stats")
    op.drop_column("zone_maps", "params")
    op.drop_table("field_favorites")
    op.drop_column("fields", "geom_updated_at")
    op.drop_column("fields", "soil_type")
    op.drop_column("fields", "irrigation")
    op.drop_column("fields", "status")
    op.drop_index("ix_fields_group_id", "fields")
    op.drop_constraint("fk_fields_group_id_field_groups", "fields", type_="foreignkey")
    op.drop_column("fields", "group_id")
    op.drop_table("field_groups")
