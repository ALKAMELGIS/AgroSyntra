"""Column types that work on both databases.

AgroSyntra runs on SQLite by default (one file, nothing to install) and on PostgreSQL + PostGIS when DATABASE_URL points
there (servers with many users). Models import UUID / JSONB / Geometry / DateTime from here instead of from the dialects;
on PostgreSQL they are exactly the native types, so existing databases and migrations are unchanged.

On SQLite:
- UUID      → sqlalchemy.Uuid (32-char hex text)
- JSONB     → JSON (text, queried with json_extract)
- Geometry  → WKB bytes; read back as geoalchemy2 WKBElement, so geo.from_db / to_shape work unchanged
- DateTime  → always handed back time-zone aware (UTC), like PostgreSQL's timestamptz
"""

from __future__ import annotations

from datetime import UTC, datetime

import sqlalchemy as sa
from sqlalchemy.types import TypeDecorator

from app.core.config import get_settings


def is_sqlite(url: str | None = None) -> bool:
    return (url or get_settings().database_url).startswith("sqlite")


IS_SQLITE = is_sqlite()


class _SqliteGeometry(TypeDecorator):
    """A geometry stored as WKB. Accepts shapely geometries, WKBElement / WKTElement and (E)WKT strings."""

    impl = sa.LargeBinary
    cache_ok = True

    def __init__(self, geometry_type: str | None = None, srid: int = 4326, **_kw):
        super().__init__()
        self.geometry_type = geometry_type
        self.srid = srid

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        from shapely import wkb, wkt

        if isinstance(value, (bytes, bytearray, memoryview)):
            return bytes(value)
        if isinstance(value, str):
            s = value.split(";", 1)[1] if value.upper().startswith("SRID=") else value
            return wkb.dumps(wkt.loads(s))
        data = getattr(value, "data", None)  # geoalchemy2 elements
        if data is not None:
            if isinstance(data, str):
                s = data.split(";", 1)[1] if data.upper().startswith("SRID=") else data
                try:
                    return wkb.dumps(wkt.loads(s))
                except Exception:  # noqa: BLE001 - hex WKB
                    return bytes.fromhex(s)
            return bytes(data)
        return wkb.dumps(value)  # shapely

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        from geoalchemy2.elements import WKBElement

        return WKBElement(bytes(value), srid=self.srid)


class _UtcDateTime(TypeDecorator):
    """SQLite has no time zones: store UTC, hand back aware datetimes (PostgreSQL timestamptz behaviour)."""

    impl = sa.DateTime
    cache_ok = True

    def __init__(self, timezone: bool = True, **_kw):
        super().__init__()

    def process_bind_param(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is not None:
            value = value.astimezone(UTC).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value


class _SqliteUUID(TypeDecorator):
    """UUID as hex text; like PostgreSQL it also accepts the id as a string."""

    impl = sa.Uuid
    cache_ok = True

    def __init__(self, as_uuid: bool = True, **_kw):
        super().__init__(as_uuid=True)

    def process_bind_param(self, value, dialect):
        if isinstance(value, str):
            import uuid

            return uuid.UUID(value)
        return value


if IS_SQLITE:
    UUID = _SqliteUUID

    JSONB = sa.JSON
    Geometry = _SqliteGeometry
    DateTime = _UtcDateTime
    BigInteger = sa.BigInteger().with_variant(sa.Integer(), "sqlite")
else:
    from geoalchemy2 import Geometry  # noqa: F401
    from sqlalchemy import BigInteger, DateTime  # noqa: F401
    from sqlalchemy.dialects.postgresql import JSONB, UUID  # noqa: F401
