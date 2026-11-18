"""What SQLite needs to stand in for PostgreSQL + PostGIS on a single machine.

- connection pragmas: foreign keys (ON DELETE CASCADE), WAL so the API and background jobs can read while one writes
- the few spatial SQL functions the app uses in raw SQL (ST_X, ST_Y), implemented over WKB in Python
- parameter adapters so raw SQL binds UUIDs and datetimes exactly as the ORM stores them
- schema creation: SQLite gets the schema from the models (the Alembic migrations are PostgreSQL DDL); later releases
  add their new tables and columns the same way, and the Alembic version is recorded for reference
"""

from __future__ import annotations

import logging
import os
import sqlite3
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

log = logging.getLogger("agrosyntra.db")


def _adapt_datetime(v: datetime) -> str:
    if v.tzinfo is not None:
        v = v.astimezone(UTC).replace(tzinfo=None)
    return v.strftime("%Y-%m-%d %H:%M:%S.%f")


sqlite3.register_adapter(uuid.UUID, lambda u: u.hex)
sqlite3.register_adapter(datetime, _adapt_datetime)
sqlite3.register_adapter(date, lambda d: d.isoformat())


def ensure_dir(url: str) -> None:
    path = url.split("///", 1)[1] if "///" in url else ""
    if path and path != ":memory:":
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)


def _point(b):
    if b is None:
        return None
    from shapely import wkb

    try:
        return wkb.loads(bytes(b))
    except Exception:  # noqa: BLE001
        return None


def _st_x(b):
    p = _point(b)
    return None if p is None or p.is_empty else float(p.centroid.x)


def _st_y(b):
    p = _point(b)
    return None if p is None or p.is_empty else float(p.centroid.y)


def on_connect(dbapi_conn, _record) -> None:
    cur = dbapi_conn.cursor()
    for pragma in ("PRAGMA foreign_keys=ON", "PRAGMA journal_mode=WAL", "PRAGMA synchronous=NORMAL", "PRAGMA busy_timeout=30000"):
        try:
            cur.execute(pragma)
        except sqlite3.DatabaseError:  # e.g. WAL on a read-only or network folder
            pass
    cur.close()
    dbapi_conn.create_function("ST_X", 1, _st_x, deterministic=True)
    dbapi_conn.create_function("ST_Y", 1, _st_y, deterministic=True)


def _alembic_head() -> str | None:
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        cfg = Config()
        cfg.set_main_option("script_location", os.path.join(here, "alembic"))
        return ScriptDirectory.from_config(cfg).get_current_head()
    except Exception:  # noqa: BLE001
        return None


def ensure_schema(engine: Engine) -> dict:
    """Create missing tables, add missing columns, record the schema version. Safe to run at every start."""
    import app.models  # noqa: F401 - registers the tables
    from app.db.base import Base

    md = Base.metadata
    added: list[str] = []
    with engine.begin() as c:
        existing = set(inspect(c).get_table_names())
        md.create_all(c)
        new_tables = [t for t in md.tables if t not in existing]
        insp = inspect(c)
        for table in md.sorted_tables:
            if table.name not in existing:
                continue
            have = {col["name"] for col in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col.type.compile(dialect=c.dialect)}'
                default = col.server_default.arg if col.server_default is not None and isinstance(col.server_default.arg, str) else None
                if default is not None:
                    ddl += " DEFAULT '" + default.replace("'", "''") + "'"
                    if not col.nullable:
                        ddl += " NOT NULL"
                c.execute(text(ddl))
                added.append(f"{table.name}.{col.name}")
        c.execute(text("CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)"))
        head = _alembic_head()
        if head:
            c.execute(text("DELETE FROM alembic_version"))
            c.execute(text("INSERT INTO alembic_version (version_num) VALUES (:v)"), {"v": head})
    if new_tables or added:
        log.info("SQLite schema: %d new tables, %d new columns", len(new_tables), len(added))
    return {"new_tables": new_tables, "new_columns": added}


def copy_from_postgres(src_url: str, dst: Engine, only_if_empty: bool = True) -> dict:
    """Copy every AgroSyntra table from a PostgreSQL database into this SQLite database (fields, layers, users, ...)."""
    import geoalchemy2  # noqa: F401 - teaches reflection the geometry type
    from sqlalchemy import MetaData, create_engine, select

    import app.models  # noqa: F401
    from app.db.base import Base

    ensure_schema(dst)
    src = create_engine(src_url)
    names = [t.name for t in Base.metadata.sorted_tables]
    smd = MetaData()
    smd.reflect(src, only=[n for n in names if n in set(inspect(src).get_table_names())])
    with dst.connect() as c:
        if only_if_empty and c.execute(text("SELECT count(*) FROM users")).scalar():
            raise RuntimeError("This SQLite database already has users; refusing to mix in another database")
    counts: dict[str, int] = {}
    from shapely import wkb

    with src.connect() as s, dst.begin() as d:
        d.execute(text("PRAGMA defer_foreign_keys=ON"))
        for t in Base.metadata.sorted_tables:
            st = smd.tables.get(t.name)
            if st is None:
                continue
            cols = [c for c in t.columns if c.name in st.c]
            n = 0
            batch: list[dict] = []
            for row in s.execute(select(*[st.c[c.name] for c in cols])).mappings():
                r = dict(row)
                for k, v in r.items():
                    if hasattr(v, "desc") and hasattr(v, "srid"):  # geoalchemy2 element → plain WKB
                        from geoalchemy2.shape import to_shape

                        r[k] = wkb.dumps(to_shape(v))
                batch.append(r)
                if len(batch) >= 500:
                    d.execute(t.insert(), batch)
                    n += len(batch)
                    batch = []
            if batch:
                d.execute(t.insert(), batch)
                n += len(batch)
            counts[t.name] = n
    src.dispose()
    return counts
