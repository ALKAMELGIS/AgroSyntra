"""Deleting a field deletes everything that belongs to it: no orphaned layer, image, grid, job or record survives.

The dependency graph comes from the schema itself: every table whose foreign key reaches `fields` (directly or through
another dependent table, e.g. zones → zone maps → field) is walked, rows are deleted children-first (or their link set
to NULL where the schema says the row outlives the field, e.g. a machine's GPS positions). This does not rely on the
database enforcing ON DELETE (SQLite only does with a pragma), so it behaves the same on SQLite and PostgreSQL.

Files go too: index images and their contrast renderings, zone / yield / layer images and grids, note photos and the
field's storage folders. References kept in JSON (background jobs, report schedules) are cleaned. Map caches that
could still draw the field are emptied.
"""

from __future__ import annotations

import logging
import shutil
import uuid
from collections import defaultdict

from sqlalchemy import Table, delete, func, select, update
from sqlalchemy.orm import Session

from app.db.base import Base
from app.services import storage

log = logging.getLogger("agrosyntra.purge")


def _dependents(root: str = "fields") -> list[tuple[Table, str, str, str]]:
    """(table, fk column, parent table, ondelete) for every foreign key that reaches `root`, parents before children."""
    import app.models  # noqa: F401

    reach = {root}
    edges: list[tuple[Table, str, str, str]] = []
    changed = True
    while changed:
        changed = False
        for t in Base.metadata.sorted_tables:
            for fk in t.foreign_keys:
                parent = fk.column.table.name
                if parent in reach and (t, fk.parent.name, parent) not in {(a, b, c) for a, b, c, _ in edges}:
                    edges.append((t, fk.parent.name, parent, (fk.ondelete or "").upper()))
                    if (fk.ondelete or "").upper() == "CASCADE" and t.name not in reach:
                        reach.add(t.name)
                        changed = True
    return edges


def plan(db: Session, field_id: uuid.UUID) -> dict:
    """Which rows a field's deletion removes (by table) and which links it clears — also used to report it."""
    ids: dict[str, set] = defaultdict(set)
    ids["fields"].add(field_id)
    nulls: list[tuple[Table, str, set]] = []
    edges = _dependents()
    for _ in range(len(edges) + 1):  # until no table gains rows
        grew = False
        for t, col, parent, mode in edges:
            if not ids.get(parent) or "id" not in t.c:
                continue
            if mode != "CASCADE":
                continue
            new = set(db.scalars(select(t.c.id).where(t.c[col].in_(ids[parent])))) - ids[t.name]
            if new:
                ids[t.name] |= new
                grew = True
        if not grew:
            break
    # rows that outlive the field (or rows of other fields pointing at what goes): their link is cleared
    for t, col, parent, mode in edges:
        if mode != "CASCADE" and ids.get(parent):
            cond = [t.c[col].in_(ids[parent])]
            if ids.get(t.name):  # "id NOT IN (NULL)" is never true in SQL: only exclude when there are rows to exclude
                cond.append(~t.c.id.in_(ids[t.name]))
            n = db.scalar(select(func.count()).select_from(t).where(*cond))
            if n:
                nulls.append((t, col, ids[parent]))
    return {"delete": ids, "set_null": nulls}


def _files(db: Session, ids: dict[str, set]) -> set[str]:
    from app.models import FieldLayer, IndexObservation, Note, YieldMap, ZoneMap

    keys: set[str] = set()
    for model, cols in ((IndexObservation, ("image_key",)), (ZoneMap, ("image_key",)), (YieldMap, ("grid_key", "image_key")), (FieldLayer, ("grid_key", "image_key"))):
        rows = ids.get(model.__tablename__)
        if not rows:
            continue
        for rec in db.execute(select(*[getattr(model, c) for c in cols]).where(model.id.in_(rows))):
            for k in rec:
                if k:
                    keys.add(k)
                    keys.add(storage.sibling(k, "c"))  # the contrast rendering
    if ids.get(Note.__tablename__):
        for photos in db.scalars(select(Note.photos).where(Note.id.in_(ids[Note.__tablename__]))):
            keys.update(k for k in (photos or []) if isinstance(k, str))
    return keys


def purge_field(db: Session, field) -> dict:
    """Delete `field` and everything that depends on it. Commits. Returns what was removed."""
    from app.models import Job, ReportSchedule

    fid, org = field.id, field.org_id
    p = plan(db, fid)
    ids, nulls = p["delete"], p["set_null"]
    files = _files(db, ids)
    folders = [f"orgs/{org}/imagery/{fid}", f"orgs/{org}/zones/{fid}"]
    # JSON references: jobs about this field, report schedules listing it
    sid = str(fid)
    jobs = [j for j in db.scalars(select(Job).where(Job.org_id == org)) if (j.params or {}).get("field_id") == sid]
    for j in jobs:
        db.delete(j)
    for s in db.scalars(select(ReportSchedule).where(ReportSchedule.org_id == org)):
        if sid in (s.field_ids or []):
            s.field_ids = [x for x in s.field_ids if x != sid]
            if not s.field_ids and getattr(s, "kind", "") == "field":
                db.delete(s)
    for t, col, parent_ids in nulls:
        db.execute(update(t).where(t.c[col].in_(parent_ids)).values({col: None}))
    # children first: reverse dependency order of the tables involved
    order = [t for t in reversed(Base.metadata.sorted_tables) if ids.get(t.name)]
    counts = {}
    for t in order:
        rows = ids[t.name]
        db.execute(delete(t).where(t.c.id.in_(rows)))
        counts[t.name] = len(rows)
    db.commit()
    db.expire_all()

    for k in files:
        try:
            storage.delete(k)
        except Exception:  # noqa: BLE001 - a missing file is already gone
            pass
    root = storage._root()
    for f in folders:
        shutil.rmtree(root / f, ignore_errors=True)
    try:
        from app.services import live_tiles

        live_tiles.forget_all()
    except Exception:  # noqa: BLE001
        pass
    log.info("field %s deleted with %s, %d files, %d jobs", fid, counts, len(files), len(jobs))
    return {"rows": counts, "files": len(files), "jobs": len(jobs), "unlinked": {t.name: len(i) for t, _, i in nulls}}


def purge_orphans(db: Session) -> dict:
    """Leftovers of fields deleted before this existed: rows whose field is gone and the fields' storage folders."""
    from app.models import Field

    live = {str(i) for i in db.scalars(select(Field.id))}
    removed: dict[str, int] = {}
    for t, col, parent, mode in _dependents():
        if parent != "fields":
            continue
        q = t.c[col].is_not(None) & ~t.c[col].in_(select(Field.id))
        if mode == "CASCADE":
            n = db.execute(delete(t).where(q)).rowcount or 0
        else:
            n = db.execute(update(t).where(q).values({col: None})).rowcount or 0
        if n:
            removed[t.name] = n
    db.commit()
    folders = 0
    root = storage._root() / "orgs"
    if root.is_dir():
        for org in root.iterdir():
            for kind in ("imagery", "zones"):
                d = org / kind
                if not d.is_dir():
                    continue
                for sub in d.iterdir():
                    if sub.is_dir() and sub.name not in live:
                        shutil.rmtree(sub, ignore_errors=True)
                        folders += 1
    if removed or folders:
        log.info("orphans removed: %s rows, %d folders", removed, folders)
    return {"rows": removed, "folders": folders}
