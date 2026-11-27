"""Exact duplicate operations: the same job on the same field and dates, with the same products, notes, cost and
person, entered more than once (a double click, a repeated import, tests run against a demo farm). One of each is
kept: the one machines or John Deere point to, else the oldest. Nothing that differs in any of those details is
touched, so real repeated work (four cuts, irrigation rounds on different days) stays."""

from __future__ import annotations

import json
import uuid
from collections import defaultdict

from sqlalchemy import select

from app.models import Field, Operation


def _linked_ids(db) -> set[uuid.UUID]:
    """Operations a machine session or a John Deere record points to: never removed."""
    from sqlalchemy import Table

    from app.db.base import Base

    ids: set[uuid.UUID] = set()
    for t in Base.metadata.tables.values():
        if not isinstance(t, Table) or "operation_id" not in t.c:
            continue
        ids |= {r for (r,) in db.execute(select(t.c.operation_id).where(t.c.operation_id.is_not(None))) if r}
    return ids


def _key(o: Operation) -> str:
    return json.dumps([str(o.org_id), str(o.field_id), str(o.season_id), o.kind, o.status, str(o.planned_date), str(o.completed_date),
                       o.area_ha, o.inputs or [], o.cost, o.currency, str(o.assignee_id), (o.notes or "").strip(), str(o.prescription_id)],
                      sort_keys=True, default=str)


def dedupe_operations(db, org_id: str | None = None, apply: bool = False) -> dict:
    q = select(Operation).order_by(Operation.created_at, Operation.id)
    if org_id:
        q = q.where(Operation.org_id == uuid.UUID(str(org_id)))
    ops = list(db.scalars(q))
    groups: dict[str, list[Operation]] = defaultdict(list)
    for o in ops:
        groups[_key(o)].append(o)
    linked = _linked_ids(db)
    names = {f.id: f.name for f in db.scalars(select(Field))}
    removed, report, n_groups = 0, [], 0
    for same in groups.values():
        if len(same) < 2:
            continue
        keep = next((o for o in same if o.id in linked), same[0])
        drop = [o for o in same if o is not keep and o.id not in linked]
        if not drop:
            continue
        n_groups += 1
        removed += len(drop)
        o = same[0]
        report.append(f"{names.get(o.field_id, o.field_id)} · {o.kind} · {o.status} · {o.planned_date or o.completed_date}: {len(same)} → {len(same) - len(drop)}")
        if apply:
            for d in drop:
                db.delete(d)
    if apply:
        db.flush()
    return {"checked": len(ops), "removed": removed, "groups": n_groups, "report": report}
