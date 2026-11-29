import uuid
from datetime import date, datetime

from sqlalchemy import Date, Float, ForeignKey, Index, Integer, SmallInteger, String, Text, UniqueConstraint, case, event, func, select
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.orm import Session as OrmSession

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime, Geometry


class Farm(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "farms"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)


class FieldGroup(IdMixin, TimestampMixin, TenantMixin, Base):
    """User-defined group of fields (cuts across farms: e.g. "Pivots", "Organic", "Contract A")."""

    __tablename__ = "field_groups"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_field_group_org_name"),)

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    color: Mapped[str] = mapped_column(String(9), default="#16B364", nullable=False)


class Season(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "seasons"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_season_org_name"),)

    name: Mapped[str] = mapped_column(String(60), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    # Fields that are not farmed in this season (crop rotation shows them greyed out): list of field id strings
    excluded_fields: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)


class Field(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "fields"
    __table_args__ = (UniqueConstraint("org_id", "loc_seq", name="uq_fields_org_loc"),)

    # Location ID: the field's permanent number in its organization (LOC-0042), the key that links its GIS feature to
    # every record about it — imagery, sensors, operations, costs, greenhouse profile, alerts and the agent's answers.
    # Given on insert (see below) as the next number in the organization, and never changed.
    loc_seq: Mapped[int | None] = mapped_column(Integer)

    farm_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("farms.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    geom: Mapped[object] = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=True), nullable=False)
    area_ha: Mapped[float] = mapped_column(Float, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    group_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("field_groups.id", ondelete="SET NULL"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="active", server_default="active", nullable=False)  # active, fallow, archived
    irrigation: Mapped[str] = mapped_column(String(40), default="", server_default="", nullable=False)  # rainfed, pivot, drip, sprinkler, flood, ...
    soil_type: Mapped[str] = mapped_column(String(60), default="", server_default="", nullable=False)
    # Irrigation system details for water planning: efficiency, pump flow, pivot depth at 100 % speed, root depth, ...
    irrigation_config: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    # Set whenever the boundary changes: analyses computed before this moment describe an old boundary.
    geom_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # How this field is drawn on the map, set from its options menu: {color, opacity (fill 0–1), outline, width}; empty = default
    display: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)

    # crop history, ordered so that crops[0] is the latest season that has started (what is on the field now);
    # planned future seasons come after the history
    crops: Mapped[list["FieldSeason"]] = relationship(back_populates="field", cascade="all, delete-orphan", order_by=lambda: _crop_order())

    @property
    def location_id(self) -> str | None:
        return location_id(self.loc_seq)


class FieldSeason(IdMixin, TimestampMixin, TenantMixin, Base):
    """Crop grown on a field in a season."""

    __tablename__ = "field_seasons"
    __table_args__ = (UniqueConstraint("field_id", "season_id", name="uq_field_season"),)

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    season_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="CASCADE"), index=True)
    crop: Mapped[str] = mapped_column(String(80), nullable=False)
    variety: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    sowing_date: Mapped[date | None] = mapped_column(Date)
    harvest_date: Mapped[date | None] = mapped_column(Date)
    expected_yield_t_ha: Mapped[float | None] = mapped_column(Float)
    actual_yield_t_ha: Mapped[float | None] = mapped_column(Float)
    # Later crops of the same season (double cropping), in growing order: [{crop, variety, sowing_date, harvest_date, expected_yield_t_ha, actual_yield_t_ha}]
    extra: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)

    field: Mapped[Field] = relationship(back_populates="crops")


class Operation(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "operations"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    season_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="SET NULL"))
    prescription_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("prescriptions.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(40), nullable=False)  # tillage, planting, fertilizing, spraying, irrigation, harvest, other
    status: Mapped[str] = mapped_column(String(20), default="planned", nullable=False)  # planned, in_progress, done, cancelled
    planned_date: Mapped[date | None] = mapped_column(Date)
    completed_date: Mapped[date | None] = mapped_column(Date)
    area_ha: Mapped[float | None] = mapped_column(Float)
    inputs: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)  # [{product, rate, unit}]
    cost: Mapped[float | None] = mapped_column(Float)
    currency: Mapped[str] = mapped_column(String(3), default="USD", nullable=False)
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class Note(IdMixin, TimestampMixin, TenantMixin, Base):
    """Geo-referenced scouting note."""

    __tablename__ = "notes"
    __table_args__ = (UniqueConstraint("org_id", "client_id", name="uq_notes_org_client"), Index("ix_notes_org_status", "org_id", "status"))

    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    geom: Mapped[object] = mapped_column(Geometry("POINT", srid=4326), nullable=False)
    color: Mapped[str] = mapped_column(String(9), default="#E5484D", nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="other", nullable=False)
    subcategory: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    photos: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)  # storage keys
    observed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(12), default="open", server_default="open", nullable=False)  # open | resolved
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    client_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))  # generated on the device (offline queue)
    severity: Mapped[int | None] = mapped_column(SmallInteger)


