"""Small query helpers that read the same on SQLite and PostgreSQL."""

from __future__ import annotations

from sqlalchemy import Boolean, String, text
from sqlalchemy.sql.elements import TextClause

from app.db.types import IS_SQLITE, UUID, DateTime


def json_list_has(col, value: str):
    """`value` is an element of the JSON list in `col`."""
    if IS_SQLITE:
        return col.cast(String).like(f'%"{value}"%')
    return col.contains([value])


def positions_sql(sql: str) -> TextClause:
    """Raw SQL over fleet_positions with `ts` / `t` / `field_id` read back as aware datetimes and UUIDs on both databases."""
    cols = {"ts": DateTime(timezone=True), "field_id": UUID(as_uuid=True), "working": Boolean(), "engine_on": Boolean()}
    if " AS t " in sql or sql.rstrip().endswith(" AS t") or "AS t FROM" in sql:
        cols["t"] = DateTime(timezone=True)
    return text(sql).columns(**{k: v for k, v in cols.items() if k in sql})


def day_of(col):
    """The (UTC) calendar day of a timestamp column."""
    from sqlalchemy import Date, cast, func, type_coerce

    return type_coerce(func.date(col), Date) if IS_SQLITE else cast(col, Date)
