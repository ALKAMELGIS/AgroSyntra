"""Postgres advisory locks held on their own connection.

A Session hands its connection back to the pool at every commit, so a lock taken through the Session could be released on a
different connection (and stay held forever). Background jobs that commit as they go take the lock here instead.
"""
from __future__ import annotations

import threading

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session


_local: set[int] = set()  # SQLite: one machine, one API process, so an in-process lock is the whole story
_mx = threading.Lock()


class _LocalLock:
    def __init__(self, key: int):
        self.info = {"advisory_key": key, "local": True}

    def close(self) -> None:
        pass


def acquire(db: Session, key: int) -> Connection | None:
    if db.get_bind().dialect.name == "sqlite":
        with _mx:
            if key in _local:
                return None
            _local.add(key)
        return _LocalLock(key)  # type: ignore[return-value]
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
    if conn.info.get("local"):
        with _mx:
            _local.discard(conn.info["advisory_key"])
        return
    try:
        conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": conn.info.pop("advisory_key")})
        conn.commit()
    finally:
        conn.close()
