"""GIS data layers brought into the map from files (GeoJSON, KML/KMZ, Shapefile, File Geodatabase, Excel/CSV) or
services (ArcGIS REST, WFS, WMS, WMTS). A layer keeps its own style, filter, order and field schema; its features keep
their original id and every attribute, so exports and updates round-trip."""

import uuid

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID


class GisLayer(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "gis_layers"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # vector (features stored here) · table (attributes only, no geometry) · raster (drawn from a WMS / WMTS / ArcGIS service)
    kind: Mapped[str] = mapped_column(String(10), nullable=False, default="vector")
    # geojson · kml · kmz · shapefile · gdb · gpkg · xlsx · csv · arcgis · wfs · wms · wmts
    source_type: Mapped[str] = mapped_column(String(20), nullable=False)
    source_name: Mapped[str] = mapped_column(String(500), nullable=False, default="", server_default="")  # file name or URL
    source_layer: Mapped[str] = mapped_column(String(300), nullable=False, default="", server_default="")  # sub-layer / feature class
    geometry_type: Mapped[str] = mapped_column(String(30), nullable=False, default="", server_default="")  # Point, LineString, Polygon, mixed
    id_field: Mapped[str] = mapped_column(String(120), nullable=False, default="", server_default="")  # the source's own feature id
    # [{name, type, alias, autofill}] in the source's order
    schema: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)
    # {color, fill_opacity, stroke, width, symbol, size, opacity, label_field}
    style: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    # {match: all|any, rules: [{field, op, value}]}
    filter: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    visible: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1", nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    feature_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    bbox: Mapped[list | None] = mapped_column(JSONB)
    # service details: url template for rasters, original CRS, service fields, sheet, coordinate columns …
    meta: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)


class GisFeature(IdMixin, TenantMixin, Base):
    __tablename__ = "gis_features"

    layer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("gis_layers.id", ondelete="CASCADE"), index=True, nullable=False)
    seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # source order
    source_id: Mapped[str] = mapped_column(String(200), nullable=False, default="", server_default="")
    geometry: Mapped[dict | None] = mapped_column(JSONB)  # GeoJSON, WGS84
    props: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    minx: Mapped[float | None] = mapped_column(Float)
    miny: Mapped[float | None] = mapped_column(Float)
    maxx: Mapped[float | None] = mapped_column(Float)
    maxy: Mapped[float | None] = mapped_column(Float)