class WeatherCache(IdMixin, TimestampMixin, Base):
    __tablename__ = "weather_cache"

    key: Mapped[str] = mapped_column(String(200), unique=True, nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    hits: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class FieldFavorite(IdMixin, TimestampMixin, TenantMixin, Base):
    """Per-user starred field."""

    __tablename__ = "field_favorites"
    __table_args__ = (UniqueConstraint("user_id", "field_id", name="uq_field_favorite_user_field"),)

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)


class Alert(IdMixin, TimestampMixin, TenantMixin, Base):
    """Something the farmer should know without opening the app: new clear image, vegetation/moisture drop, weather."""

    __tablename__ = "alerts"
    __table_args__ = (UniqueConstraint("org_id", "dedupe_key", name="uq_alert_org_key"), Index("ix_alerts_org_created", "org_id", "created_at"))

    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)  # new_image | vegetation_drop | moisture_drop | heat | frost | wind | rain
    severity: Mapped[str] = mapped_column(String(10), default="info", nullable=False)  # info | warning | critical
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    body: Mapped[str] = mapped_column(Text, default="", nullable=False)
    data: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    dedupe_key: Mapped[str] = mapped_column(String(200), nullable=False)
    read_by: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)  # user ids
    emailed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    whatsapp_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # sent to WhatsApp subscribers (or skipped)


class AlertPreference(IdMixin, TimestampMixin, TenantMixin, Base):
    """Per-user alert choices within an organisation."""

    __tablename__ = "alert_preferences"
    __table_args__ = (UniqueConstraint("org_id", "user_id", name="uq_alert_pref_user"),)

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    prefs: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)


class MonitoringState(IdMixin, TimestampMixin, TenantMixin, Base):
    """Last automatic scan of an organisation (shown as "checked 2 h ago")."""

    __tablename__ = "monitoring_state"
    __table_args__ = (UniqueConstraint("org_id", name="uq_monitoring_org"),)

    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_result: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)


def _crop_order():
    start = select(Season.start_date).where(Season.id == FieldSeason.season_id).correlate_except(Season).scalar_subquery()
    return [case((start <= func.current_date(), 0), else_=1), start.desc(), FieldSeason.created_at.desc()]


LOC_RE = r"(?i)\bLOC[-\s]?0*(\d{1,7})\b"


def location_id(seq: int | None) -> str | None:
    """LOC-0042 for a field's location number."""
    return f"LOC-{seq:04d}" if seq else None


def parse_location_id(text: str | None) -> int | None:
    """The number in a Location ID written in a question ("LOC-0042", "loc 42", "LOC42"), else None."""
    import re

    m = re.search(LOC_RE, text or "")
    return int(m.group(1)) if m else None


@event.listens_for(OrmSession, "before_flush")
def _give_location_ids(session, _ctx, _instances) -> None:
    """New fields get the next Location ID of their organization: one query per organization per flush, then counted
    up in memory, so several fields made in one flush get distinct numbers."""
    new = [o for o in session.new if isinstance(o, Field) and o.loc_seq is None and o.org_id is not None]
    if not new:
        return
    by_org: dict = {}
    for f in new:
        by_org.setdefault(f.org_id, []).append(f)
    for org_id, items in by_org.items():
        with session.no_autoflush:
            top = session.execute(select(func.coalesce(func.max(Field.loc_seq), 0)).where(Field.org_id == org_id)).scalar() or 0
        for i, f in enumerate(items, start=1):
            f.loc_seq = top + i


def backfill_location_ids(db) -> int:
    """Number the fields that have no Location ID yet, per organization, after its highest number, oldest first."""
    rows = db.execute(select(Field.id, Field.org_id).where(Field.loc_seq.is_(None)).order_by(Field.org_id, Field.created_at, Field.id)).all()
    if not rows:
        return 0
    top = dict(db.execute(select(Field.org_id, func.max(Field.loc_seq)).where(Field.loc_seq.is_not(None)).group_by(Field.org_id)).all())
    for fid, org in rows:
        top[org] = (top.get(org) or 0) + 1
        db.execute(Field.__table__.update().where(Field.id == fid).values(loc_seq=top[org]))
    db.commit()
    return len(rows)
