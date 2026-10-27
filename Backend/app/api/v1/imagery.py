import uuid
from datetime import date, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import Response
from sqlalchemy import select

from app.api.deps import OrgContext, get_org_context, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, IndexObservation, Job
from app.schemas.common import AnalysisIn, JobOut, TimeseriesIn
from app.services import billing, credits, geo, indices, jobs, sentinel, storage

router = APIRouter(tags=["remote sensing"])


def obs_out(o: IndexObservation) -> dict:
    return {"id": str(o.id), "scene_id": o.scene_id, "date": o.acquired_on.isoformat(), "index": o.index, "mean": o.mean,
            "median": o.median, "std": o.std, "p10": o.p10, "p90": o.p90, "min": o.min, "max": o.max,
            "valid_fraction": o.valid_fraction, "cloud_cover": o.scene_cloud_cover, "corners": o.corners,
            "image_url": f"/api/v1/observations/{o.id}/image.png" if o.image_key else None}


@router.get("/fields/{field_id}/scenes")
def scenes(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)),
           start: date | None = None, end: date | None = None, max_cloud: float = Query(default=40, ge=0, le=100)):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    end = end or date.today()
    start = start or end - timedelta(days=90)
    if start > end or (end - start).days > 800:
        raise BadRequest("Invalid date range (max 800 days)")
    found = sentinel.search_scenes(geo.from_db(f.geom), start, end, max_cloud=max_cloud, limit=100)
    return [{k: s[k] for k in ("id", "date", "datetime", "cloud_cover", "mgrs_tile", "thumbnail")} for s in found]


@router.post("/fields/{field_id}/analysis")
def analyze(field_id: uuid.UUID, body: AnalysisIn, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(body.index), user=ctx.user)
    cached = ctx.db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.scene_id == body.scene_id,
                                                           IndexObservation.index == body.index)).first()
    if cached and cached.image_key and body.stretch == "absolute":
        rng = indices.ABS_RANGE.get(body.index)
        return {**obs_out(cached), "range": list(rng) if rng else None, "cached": True}
    scene = sentinel.get_scene(body.scene_id)
    with credits.metered(ctx.db, ctx.org.id, "index_analysis", user_id=ctx.user.id, reference=f"field:{f.id}:{body.scene_id}:{body.index}", platform=ctx.platform):
        result = indices.analyze(scene, geo.from_db(f.geom), body.index, body.stretch)
        obs = jobs.save_observation(ctx.db, ctx.org.id, f.id, scene, body.index, result)
        ctx.db.commit()
    return {**obs_out(obs), "range": result["range"], "cached": False}


@router.get("/fields/{field_id}/observations")
def observations(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), index: str = "ndvi",
                 start: date | None = None, end: date | None = None):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    stmt = select(IndexObservation).where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id == field_id,
                                          IndexObservation.index == index).order_by(IndexObservation.acquired_on)
    if start:
        stmt = stmt.where(IndexObservation.acquired_on >= start)
    if end:
        stmt = stmt.where(IndexObservation.acquired_on <= end)
    return [obs_out(o) for o in ctx.db.scalars(stmt)]


@router.get("/observations/{obs_id}/image.png")
def observation_image(obs_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    o = get_owned(ctx.db, IndexObservation, obs_id, ctx.org.id, "Observation")
    if not o.image_key:
        raise BadRequest("No image for this observation")
    return Response(storage.get(o.image_key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.post("/fields/{field_id}/timeseries", response_model=JobOut, status_code=202)
def timeseries(field_id: uuid.UUID, body: TimeseriesIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "timeseries", user=ctx.user)
    for ix in body.indices:
        if ix not in indices.INDEX_BANDS:
            raise BadRequest(f"Unknown index '{ix}' (colour composites have no time series)")
        billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(ix), user=ctx.user)
    if body.start >= body.end or (body.end - body.start).days > 800:
        raise BadRequest("Invalid date range (max 800 days)")
    txn = credits.charge(ctx.db, ctx.org.id, "timeseries", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform)
    job = Job(org_id=ctx.org.id, kind="timeseries", created_by=ctx.user.id, credit_txn_id=txn.id if txn else None,
              params={**body.model_dump(mode="json"), "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return job


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    return get_owned(ctx.db, Job, job_id, ctx.org.id, "Job")


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(ctx: OrgContext = Depends(get_org_context), limit: int = Query(default=20, le=100)):
    return ctx.db.scalars(select(Job).where(Job.org_id == ctx.org.id).order_by(Job.created_at.desc()).limit(limit)).all()
