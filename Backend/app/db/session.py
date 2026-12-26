from collections.abc import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.db.types import is_sqlite


def make_engine(url: str):
    """SQLite (default, one local file) or PostgreSQL + PostGIS (servers)."""
    if is_sqlite(url):
        from app.db import sqlite_support

        sqlite_support.ensure_dir(url)
        eng = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30})
        event.listen(eng, "connect", sqlite_support.on_connect)
        return eng
    s = get_settings()
    return create_engine(url, pool_pre_ping=True, pool_size=s.db_pool_size, max_overflow=s.db_max_overflow,
                         connect_args={"connect_timeout": 8})


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
