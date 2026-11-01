"""Postgres advisory locks held on their own connection.

A Session hands its connection back to the pool at every commit, so a lock taken through the Session could be released on a
different connection (and stay held forever). Background jobs that commit as they go take the lock here instead.
"""
from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session


def acquire(db: Session, key: int) -> Connection | None:
    conn = db.get_bind().connect()
    got = conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": key}).scalar()
    conn.commit()
    if not got:
        conn.close()
        return None
    conn.info["advisory_key"] = key
    return conn


def release(conn: Connection | None) -> None:
    if conn is None:
        return
    try:
        conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": conn.info.pop("advisory_key")})
        conn.commit()
    finally:
        conn.close()
