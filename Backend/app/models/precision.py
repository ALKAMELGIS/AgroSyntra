import uuid
from datetime import date, datetime

from geoalchemy2 import Geometry
from sqlalchemy import Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin


class ZoneMap(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "zone_maps"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    source: Mapped[str] = mapped_column(String(30), nullable=False)  # productivity, vegetation, manual
    method: Mapped[str] = mapped_column(String(20), default="quantile", nullable=False)
    n_zones: Mapped[int] = mapped_column(Integer, nullable=False)
    scenes: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    image_key: Mapped[str | None] = mapped_column(String(300))
    corners: Mapped[list | None] = mapped_column(JSONB)
    # Full analysis configuration (index, seasons/months, weighting, thresholds, scene selection) — reproducible.
    params: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    # Field-level results: stable area %, seasons used/available, candidate scenes with skip reasons, ...
    stats: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    algorithm_version: Mapped[str] = mapped_column(String(20), default="", server_default="", nullable=False)
    class_names: Mapped[list | None] = mapped_column(JSONB)
    # Manual edits produce a new version that points at the map it was derived from.
    parent_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("zone_maps.id", ondelete="SET NULL"))
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1", nullable=False)

    zones: Mapped[list["Zone"]] = relationship(back_populates="zone_map", cascade="all, delete-orphan", order_by="Zone.zone_class")


class Zone(IdMixin, TenantMixin, Base):
    __tablename__ = "zones"

    zone_map_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("zone_maps.id", ondelete="CASCADE"), index=True)
    zone_class: Mapped[int] = mapped_column(Integer, nullable=False)  # 1 = lowest
    geom: Mapped[object] = mapped_column(Geometry("MULTIPOLYGON", srid=4326), nullable=False)
    area_ha: Mapped[float] = mapped_column(Float, nullable=False)
    mean_value: Mapped[float | None] = mapped_column(Float)
    homogeneity_pct: Mapped[float | None] = mapped_column(Float)  # 0-100, how uniform the zone is internally
    stable_pct: Mapped[float | None] = mapped_column(Float)  # share of the zone whose class held across seasons

    zone_map: Mapped[ZoneMap] = relationship(back_populates="zones")


class Prescription(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "prescriptions"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    zone_map_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("zone_maps.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)  # planting, fertilizer, crop_protection, irrigation, multiple
    products: Mapped[list] = mapped_column(JSONB, nullable=False)
    # products: [{name, unit, standard_rate, rates: {"1": r, "2": r, ...}}]
    summary: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    application_date: Mapped[date | None] = mapped_column(Date)
    # trial: {enabled, direction_deg, orientation: "parallel"|"perpendicular", n_strips, control_width_m}
    trial_config: Mapped[dict | None] = mapped_column(JSONB)
    trial_geojson: Mapped[dict | None] = mapped_column(JSONB)  # generated alternating control/treatment strip FeatureCollection
    zone_notes: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)  # {"<zone_class>": "note"}
    notes: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    # sent to machine data platforms: [{at, connection_id, connection, provider, mode, file_id, file_name, by}]
    deliveries: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)


