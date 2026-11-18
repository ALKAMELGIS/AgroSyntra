"""Crop rotation: fields × seasons table, crops per season (double cropping), fields left out of a season,
rotation warnings and automatic crop allocation."""

import csv
import io
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, FieldSeason, Season
from app.services import rotation as R
from app.services.audit import audit

router = APIRouter(tags=["rotation"])


class CropEntry(BaseModel):
    crop: str = PField(min_length=1, max_length=80)
    variety: str = PField(default="", max_length=120)
    sowing_date: date | None = None
    harvest_date: date | None = None
    expected_yield_t_ha: float | None = PField(default=None, ge=0, le=500)
    actual_yield_t_ha: float | None = PField(default=None, ge=0, le=500)


class CellIn(BaseModel):
    crops: list[CropEntry] = PField(default_factory=list, max_length=4)


class IncludeIn(BaseModel):
    included: bool


class Target(BaseModel):
    crop: str = PField(min_length=1, max_length=80)
    area_ha: float = PField(gt=0, le=1_000_000)


class AllocateIn(BaseModel):
    season_id: uuid.UUID
    targets: list[Target] = PField(min_length=1, max_length=30)
    field_ids: list[uuid.UUID] | None = None  # limit to these fields (e.g. one farm); default all in the season
    overwrite: bool = False  # replace crops already planned in this season
    previous: dict[str, str] = PField(default_factory=dict)  # field_id → crop of the previous season, when not recorded yet
    apply: bool = False


def _entries(fs: FieldSeason) -> list[dict]:
    first = {
        "crop": fs.crop,
        "variety": fs.variety,
        "sowing_date": fs.sowing_date and fs.sowing_date.isoformat(),
        "harvest_date": fs.harvest_date and fs.harvest_date.isoformat(),
        "expected_yield_t_ha": fs.expected_yield_t_ha,
        "actual_yield_t_ha": fs.actual_yield_t_ha,
    }
    return [first, *(fs.extra or [])]


def _load(ctx: OrgContext):
    seasons = ctx.db.scalars(select(Season).where(Season.org_id == ctx.org.id).order_by(Season.start_date)).all()
    fields = ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id, Field.status != "archived").order_by(Field.name)).all()
    rows = ctx.db.scalars(select(FieldSeason).where(FieldSeason.org_id == ctx.org.id)).all()
    cells = {(str(r.field_id), str(r.season_id)): r for r in rows}
    return seasons, fields, cells


def _plantings(field_id: str, seasons: list[Season], cells: dict, before: date | None = None) -> list[R.Planting]:
    out: list[R.Planting] = []
    for s in seasons:
        if before and s.start_date >= before:
            continue
        fs = cells.get((field_id, str(s.id)))
        if not fs:
            continue
        for i, e in enumerate(_entries(fs)):
            start = date.fromisoformat(e["sowing_date"]) if e.get("sowing_date") else s.start_date + timedelta(days=i)
            out.append(R.Planting(str(s.id), start, e["crop"]))
    return out


@router.get("/rotation")
def rotation_table(ctx: OrgContext = Depends(require(Perm.fields_read))):
    seasons, fields, cells = _load(ctx)
    area = {str(f.id): f.area_ha for f in fields}
    notes = {}
    for f in fields:
        n = R.field_notes(_plantings(str(f.id), seasons, cells))
        if n:
            notes[str(f.id)] = n
    summary = {}
    for s in seasons:
        out = set(s.excluded_fields or [])
        inside = [fid for fid in area if fid not in out]
        by_crop: dict[str, float] = {}
        planted = 0.0
        for fid in inside:
            fs = cells.get((fid, str(s.id)))
            if not fs:
                continue
            planted += area[fid]
            for e in _entries(fs):
                by_crop[e["crop"]] = by_crop.get(e["crop"], 0.0) + area[fid]
        summary[str(s.id)] = {
            "total_ha": round(sum(area[f] for f in inside), 2),
            "planted_ha": round(planted, 2),
            "crops": [{"crop": c, "area_ha": round(a, 2)} for c, a in sorted(by_crop.items(), key=lambda x: -x[1])],
        }
    return {
        "seasons": [{"id": str(s.id), "name": s.name, "start_date": s.start_date, "end_date": s.end_date, "excluded_fields": list(s.excluded_fields or [])} for s in seasons],
        "cells": [{"field_id": fid, "season_id": sid, "crops": _entries(fs)} for (fid, sid), fs in cells.items() if fid in area],
        "notes": notes,
        "summary": summary,
    }


