"""Spectral lab: any band, composites, custom formulas and date-to-date change for one field."""
import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Response
from pydantic import BaseModel
from pydantic import Field as PField

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, Job
from app.schemas.common import JobOut
from app.services import billing, credits, geo, jobs, sentinel, spectral

router = APIRouter(tags=["spectral lab"])


class SpectralIn(BaseModel):
    scene_id: str = PField(min_length=4, max_length=200)
    mode: Literal["composite", "index", "compare"]
    bands: list[str] | None = PField(default=None, max_length=3)  # composite: [R, G, B] band codes
    expression: str | None = PField(default=None, max_length=300)  # index / compare
    preset: str | None = None  # index id from the catalogue (fills expression, range and ramp)
    ramp: str = "ndvi"
    range: list[float] | None = PField(default=None, max_length=2)
    stretch: Literal["auto", "fixed"] = "auto"
    resolution: Literal["10", "native"] = "10"
    mask_clouds: bool = False
    scene_b: str | None = PField(default=None, max_length=200)  # compare: the later date
    threshold: float = PField(default=0.05, ge=0.0, le=1.0)


@router.get("/spectral/catalogue")
def catalogue(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return spectral.catalogue()


@router.post("/fields/{field_id}/spectral")
def run(field_id: uuid.UUID, body: SpectralIn, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    geom = geo.from_db(f.geom)
    expr, ramp, rng = body.expression, body.ramp, body.range
    if body.preset:
        p = spectral.PRESET_BY_ID.get(body.preset)
        if p is None:
            raise BadRequest(f"Unknown index '{body.preset}'")
        expr, ramp = expr or p["expr"], p["ramp"] if body.ramp == "ndvi" else body.ramp
        rng = rng or (p["range"] if body.mode == "index" else None)
    if body.mode == "composite":
        if not body.bands or len(body.bands) != 3:
            raise BadRequest("Pick three bands for red, green and blue")
        feature = "ndvi"
    else:
        if not expr:
            raise BadRequest("Enter a formula or pick an index")
        spectral.parse(expr)  # reject a bad formula before any pixel is read
        feature = billing_feature(body.preset)
    if body.mode == "compare" and not body.scene_b:
        raise BadRequest("Pick a second date to compare with")
    billing.require_feature(ctx.db, ctx.org.id, feature, user=ctx.user)

    key = spectral.cache_key(str(f.id), geom, {**body.model_dump(), "expression": expr, "ramp": ramp, "range": rng})

    def make() -> dict:
        scene = sentinel.get_scene(body.scene_id)
        if body.mode == "composite":
            return spectral.composite(scene, geom, body.bands or [], body.stretch, body.resolution, body.mask_clouds)
        if body.mode == "index":
            return spectral.index(scene, geom, expr or "", ramp, rng, body.resolution)
        return spectral.compare(scene, sentinel.get_scene(body.scene_b or ""), geom, expr or "", body.resolution, body.threshold)

    if spectral.is_cached(key):
        return spectral._cached(key, make)
    # a fresh read is metered like any analysis; looking at it again is free
    with credits.metered(ctx.db, ctx.org.id, "index_analysis", user_id=ctx.user.id,
                         reference=f"field:{f.id}:spectral:{body.mode}:{body.scene_id}", platform=ctx.platform):
        out = spectral._cached(key, make)
        ctx.db.commit()
    return out


def billing_feature(preset: str | None) -> str:
    return {"ndvi": "ndvi", "ndmi": "ndmi", "ndwi": "ndwi"}.get(preset or "", "advanced_indices")


def _formula(preset: str | None, expression: str | None) -> str:
    if preset:
        p = spectral.PRESET_BY_ID.get(preset)
        if p is None:
            raise BadRequest(f"Unknown index '{preset}'")
        return expression or p["expr"]
    if not expression:
        raise BadRequest("Enter a formula or pick an index")
    spectral.parse(expression)
    return expression


class SeriesIn(BaseModel):
    expression: str | None = PField(default=None, max_length=300)
    preset: str | None = None
    start: date
    end: date
    max_cloud: float = PField(default=40, ge=0, le=100)
    max_scenes: int = PField(default=36, ge=2, le=80)
    min_clear: float = PField(default=0.3, ge=0.05, le=1.0)
    resolution: Literal["10", "native"] = "10"


@router.post("/fields/{field_id}/spectral/series", response_model=JobOut, status_code=202)
def series(field_id: uuid.UUID, body: SeriesIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Time series of any index or formula over the field: one background job, with progress and cancellation."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    expr = _formula(body.preset, body.expression)
    if body.start >= body.end or (body.end - body.start).days > 1100:
        raise BadRequest("Invalid date range (max 3 years)")
    billing.require_feature(ctx.db, ctx.org.id, "timeseries", user=ctx.user)
    billing.require_feature(ctx.db, ctx.org.id, billing_feature(body.preset), user=ctx.user)
    txn = credits.charge(ctx.db, ctx.org.id, "timeseries", user_id=ctx.user.id, reference=f"field:{f.id}:spectral-series", platform=ctx.platform)
    job = Job(org_id=ctx.org.id, kind="spectral_series", created_by=ctx.user.id, credit_txn_id=txn.id if txn else None,
              params={**body.model_dump(mode="json"), "expression": expr, "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return job


class GeoTiffIn(BaseModel):
    scene_id: str = PField(min_length=4, max_length=200)
    bands: list[str] | None = PField(default=None, max_length=12)
    expression: str | None = PField(default=None, max_length=300)
    preset: str | None = None
    resolution: Literal["10", "native"] = "native"


@router.post("/fields/{field_id}/spectral/geotiff")
def geotiff(field_id: uuid.UUID, body: GeoTiffIn, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Download the field window as a float32 GeoTIFF in the scene's own CRS and grid: chosen bands as surface
    reflectance, or an index's values (NaN outside the field and under clouds)."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    geom = geo.from_db(f.geom)
    expr = _formula(body.preset, body.expression) if (body.preset or body.expression) else None
    if not expr and not body.bands:
        raise BadRequest("Pick bands or an index to export")
    billing.require_feature(ctx.db, ctx.org.id, billing_feature(body.preset) if expr else "advanced_indices", user=ctx.user)
    with credits.metered(ctx.db, ctx.org.id, "index_analysis", user_id=ctx.user.id,
                         reference=f"field:{f.id}:geotiff:{body.scene_id}", platform=ctx.platform):
        data, name = spectral.geotiff(sentinel.get_scene(body.scene_id), geom, bands=body.bands, expr=expr, resolution=body.resolution)
        ctx.db.commit()
    return Response(data, media_type="image/tiff", headers={"Content-Disposition": f'attachment; filename="{name}"'})