class SamplingPlan(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "sampling_plans"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    zone_map_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("zone_maps.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    strategy: Mapped[str] = mapped_column(String(20), nullable=False)  # grid, zones
    params: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="planned", nullable=False)

    points: Mapped[list["SamplePoint"]] = relationship(back_populates="plan", cascade="all, delete-orphan", order_by="SamplePoint.number")


class SamplePoint(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "sample_points"

    plan_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("sampling_plans.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    zone_class: Mapped[int | None] = mapped_column(Integer)
    geom: Mapped[object] = mapped_column(Geometry("POINT", srid=4326), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)  # pending, collected, analyzed
    collected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    collected_geom: Mapped[object | None] = mapped_column(Geometry("POINT", srid=4326))
    depth_cm: Mapped[int | None] = mapped_column(Integer)
    results: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)  # {ph, om, n, p, k, moisture, ...}

    plan: Mapped[SamplingPlan] = relationship(back_populates="points")


class Trial(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "trials"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    objective: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="draft", nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date)

    treatments: Mapped[list["TrialTreatment"]] = relationship(back_populates="trial", cascade="all, delete-orphan")
    plots: Mapped[list["TrialPlot"]] = relationship(back_populates="trial", cascade="all, delete-orphan")


class TrialTreatment(IdMixin, TenantMixin, Base):
    __tablename__ = "trial_treatments"

    trial_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("trials.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_control: Mapped[bool] = mapped_column(default=False, nullable=False)

    trial: Mapped[Trial] = relationship(back_populates="treatments")


class TrialPlot(IdMixin, TenantMixin, Base):
    __tablename__ = "trial_plots"

    trial_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("trials.id", ondelete="CASCADE"), index=True)
    treatment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("trial_treatments.id", ondelete="CASCADE"))
    label: Mapped[str] = mapped_column(String(60), nullable=False)
    geom: Mapped[object] = mapped_column(Geometry("POLYGON", srid=4326), nullable=False)
    area_ha: Mapped[float] = mapped_column(Float, nullable=False)

    trial: Mapped[Trial] = relationship(back_populates="plots")


class TrialObservation(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "trial_observations"

    plot_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("trial_plots.id", ondelete="CASCADE"), index=True)
    observed_on: Mapped[date] = mapped_column(Date, nullable=False)
    metric: Mapped[str] = mapped_column(String(60), nullable=False)  # yield_t_ha, ndvi, plant_count, ...
    value: Mapped[float] = mapped_column(Float, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class YieldMap(IdMixin, TimestampMixin, TenantMixin, Base):
    """Cleaned yield-monitor map of one harvest (10 m grid, t/ha) + cleaning summary."""

    __tablename__ = "yield_maps"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    season_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("seasons.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    crop: Mapped[str] = mapped_column(String(80), default="", server_default="", nullable=False)
    harvested_on: Mapped[date | None] = mapped_column(Date)
    prescription_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("prescriptions.id", ondelete="SET NULL"))  # applied that season
    source_file: Mapped[str] = mapped_column(String(255), default="", server_default="", nullable=False)
    yield_column: Mapped[str] = mapped_column(String(80), nullable=False)
    unit: Mapped[str] = mapped_column(String(10), nullable=False)  # unit of the source column (converted to t/ha)
    stats: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    value_range: Mapped[list | None] = mapped_column(JSONB)
    grid_key: Mapped[str | None] = mapped_column(String(300))
    image_key: Mapped[str | None] = mapped_column(String(300))
    corners: Mapped[list | None] = mapped_column(JSONB)


class FieldLayer(IdMixin, TimestampMixin, TenantMixin, Base):
    """A measured map of the field from a file: soil electrical conductivity (Veris, EM38…), one soil-lab property
    (pH, P, K…) or an as-applied rate. Points are cleaned and gridded at 10 m in the field's UTM zone."""

    __tablename__ = "field_layers"

    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # ec, soil, as_applied
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    attribute: Mapped[str] = mapped_column(String(80), nullable=False)  # the file's column
    unit: Mapped[str] = mapped_column(String(30), default="", server_default="", nullable=False)
    measured_on: Mapped[date | None] = mapped_column(Date)
    source_file: Mapped[str] = mapped_column(String(255), default="", server_default="", nullable=False)
    method: Mapped[str] = mapped_column(String(20), default="grid", server_default="grid", nullable=False)  # grid (dense), idw (samples)
    stats: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    value_range: Mapped[list | None] = mapped_column(JSONB)
    ramp: Mapped[list | None] = mapped_column(JSONB)
    points: Mapped[list | None] = mapped_column(JSONB)  # sparse samples: [[lon, lat, value], …] for markers
    grid_key: Mapped[str | None] = mapped_column(String(300))
    image_key: Mapped[str | None] = mapped_column(String(300))
    corners: Mapped[list | None] = mapped_column(JSONB)