def _save_cell(ctx: OrgContext, f: Field, s: Season, crops: list[CropEntry]) -> None:
    fs = ctx.db.scalars(select(FieldSeason).where(FieldSeason.field_id == f.id, FieldSeason.season_id == s.id)).first()
    if not crops:
        if fs:
            ctx.db.delete(fs)
        return
    if fs is None:
        fs = FieldSeason(org_id=ctx.org.id, field_id=f.id, season_id=s.id, crop=crops[0].crop)
        ctx.db.add(fs)
    first = crops[0]
    fs.crop, fs.variety, fs.sowing_date, fs.harvest_date = first.crop.strip(), first.variety.strip(), first.sowing_date, first.harvest_date
    fs.expected_yield_t_ha, fs.actual_yield_t_ha = first.expected_yield_t_ha, first.actual_yield_t_ha
    fs.extra = [c.model_dump(mode="json") | {"crop": c.crop.strip(), "variety": c.variety.strip()} for c in crops[1:]]
    if str(f.id) in (s.excluded_fields or []):
        s.excluded_fields = [x for x in s.excluded_fields if x != str(f.id)]


@router.put("/rotation/cells/{field_id}/{season_id}")
def set_cell(field_id: uuid.UUID, season_id: uuid.UUID, body: CellIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    s = get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    for c in body.crops:
        if c.sowing_date and c.harvest_date and c.harvest_date < c.sowing_date:
            raise BadRequest(f"{c.crop}: harvest date is before the planting date")
    _save_cell(ctx, f, s, body.crops)
    ctx.db.commit()
    return {"ok": True}


@router.put("/rotation/seasons/{season_id}/fields/{field_id}")
def set_included(season_id: uuid.UUID, field_id: uuid.UUID, body: IncludeIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Take a field out of a season (its crops there are removed) or put it back."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    s = get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    cur = [x for x in (s.excluded_fields or []) if x != str(f.id)]
    if not body.included:
        cur.append(str(f.id))
        _save_cell(ctx, f, s, [])
    s.excluded_fields = cur
    ctx.db.commit()
    return {"ok": True}


class CheckIn(BaseModel):
    field_id: uuid.UUID
    seasons: dict[str, list[str]] = PField(default_factory=dict)  # season_id → crop names being edited (replace what is saved)


@router.post("/rotation/check")
def check(body: CheckIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Rotation notes for one field while its seasons are being edited (nothing is saved)."""
    f = get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    seasons, _, cells = _load(ctx)
    fid = str(f.id)
    plantings: list[R.Planting] = []
    for s in seasons:
        sid = str(s.id)
        if sid in body.seasons:
            names = [c.strip() for c in body.seasons[sid] if c and c.strip()][:4]
            plantings += [R.Planting(sid, s.start_date + timedelta(days=i), c) for i, c in enumerate(names)]
        else:
            plantings += [p for p in _plantings(fid, [s], cells)]
    return {"notes": R.field_notes(plantings)}


@router.post("/rotation/allocate")
def allocate(body: AllocateIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    if body.apply:
        ctx.require(Perm.fields_write)
    season = get_owned(ctx.db, Season, body.season_id, ctx.org.id, "Season")
    seasons, fields, cells = _load(ctx)
    prev_season = next((s for s in reversed(seasons) if s.start_date < season.start_date), None)
    wanted = {str(x) for x in body.field_ids} if body.field_ids is not None else None
    out = set(season.excluded_fields or [])
    pool = [f for f in fields if str(f.id) not in out and (wanted is None or str(f.id) in wanted)]
    if not pool:
        raise BadRequest("No fields in this season to allocate crops to")
    targets: dict[str, float] = {}
    for t in body.targets:
        targets[t.crop.strip()] = targets.get(t.crop.strip(), 0.0) + t.area_ha
    inputs: list[R.FieldIn] = []
    for f in pool:
        fid = str(f.id)
        hist = _plantings(fid, seasons, cells, before=season.start_date)
        given = (body.previous.get(fid) or "").strip()
        if given and not (prev_season and (fid, str(prev_season.id)) in cells):
            hist.append(R.Planting(str(prev_season.id) if prev_season else "previous", prev_season.start_date if prev_season else season.start_date - timedelta(days=365), given))
            hist.sort(key=lambda p: p.start)
        fixed = None
        cur = cells.get((fid, str(season.id)))
        if cur and not body.overwrite:
            fixed = cur.crop
        inputs.append(R.FieldIn(fid, f.area_ha, hist, fixed))
    plan = R.allocate(inputs, targets, season.start_date, str(season.id))
    area = {f.id: f.area for f in inputs}
    achieved = {c: 0.0 for c in targets}
    for fid, c in plan.items():
        if c in achieved:
            achieved[c] += area[fid]
    result = []
    for fi in inputs:
        c = plan.get(fi.id)
        notes = R.check([*fi.history, R.Planting(str(season.id), season.start_date, c)], len(fi.history)) if c else []
        result.append({"field_id": fi.id, "crop": c, "kept": fi.fixed is not None, "notes": [n.as_dict() for n in notes]})
    if body.apply:
        byid = {str(f.id): f for f in pool}
        for r in result:
            if r["kept"]:
                continue
            fs = cells.get((r["field_id"], str(season.id)))
            if r["crop"] is None:
                if fs and body.overwrite:
                    ctx.db.delete(fs)
                continue
            if fs and fs.crop == r["crop"]:
                continue
            _save_cell(ctx, byid[r["field_id"]], season, [CropEntry(crop=r["crop"])])
        if prev_season:  # the previous crops typed into the dialog become the record of the previous season
            for fid, crop in body.previous.items():
                if crop.strip() and fid in byid and (fid, str(prev_season.id)) not in cells and fid not in (prev_season.excluded_fields or []):
                    _save_cell(ctx, byid[fid], prev_season, [CropEntry(crop=crop.strip())])
        audit(ctx.db, "rotation.allocated", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="season", target_id=season.id, data={"targets": targets, "fields": len(result)})
        ctx.db.commit()
    return {
        "season_id": str(season.id),
        "assignments": result,
        "achieved": [{"crop": c, "target_ha": round(targets[c], 2), "area_ha": round(a, 2)} for c, a in achieved.items()],
        "available_ha": round(sum(area.values()), 2),
    }


@router.get("/rotation/insights")
def insights(crop: str | None = None, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Yield through the rotation: a crop's average yield season by season and per field, how it yields after each
    previous crop, and with vs without rotation warnings. Only recorded (actual) yields count; averages are area-weighted."""
    seasons, fields, cells = _load(ctx)
    recs: list[dict] = []  # one per planting with a recorded yield
    for f in fields:
        fid = str(f.id)
        hist: list[tuple[R.Planting, dict]] = []
        for s in seasons:
            fs = cells.get((fid, str(s.id)))
            if not fs:
                continue
            for i, e in enumerate(_entries(fs)):
                start = date.fromisoformat(e["sowing_date"]) if e.get("sowing_date") else s.start_date + timedelta(days=i)
                hist.append((R.Planting(str(s.id), start, e["crop"]), e))
        hist.sort(key=lambda x: x[0].start)
        plist = [h[0] for h in hist]
        for i, (p, e) in enumerate(hist):
            y = e.get("actual_yield_t_ha")
            if y is None:
                continue
            notes = R.check(plist, i)
            recs.append(
                {
                    "field_id": fid,
                    "field": f.name,
                    "area": f.area_ha,
                    "season_id": p.season_id,
                    "crop": p.crop,
                    "t_ha": float(y),
                    "prev": plist[i - 1].crop if i else None,
                    "risk": any(n.level in ("risk", "caution") for n in notes),
                }
            )
    counts: dict[str, int] = {}
    for r in recs:
        counts[r["crop"]] = counts.get(r["crop"], 0) + 1
    crops = [{"crop": c, "records": n} for c, n in sorted(counts.items(), key=lambda x: (-x[1], x[0]))]
    pick = crop if crop in counts else (crops[0]["crop"] if crops else None)
    mine = [r for r in recs if r["crop"] == pick]

    def avg(rs: list[dict]) -> float | None:
        a = sum(r["area"] for r in rs)
        return round(sum(r["t_ha"] * r["area"] for r in rs) / a, 2) if a else None

    by_season = []
    for s in seasons:
        rs = [r for r in mine if r["season_id"] == str(s.id)]
        if rs:
            by_season.append(
                {
                    "season_id": str(s.id),
                    "season": s.name,
                    "start_date": s.start_date,
                    "t_ha": avg(rs),
                    "area_ha": round(sum(r["area"] for r in rs), 2),
                    "fields": [{"field_id": r["field_id"], "field": r["field"], "t_ha": r["t_ha"]} for r in sorted(rs, key=lambda r: -r["t_ha"])],
                }
            )
    groups: dict[str, list[dict]] = {}
    for r in mine:
        groups.setdefault(r["prev"] or "(no record)", []).append(r)
    prev = sorted(({"crop": k, "t_ha": avg(v), "n": len(v)} for k, v in groups.items()), key=lambda x: -(x["t_ha"] or 0))
    risky, clean = [r for r in mine if r["risk"]], [r for r in mine if not r["risk"]]
    return {
        "crops": crops,
        "crop": pick,
        "overall_t_ha": avg(mine),
        "records": len(mine),
        "seasons": by_season,
        "predecessors": prev,
        "warnings": {"with": {"t_ha": avg(risky), "n": len(risky)}, "without": {"t_ha": avg(clean), "n": len(clean)}},
    }


@router.get("/rotation/export.csv")
def export_csv(ctx: OrgContext = Depends(require(Perm.fields_read))):
    seasons, fields, cells = _load(ctx)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Field", "Area (ha)", "Season", "Season start", "Season end", "Crop", "Variety", "Planting date", "Harvest date", "Expected yield (t/ha)", "Actual yield (t/ha)", "Rotation notes"])
    for f in fields:
        notes = R.field_notes(_plantings(str(f.id), seasons, cells))
        for s in seasons:
            if str(f.id) in (s.excluded_fields or []):
                w.writerow([f.name, round(f.area_ha, 2), s.name, s.start_date, s.end_date, "(not in this season)", "", "", "", "", "", ""])
                continue
            fs = cells.get((str(f.id), str(s.id)))
            msg = " | ".join(n["message"] for n in notes.get(str(s.id), []) if n["level"] != "good")
            for e in _entries(fs) if fs else [{}]:
                w.writerow(
                    [
                        f.name,
                        round(f.area_ha, 2),
                        s.name,
                        s.start_date,
                        s.end_date,
                        e.get("crop", ""),
                        e.get("variety", ""),
                        e.get("sowing_date") or "",
                        e.get("harvest_date") or "",
                        e.get("expected_yield_t_ha") or "",
                        e.get("actual_yield_t_ha") or "",
                        msg,
                    ]
                )
    return Response("﻿" + buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="crop-rotation.csv"'})
