import asyncio
import contextlib
import logging
import threading
import time
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import date, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_org_context, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, GisLayer, IndexObservation, Job
from app.schemas.common import AnalysisIn, JobOut, TimeseriesIn
from app.services import billing, credits, geo, indices, jobs, live_tiles, sentinel, settings_store, storage, superres

log = logging.getLogger("agrosyntra.imagery")
router = APIRouter(tags=["remote sensing"])


def _image_current(o: IndexObservation) -> bool:
    """A stored index image of a partly cloudy date made before clouds were drawn as clouds is re-rendered: the page
    treats it as not drawn yet (shows it live and analyses it again in the background)."""
    if not o.image_key:
        return False
    if o.index not in indices.INDEX_DEFS:
        return True
    return storage.png_tag(o.image_key, "ags-render") == indices.RENDER_VERSION


def _contrast_ok(o: IndexObservation) -> bool:
    """The stored contrast image exists and was not stretched over noise (only narrow fields need the tag check)."""
    if not o.image_key or not storage.exists(storage.sibling(o.image_key, "c")):
        return False
    return storage.png_tag(storage.sibling(o.image_key, "c"), "ags-contrast") == indices.CONTRAST_VERSION


def obs_out(o: IndexObservation) -> dict:
    if not _image_current(o):
        return {**_obs_out(o), "image_url": None, "contrast_url": None}
    return _obs_out(o)


def _obs_out(o: IndexObservation) -> dict:
    return {
        "id": str(o.id),
        "scene_id": o.scene_id,
        "date": o.acquired_on.isoformat(),
        "index": o.index,
        "mean": o.mean,
        "median": o.median,
        "std": o.std,
        "p10": o.p10,
        "p90": o.p90,
        "class_shares": o.class_shares,
        "min": o.min,
        "max": o.max,
        "valid_fraction": o.valid_fraction,
        "cloud_cover": o.scene_cloud_cover,
        "corners": o.corners,
        "image_url": f"/api/v1/observations/{o.id}/image.png" if o.image_key else None,
        "contrast_url": f"/api/v1/observations/{o.id}/image.png?stretch=contrast" if _contrast_ok(o) else None,
    }


@router.get("/indices")
def index_catalog():
    """Layer catalogue: every index the platform computes, its bands, display range and the plan feature it needs."""
    return [{"id": k, "bands": list(v["bands"]), "range": list(v["range"]), "ramp": indices.RAMPS[v["ramp"]], "feature": v["feature"]} for k, v in indices.INDEX_DEFS.items()]


@router.get("/fields/{field_id}/scenes")
def scenes(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), start: date | None = None, end: date | None = None, max_cloud: float = Query(default=40, ge=0, le=100)):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    end = end or date.today()
    start = start or end - timedelta(days=90)
    if start > end or (end - start).days > 800:
        raise BadRequest("Invalid date range (max 800 days)")
    found = sentinel.search_scenes(geo.from_db(f.geom), start, end, max_cloud=max_cloud, limit=100)
    return [{k: s[k] for k in ("id", "date", "datetime", "cloud_cover", "mgrs_tile", "thumbnail")} for s in found]


# field id → monotonic time of its last on-open check (one catalogue search per field per hour, whoever opens it)
_NEW_IMAGE_CHECKS: OrderedDict[str, float] = OrderedDict()
NEW_IMAGE_CHECK_SECONDS = 3600


@router.post("/fields/{field_id}/check-new-images")
def check_new_images(field_id: uuid.UUID, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Opening a field asks for its newest Sentinel-2 images now instead of waiting for the scheduled run: the same scan
    (no credits), in the background, at most once an hour per field. The page then sees the new date in its observations."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    key, now = str(f.id), time.monotonic()
    last = _NEW_IMAGE_CHECKS.get(key)
    if last is not None and now - last < NEW_IMAGE_CHECK_SECONDS:
        return {"started": False, "next_in_s": int(NEW_IMAGE_CHECK_SECONDS - (now - last))}
    _NEW_IMAGE_CHECKS[key] = now
    _NEW_IMAGE_CHECKS.move_to_end(key)
    while len(_NEW_IMAGE_CHECKS) > 5000:
        _NEW_IMAGE_CHECKS.popitem(last=False)
    from app.services import monitoring

    bg.add_task(monitoring.first_scan, f.id)
    return {"started": True, "next_in_s": NEW_IMAGE_CHECK_SECONDS}


@router.post("/fields/{field_id}/analysis")
def analyze(field_id: uuid.UUID, body: AnalysisIn, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(body.index), user=ctx.user)
    # one computation per field · date · index: a second identical request (map + timeline asking at once, a
    # double click) waits for the first and gets its stored result instead of computing (and charging) again
    with _analysis_lock(f"{f.id}:{body.scene_id}:{body.index}"):
        return _analyze(f, body, ctx)


_analysis_locks: dict[str, list] = {}
_analysis_guard = threading.Lock()


@contextmanager
def _analysis_lock(key: str):
    with _analysis_guard:
        ent = _analysis_locks.setdefault(key, [threading.Lock(), 0])
        ent[1] += 1
    try:
        with ent[0]:
            yield
    finally:
        with _analysis_guard:
            ent[1] -= 1
            if ent[1] <= 0:
                _analysis_locks.pop(key, None)


def _analyze(f, body: AnalysisIn, ctx: OrgContext):
    ctx.db.expire_all()
    cached = ctx.db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.scene_id == body.scene_id, IndexObservation.index == body.index)).first()
    if cached and cached.image_key and storage.complete_png(cached.image_key) and _image_current(cached) and (body.stretch == "absolute" or _contrast_ok(cached)):
        rng = indices.ABS_RANGE.get(body.index)
        return {**obs_out(cached), "range": list(rng) if rng else None, "cached": True}
    scene = sentinel.get_scene(body.scene_id)
    # an image already paid for and only drawn again (a new colour standard, clouds drawn as clouds) costs nothing
    redraw = cached is not None and cached.image_key is not None and cached.mean is not None
    meter = contextlib.nullcontext() if redraw else credits.metered(ctx.db, ctx.org.id, "index_analysis", user_id=ctx.user.id, reference=f"field:{f.id}:{body.scene_id}:{body.index}", platform=ctx.platform)
    with meter:
        result = indices.analyze(scene, geo.from_db(f.geom), body.index, body.stretch)
        obs = jobs.save_observation(ctx.db, ctx.org.id, f.id, scene, body.index, result)
        ctx.db.commit()
    return {**obs_out(obs), "range": result["range"], "range_contrast": result.get("range_contrast"), "cached": False}


# ------------------------------------------------------------------ 5 m super-resolution
class SuperResIn(AnalysisIn):
    resolution: float = PField(default=2.5, description="2.5 (blue/green/red/NIR layers) or 5 m (all bands)")


def _sr_key(org_id, field_id, scene_id: str, index: str, res: float = 5.0, gv: str = "") -> str:
    """`gv`: the boundary version — a picture made for an older boundary is never served for the new one."""
    safe = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in f"{scene_id}-{index}-{res:g}m{('-g' + gv) if gv else ''}")
    return f"orgs/{org_id}/superres/{field_id}/{safe}"


def _gv(f: Field) -> str:
    return f.geom_updated_at.strftime("%Y%m%d%H%M%S") if f.geom_updated_at else ""


@router.get("/superres/info")
def superres_info(ctx: OrgContext = Depends(get_org_context)):
    """Whether this server can make 5 m images, the model behind them and what one costs."""
    return {"available": superres.available(), "model": superres.MODEL, "credits": settings_store.credit_cost(ctx.db, "superres"),
            "models": {f"{r:g}": {"name": m["name"], "bands": m["bands"]} for r, m in superres.MODELS.items()}}


@router.post("/fields/{field_id}/superres")
def superres_analysis(field_id: uuid.UUID, body: SuperResIn, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """One date and index of a field at 2.5 m (blue / green / red / NIR layers) or 5 m (the others), AI-enhanced by
    the CESBIO models. Stored per field · date · index · resolution, so opening it again is free."""
    import json

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(body.index), user=ctx.user)
    need = list(indices.COMPOSITES[body.index]) if body.index in indices.COMPOSITES else list(indices.INDEX_BANDS[body.index])
    res = superres.model_for(need, body.resolution)
    key = _sr_key(ctx.org.id, f.id, body.scene_id, body.index, res, _gv(f))
    base = f"/api/v1/fields/{f.id}/superres/image?scene_id={body.scene_id}&index={body.index}&resolution={res:g}&g={_gv(f)}"
    with _analysis_lock(f"sr:{f.id}:{body.scene_id}:{body.index}"):
        if storage.exists(f"{key}.json") and storage.exists(f"{key}.png"):
            urls = {"image_url": base, "contrast_url": f"{base}&stretch=contrast" if storage.exists(f"{key}-c.png") else None}
            return {**json.loads(storage.get(f"{key}.json")), **urls, "cached": True}
        scene = sentinel.get_scene(body.scene_id)
        with credits.metered(ctx.db, ctx.org.id, "superres", user_id=ctx.user.id, reference=f"field:{f.id}:{body.scene_id}:{body.index}:5m", platform=ctx.platform):
            r = superres.analyze(scene, geo.from_db(f.geom), body.index, res)
        storage.put_at(f"{key}.png", r["png"])
        if r.get("png_contrast"):
            storage.put_at(f"{key}-c.png", r["png_contrast"])
        meta = {k: r.get(k) for k in ("stats", "corners", "range", "range_contrast", "resolution_m", "enhanced", "model", "licence")}
        meta |= {"scene_id": body.scene_id, "index": body.index, "date": scene.get("date")}
        storage.put_at(f"{key}.json", json.dumps(meta).encode())
    return {**meta, "image_url": base, "contrast_url": f"{base}&stretch=contrast" if r.get("png_contrast") else None, "cached": False}


@router.get("/fields/{field_id}/superres/image")
def superres_image(field_id: uuid.UUID, scene_id: str, index: str, ctx: OrgContext = Depends(require(Perm.fields_read)),
                   stretch: str = Query(default="absolute", pattern="^(absolute|contrast)$"), resolution: float = 5.0, g: str | None = None):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    key = _sr_key(ctx.org.id, field_id, scene_id, index, resolution, _gv(f))
    path = f"{key}-c.png" if stretch == "contrast" and storage.exists(f"{key}-c.png") else f"{key}.png"
    if not storage.exists(path):
        raise BadRequest("No 5 m image yet for this date")
    return Response(storage.get(path), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/fields/{field_id}/observations")
def observations(
    field_id: uuid.UUID,
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    index: str = "ndvi",
    indices_: str | None = Query(default=None, alias="indices", max_length=300),
    start: date | None = None,
    end: date | None = None,
):
    """One index (`index=ndvi`) or several at once (`indices=ndvi,ndre,bsi` or `indices=all`) — one round trip for the
    whole layer list."""
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    stmt = select(IndexObservation).where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id == field_id).order_by(IndexObservation.acquired_on)
    if indices_ == "all":
        pass
    elif indices_:
        stmt = stmt.where(IndexObservation.index.in_([x.strip() for x in indices_.split(",") if x.strip()]))
    else:
        stmt = stmt.where(IndexObservation.index == index)
    if start:
        stmt = stmt.where(IndexObservation.acquired_on >= start)
    if end:
        stmt = stmt.where(IndexObservation.acquired_on <= end)
    return [obs_out(o) for o in ctx.db.scalars(stmt)]


@router.get("/observations/{obs_id}/image.png")
def observation_image(obs_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), stretch: str = Query(default="absolute", pattern="^(absolute|contrast)$")):
    o = get_owned(ctx.db, IndexObservation, obs_id, ctx.org.id, "Observation")
    if not o.image_key:
        raise BadRequest("No image for this observation")
    key = storage.sibling(o.image_key, "c") if stretch == "contrast" else o.image_key
    if not storage.exists(key):
        key = o.image_key
    return Response(storage.get(key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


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
    job = Job(org_id=ctx.org.id, kind="timeseries", created_by=ctx.user.id, credit_txn_id=txn.id if txn else None, params={**body.model_dump(mode="json"), "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return job


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    job = get_owned(ctx.db, Job, job_id, ctx.org.id, "Job")
    if jobs.is_stale(job):  # its process died: never leave the user polling forever
        jobs._fail(ctx.db, job, "Interrupted by a server restart — please run it again")
    return job


@router.post("/jobs/{job_id}/cancel", response_model=JobOut)
def cancel_job(job_id: uuid.UUID, ctx: OrgContext = Depends(get_org_context)):
    """Cooperative cancellation: the job stops at its next progress checkpoint and its credits are refunded."""
    job = get_owned(ctx.db, Job, job_id, ctx.org.id, "Job")
    if job.status in ("queued", "running"):
        job.cancel_requested = True
        ctx.db.commit()
    return job


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(ctx: OrgContext = Depends(get_org_context), limit: int = Query(default=20, le=100)):
    return ctx.db.scalars(select(Job).where(Job.org_id == ctx.org.id).order_by(Job.created_at.desc()).limit(limit)).all()


# ------------------------------------------------------------------ live tiles (no pre-computed image)
_scene_cache: dict[str, dict] = {}
_scene_lock = threading.Lock()


def _scene(scene_id: str) -> dict:
    with _scene_lock:
        hit = _scene_cache.get(scene_id)
    if hit is None:
        hit = sentinel.get_scene(scene_id)
        with _scene_lock:
            if len(_scene_cache) > 500:
                _scene_cache.clear()
            _scene_cache[scene_id] = hit
    return hit


@router.get("/imagery/live-config")
def live_config(ctx: OrgContext = Depends(get_org_context)):
    """How the map streams Sentinel-2: Sentinel Hub WMS when an Instance ID is configured (rendered by Sentinel Hub
    from the browser), otherwise this API's own XYZ tiles read live from the AWS Cloud-Optimized GeoTIFFs."""
    s = get_settings()
    inst = (s.sentinel_hub_instance_id or "").strip()
    if inst:
        cdse = "dataspace.copernicus.eu" in s.sentinel_hub_base_url
        host, other = ("https://sh.dataspace.copernicus.eu", "https://services.sentinel-hub.com") if cdse else ("https://services.sentinel-hub.com", "https://sh.dataspace.copernicus.eu")
        # the other platform too: an Instance ID created on Copernicus Data Space works only there, and vice versa
        return {"provider": "sentinel-hub-wms", "wms_url": f"{host}/ogc/wms/{inst}", "wms_alt": f"{other}/ogc/wms/{inst}", "fallback": "tiles"}
    return {"provider": "tiles", "wms_url": None, "fallback": None}


# Satellite tiles read remote Cloud-Optimized GeoTIFFs. A map pan asks for dozens at once, and each can wait seconds on
# the network: run on the API's shared workers they starve every other request (the whole app looks frozen). So they get
# their own small lane; when it is too busy or a read is too slow the tile comes back empty and uncached (the map asks
# again on the next pan) while everything else stays responsive.
_TILE_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="tiles")
_TILE_MAX_QUEUED = 30
_tile_queued = 0
_NO_STORE = {"Cache-Control": "no-store"}


async def _tile_lane(fn):
    global _tile_queued
    if _tile_queued >= _TILE_MAX_QUEUED:
        return None
    _tile_queued += 1
    try:
        return await asyncio.wait_for(asyncio.get_running_loop().run_in_executor(_TILE_POOL, fn), timeout=40)
    except TimeoutError:
        return None
    finally:
        _tile_queued -= 1


@router.get("/fields/{field_id}/tiles/{scene_id}/{layer}/{z}/{x}/{y}.png")
async def live_tile(field_id: uuid.UUID, scene_id: str, layer: str, z: int, x: int, y: int, ctx: OrgContext = Depends(require(Perm.fields_read)), vmin: float | None = None, vmax: float | None = None,
                    contrast: bool = False, g: str | None = Query(default=None, max_length=40), n: int | None = Query(default=None, ge=3, le=15)):
    """One 256 px tile of `layer` for `scene_id`, computed live from the COGs and clipped to the field. `contrast`
    stretches it over the field's own spread (p10–p90, padded) exactly as the farm map does; `g` is the boundary
    version, only there so a browser never reuses a tile clipped to an old boundary."""
    if not (0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z):
        raise BadRequest("Invalid tile")
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if layer in indices.INDEX_DEFS:
        billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(layer), user=ctx.user)
    if z < 10:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})
    shape = geo.from_db(f.geom)
    if contrast and vmin is None and layer in indices.INDEX_DEFS:
        rng = await _tile_lane(lambda: _field_stretch(scene_id, shape, layer))
        if rng:
            vmin, vmax = rng
    png = await _tile_lane(lambda: live_tiles.render(_scene(scene_id), shape, layer, z, x, y, vmin, vmax, n))
    if png is None:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers=_NO_STORE)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


_STRETCH: dict[tuple, tuple[float, float] | None] = {}


def _field_stretch(scene_id: str, shape, layer: str) -> tuple[float, float] | None:
    """The contrast range of `layer` over the field on one scene: p10–p90 padded by 20 %, as the farm map's contrast."""
    import hashlib

    import numpy as np

    key = (scene_id, layer, hashlib.sha1(shape.wkb).hexdigest())
    if key in _STRETCH:
        return _STRETCH[key]
    rng = None
    try:
        stack = indices.read_bands_cached(_scene(scene_id), shape, list(indices.INDEX_BANDS[layer]))
        v = indices.compute(layer, stack.bands)[stack.valid]
        v = v[np.isfinite(v)]
        if v.size:
            p10, p90 = float(np.percentile(v, 10)), float(np.percentile(v, 90))
            if p90 > p10:
                pad = (p90 - p10) * 0.2
                rng = indices.widen_range(layer, p10 - pad, p90 + pad)
    except Exception:  # noqa: BLE001 - no stretch: the tile is drawn on the index's fixed range
        rng = None
    if len(_STRETCH) > 500:
        _STRETCH.clear()
    _STRETCH[key] = rng
    return rng


def _scene_thumb_png(scene: dict, geom4326, index: str, absolute: bool = False) -> tuple[bytes, list]:
    """Small picture of `index` over the field on one date, contrast-stretched (2–98 %) like the timeline cards, or on
    the index's fixed classes (`absolute`, the map's Classes view)."""
    stack = indices.read_bands_cached(scene, geom4326, list(indices.INDEX_BANDS[index]))
    values = indices.compute(index, stack.bands)
    lo, hi = indices.render_range(index, values, stack.valid, "relative") if stack.valid.any() and not absolute else indices.ABS_RANGE[index]
    h, w = values.shape
    up = max(1, min(4, THUMB_PX // max(h, w, 1)))
    png = indices.render_smooth(values, stack, indices.RAMPS[indices.INDEX_DEFS[index]["ramp"]], lo, hi, upscale=up, clouds=True)
    return _small(png), indices.corners(stack.transform, values.shape, stack.crs)


THUMB_PX = 192
THUMB_MAX = 320  # a gallery card is ~150 px wide (×2 on sharp screens): larger only costs bytes


def _small(png: bytes, size: int = THUMB_MAX) -> bytes:
    """Shrink a stored map image to thumbnail size (a 2,000 ha field's analysis is ~0.5 MB; its thumbnail ~30 KB)."""
    import io

    from PIL import Image

    im = Image.open(io.BytesIO(png))
    if max(im.size) <= size:
        return png
    im = im.convert("RGBA")
    im.thumbnail((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


@router.get("/fields/{field_id}/scene-thumb/{scene_id}/{index}.png")
async def scene_thumb(field_id: uuid.UUID, scene_id: str, index: str, ctx: OrgContext = Depends(require(Perm.fields_read)),
                      mode: str = Query(default="relative", pattern="^(relative|absolute)$")):
    """The field's `index` on one acquisition as a small image (report galleries: every date shows its own analysis,
    clipped to the field). Uses a stored analysis when there is one; otherwise renders once and keeps it with the
    field's imagery (removed with the field, re-made when the boundary changes). The image's geographic corners come
    in the `X-Corners` header ([[lon, lat] × 4], NW NE SE SW) so the page can lay it over a basemap."""
    import json

    if index not in indices.INDEX_DEFS:
        raise BadRequest("Unknown index")
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(index), user=ctx.user)

    def out(png: bytes, corners) -> Response:
        h = {"Cache-Control": "private, max-age=86400"}
        if corners:
            h["X-Corners"] = json.dumps(corners, separators=(",", ":"))
        return Response(png, media_type="image/png", headers=h)

    o = ctx.db.scalars(select(IndexObservation).where(IndexObservation.field_id == f.id, IndexObservation.scene_id == scene_id, IndexObservation.index == index)).first()
    stamp = int(f.geom_updated_at.timestamp()) if f.geom_updated_at else 0
    safe = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in scene_id)
    # absolute: the colour standard's classes (the map's Classes view); relative: stretched over the field (galleries)
    key = f"orgs/{ctx.org.id}/imagery/{f.id}/thumbs/{safe}_{index}_{stamp}_v{indices.RENDER_VERSION}{'a' if mode == 'absolute' else ''}s.png"
    side = key[:-4] + ".json"
    if storage.complete_png(key) and storage.exists(side):
        try:
            return out(storage.get(key), json.loads(storage.get(side)))
        except ValueError:
            pass
    if o and o.image_key and o.corners and _image_current(o):
        for k in ((o.image_key,) if mode == "absolute" else (storage.sibling(o.image_key, "c"), o.image_key)):
            if storage.complete_png(k):  # a stored analysis: its picture, shrunk once and kept
                png = await asyncio.get_running_loop().run_in_executor(None, _small, storage.get(k))
                try:
                    storage.put_at(key, png)
                    storage.put_at(side, json.dumps(o.corners).encode())
                except OSError:
                    pass
                return out(png, o.corners)
    shape = geo.from_db(f.geom)
    try:
        res = await _tile_lane(lambda: _scene_thumb_png(_scene(scene_id), shape, index, mode == "absolute"))
    except Exception:  # noqa: BLE001 - an unreadable date shows the outline placeholder, never an error
        log.warning("scene thumb %s %s failed", scene_id, index, exc_info=True)
        res = None
    if res is None:  # unreadable / busy: no picture (the page keeps the outline), asked again next time
        return Response(status_code=404, headers=_NO_STORE)
    png, corners = res
    try:
        storage.put_at(key, png)
        storage.put_at(side, json.dumps(corners).encode())
    except OSError:
        pass  # a full disk: still show it
    return out(png, corners)


@router.get("/fields/{field_id}/scene-tiles/{scene_id}/truecolor/{z}/{x}/{y}.png")
async def scene_truecolor_tile(field_id: uuid.UUID, scene_id: str, z: int, x: int, y: int, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Sentinel-2 L2A natural colour (B04 · B03 · B02, 10 m) of one acquisition around a field — not clipped, so the
    field is seen in its surroundings on that date. Clouds and cloud shadows (SCL) are shown light grey."""
    if not (0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z):
        raise BadRequest("Invalid tile")
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if z < 10:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})
    png = await _tile_lane(lambda: live_tiles.render(_scene(scene_id), None, "truecolor", z, x, y))
    if png is None:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers=_NO_STORE)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


# ------------------------------------------------------------------ farm overview (OneSoil "Filling" / "Value")
def _latest_clear(ctx: OrgContext, field_ids: list, index: str) -> dict:
    """Per field: the two latest clear observations of `index` (falls back to NDVI scenes for the map)."""
    out: dict = {}
    if not field_ids:
        return out
    rows = ctx.db.execute(
        select(IndexObservation.field_id, IndexObservation.scene_id, IndexObservation.acquired_on, IndexObservation.index, IndexObservation.mean, IndexObservation.p10, IndexObservation.p90,
               IndexObservation.class_shares)
        .where(
            IndexObservation.org_id == ctx.org.id,
            IndexObservation.field_id.in_(field_ids),
            IndexObservation.index.in_({index, "ndvi"}),
            IndexObservation.valid_fraction >= 0.55,
            IndexObservation.mean.is_not(None),
        )
        .order_by(IndexObservation.acquired_on.desc())
    )
    for fid, sid, d, ix, mean, p10, p90, shares in rows:
        e = out.setdefault(fid, {"own": [], "ndvi": []})
        lst = e["own"] if ix == index else e["ndvi"]
        if len(lst) < 2:
            lst.append({"scene_id": sid, "date": d.isoformat(), "mean": mean, "p10": p10, "p90": p90, "class_shares": shares})
    return out


def _contrast_shares(index: str, sid: str, shape, lo: float, hi: float) -> list[float] | None:
    """Share of the field's clear pixels in each class when the classes are spread over the field's own range (Contrast):
    n equal steps over [lo, hi], low to high — the same classes the map draws."""
    import numpy as np

    from app.services import index_classes

    sc = index_classes.scheme(index)
    if not sc:
        return None
    stack = indices.read_bands_cached(_scene(sid), shape, list(indices.INDEX_BANDS[index]))
    v = indices.compute(index, stack.bands)[stack.valid]
    v = v[np.isfinite(v)]
    if v.size == 0:
        return None
    n = sc["n"]
    edges = np.linspace(lo, hi, n + 1)[1:-1]
    counts = np.bincount(np.digitize(v, edges), minlength=n)
    return [float(c) / v.size for c in counts]


@router.get("/farm-dates")
def farm_dates(ctx: OrgContext = Depends(require(Perm.fields_read)), index: str = "ndvi", farm_id: uuid.UUID | None = None, days: int = Query(default=180, ge=7, le=800),
               ids: str | None = Query(default=None, max_length=4000)):
    """The images the farm map is calculated from: every date with a clear image of `index` on at least one field,
    with the area-weighted mean over the fields clear that day, how many of the farm's fields that is, and the change
    from the date before."""
    if index not in indices.INDEX_DEFS:
        raise BadRequest("Unknown index")
    q = select(Field).where(Field.org_id == ctx.org.id, Field.status != "archived")
    if farm_id:
        q = q.where(Field.farm_id == farm_id)
    only = {x.strip() for x in (ids or "").split(",") if x.strip()}  # the fields ticked in the list
    area = {f.id: f.area_ha or 0 for f in ctx.db.scalars(q) if not only or str(f.id) in only}
    if not area:
        return {"index": index, "fields": 0, "dates": []}
    since = date.today() - timedelta(days=days)
    by_day: dict = {}
    for o in ctx.db.scalars(
        select(IndexObservation)
        .where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id.in_(list(area)), IndexObservation.index == index,
               IndexObservation.acquired_on >= since, IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None))
    ):
        e = by_day.setdefault(o.acquired_on, {})
        if o.field_id not in e or o.valid_fraction > e[o.field_id].valid_fraction:
            e[o.field_id] = o
    out, prev = [], None
    for d in sorted(by_day):
        e = by_day[d]
        w = sum(area[f] or 1 for f in e)
        m = sum(o.mean * (area[f] or 1) for f, o in e.items()) / w
        out.append({
            "date": d.isoformat(), "mean": round(m, 3), "fields": len(e), "change": round(m - prev, 3) if prev is not None else None,
            # each field's own value and image that day: the card draws the farm as it looked (real images where there are)
            "values": {str(f): round(o.mean, 3) for f, o in e.items()},
            # the share of each field hidden that day (clouds, shadows, no data): a one-field card shows it
            "cloud": {str(f): round((1 - o.valid_fraction) * 100) for f, o in e.items()},
            # each field's p10 / p90 that day: Contrast's legend names the values its colours span
            "p": {str(f): [round(o.p10, 3), round(o.p90, 3)] for f, o in e.items() if o.p10 is not None and o.p90 is not None},
            "scene": {str(f): o.scene_id for f, o in e.items()},  # a one-field card asks for that date's own picture
            "images": {str(f): {"image_url": u["image_url"], "contrast_url": u["contrast_url"], "corners": o.corners} for f, o in e.items() if (u := obs_out(o))["image_url"] and o.corners},
        })
        prev = m
    return {"index": index, "fields": len(area), "dates": out}


@router.get("/farm-class-areas")
async def farm_class_areas(ctx: OrgContext = Depends(require(Perm.fields_read)), index: str = "ndvi", farm_id: uuid.UUID | None = None,
                           mode: str = Query(default="contrast", pattern="^(contrast|absolute)$"),
                           exclude: str | None = Query(default=None, max_length=4000)):
    """Hectares in each legend class of `index` over the fields the farm map fills: per field, its latest clear image's
    share of each class times the field's area (the same image and classes the map shows), summed. Absolute: the
    published classes; Contrast: each field's classes over its own range, as the map draws them."""
    if index not in indices.INDEX_DEFS:
        raise BadRequest("Unknown index")
    q = select(Field).where(Field.org_id == ctx.org.id, Field.status != "archived")
    if farm_id:
        q = q.where(Field.farm_id == farm_id)
    # fields drawn with a view of their own (another index or date) are not on this layer: leave them out
    skip = {x.strip() for x in (exclude or "").split(",") if x.strip()}
    fields = {f.id: f for f in ctx.db.scalars(q) if str(f.id) not in skip}
    latest = _latest_clear(ctx, list(fields), index)
    work = []  # (field, shares or None, scene, lo, hi)
    for fid, f in fields.items():
        own = (latest.get(fid) or {}).get("own") or []
        if not own:
            continue
        cur = own[0]
        if mode == "contrast" and cur["p10"] is not None and cur["p90"] is not None and cur["p90"] > cur["p10"]:
            pad = (cur["p90"] - cur["p10"]) * 0.2
            lo, hi = indices.widen_range(index, cur["p10"] - pad, cur["p90"] + pad)
            work.append((f, None, cur["scene_id"], lo, hi))
        elif cur["class_shares"]:
            work.append((f, cur["class_shares"], None, None, None))

    def compute() -> list:
        out = []
        for f, shares, sid, lo, hi in work:
            if shares is None:
                try:
                    shares = _contrast_shares(index, sid, geo.from_db(f.geom), lo, hi)
                except Exception:  # noqa: BLE001 - a scene the catalogue no longer serves leaves that field out
                    shares = None
            if shares:
                out.append((f.area_ha, shares))
        return out

    got = await _tile_lane(compute) if any(w[1] is None for w in work) else compute()
    ha: list[float] = []
    total = 0.0
    for area, shares in got or []:
        if len(ha) < len(shares):
            ha += [0.0] * (len(shares) - len(ha))
        for i, sh in enumerate(shares):
            ha[i] += sh * area
        total += area
    return {"index": index, "mode": mode, "classes_ha": [round(v, 2) for v in ha], "area_ha": round(total, 2), "fields": len(got or [])}


@router.get("/fields/{field_id}/class-areas/{scene_id}/{index}")
async def field_class_areas(field_id: uuid.UUID, scene_id: str, index: str, lo: float, hi: float, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Hectares of one field in each class of `index` on one image, the classes spread over [lo, hi] (the Contrast
    range the map draws with)."""
    if index not in indices.INDEX_DEFS or not hi > lo:
        raise BadRequest("Unknown index or range")
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    shape = geo.from_db(f.geom)
    shares = await _tile_lane(lambda: _contrast_shares(index, scene_id, shape, lo, hi))
    if shares is None:
        raise BadRequest("No clear pixels on this image")
    return {"index": index, "classes_ha": [round(s * f.area_ha, 2) for s in shares], "area_ha": round(f.area_ha, 2)}


def crop_stage(series: list[tuple[date, float]], farm_change: float | None = None) -> dict:
    """The crop's stage from its own NDVI over time (oldest first): bare, emerging, growing, peak (full cover; for
    forage: ready to cut), declining (ripening or drying), cut (the canopy gone at once), or check (a sudden drop the rest of the farm did not
    have: thirst, pests or disease are possible). Also the days since the last sharp fall (a cut or a harvest).
    The thresholds are estimates, not a published standard."""
    if not series:
        return {"stage": None, "days": None}
    v = series[-1][1]
    prev = series[-2][1] if len(series) > 1 else None
    back = series[-3][1] if len(series) > 2 else prev
    cut = None  # the last sharp fall: a cut (forage) or a harvest
    for (d0, a), (d1, b) in zip(series, series[1:], strict=False):
        if a - b >= 0.15 and (d1 - d0).days <= 20:
            cut = d1
    days = (series[-1][0] - cut).days if cut else None
    if prev is not None and v - prev <= -0.25 and v < 0.45:
        stage = "cut"  # the whole canopy gone at once: cut (forage) or harvested
    elif prev is not None and v - prev <= -0.12 and (farm_change is None or farm_change > -0.05):
        stage = "check"
    elif v < 0.2:
        stage = "bare"
    elif back is not None and v - back >= 0.05:
        stage = "emerging" if v < 0.35 else "growing"
    elif v >= 0.6 and (prev is None or abs(v - prev) < 0.04):
        stage = "peak"
    elif back is not None and v - back <= -0.05:
        stage = "declining"
    else:
        stage = "growing" if v >= 0.35 else "emerging"
    return {"stage": stage, "days": days}


@router.get("/fields-stage")
def fields_stage(ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Per field: its crop stage from its NDVI over the last 120 days, and the hectares in each NDVI class on its
    latest clear image (the legend's classes), so the map can say how much of it is ready, growing or weak."""
    fields = {f.id: f for f in ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id, Field.status != "archived"))}
    if not fields:
        return {"fields": {}}
    since = date.today() - timedelta(days=120)
    per: dict = {}
    for o in ctx.db.scalars(
        select(IndexObservation).where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id.in_(list(fields)), IndexObservation.index == "ndvi",
                                       IndexObservation.acquired_on >= since, IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None))
        .order_by(IndexObservation.acquired_on)
    ):
        e = per.setdefault(o.field_id, {})
        if o.acquired_on not in e or o.valid_fraction > e[o.acquired_on].valid_fraction:
            e[o.acquired_on] = o
    # the farm's own change between each field's last two images: a drop everywhere is weather or a season, not one field
    drops = [sorted(e.items())[-1][1].mean - sorted(e.items())[-2][1].mean for e in per.values() if len(e) > 1]
    out = {}
    for fid, e in per.items():
        obs = [o for _, o in sorted(e.items())]
        farm_change = sorted(drops)[len(drops) // 2] if len(drops) > 2 else None  # median: one field's fall does not set it
        st = crop_stage([(o.acquired_on, o.mean) for o in obs], farm_change)
        last = obs[-1]
        area = fields[fid].area_ha or 0
        out[str(fid)] = {**st, "value": round(last.mean, 3), "date": last.acquired_on.isoformat(), "scene_id": last.scene_id, "area_ha": round(area, 2),
                         "classes_ha": [round(s * area, 1) for s in last.class_shares] if last.class_shares else None}
    return {"fields": out}


@router.get("/fields-overview")
def fields_overview(ctx: OrgContext = Depends(require(Perm.fields_read)), index: str = "ndvi"):
    """Latest clear value of `index` per field + change since the previous clear image (map values, list sorting,
    "vegetation dropped" flags)."""
    if index not in indices.INDEX_DEFS:
        raise BadRequest("Unknown index")
    ids = list(ctx.db.scalars(select(Field.id).where(Field.org_id == ctx.org.id, Field.status != "archived")))
    out = {}
    for fid, e in _latest_clear(ctx, ids, index).items():
        own = e["own"]
        if not own:
            continue
        cur, prev = own[0], own[1] if len(own) > 1 else None
        out[str(fid)] = {
            "value": round(cur["mean"], 4),
            "date": cur["date"],
            "scene_id": cur["scene_id"],
            "delta": round(cur["mean"] - prev["mean"], 4) if prev else None,
            "prev_date": prev["date"] if prev else None,
        }
    _warm_farm(ctx, out, index)
    return out


def _warm_farm(ctx: OrgContext, overview: dict, index: str) -> None:
    """The overview is the first thing the map asks for: start reading each field's band window for its latest image
    now, so the filled farm map that follows is drawn from memory instead of waiting on the imagery archive."""
    if not overview:
        return
    ids = [uuid.UUID(k) for k in list(overview)[:60]]
    shapes = {str(f.id): geo.from_db(f.geom) for f in ctx.db.scalars(select(Field).where(Field.id.in_(ids)))}
    jobs = [(overview[k]["scene_id"], shapes[k]) for k in overview if k in shapes]

    def run() -> None:
        items = []
        for sid, shape in jobs:
            try:
                items.append((_scene(sid), shape, index))
            except Exception:  # noqa: BLE001 - best effort
                continue
        live_tiles.prewarm(items)

    threading.Thread(target=run, name="farm-warm", daemon=True).start()


# Which field takes its colour from which acquisition (and its contrast range) does not change while the map is panned,
# so it is worked out once per organisation / layer / mode / field-set version and reused by every tile of that view:
# a tile then needs no database work beyond the permission check (it used to query the fields and their observations
# for each of the dozens of tiles of a pan). Short-lived, and keyed by the version the map sends (fields, newest image).
_FARM_SNAP: "OrderedDict[tuple, tuple[float, list]]" = OrderedDict()
_FARM_TTL = 30.0
_farm_lock = threading.Lock()


def _on_date(ctx: OrgContext, field_ids: list, index: str, day: date) -> dict:
    """Per field: its clear observation of `index` on `day`, in the same shape as `_latest_clear` (the farm map on a
    date picked from the images strip)."""
    out: dict = {}
    if not field_ids:
        return out
    for fid, sid, d, mean, p10, p90, shares in ctx.db.execute(
        select(IndexObservation.field_id, IndexObservation.scene_id, IndexObservation.acquired_on, IndexObservation.mean, IndexObservation.p10, IndexObservation.p90,
               IndexObservation.class_shares)
        .where(IndexObservation.org_id == ctx.org.id, IndexObservation.field_id.in_(field_ids), IndexObservation.index == index,
               IndexObservation.acquired_on == day, IndexObservation.valid_fraction >= 0.55, IndexObservation.mean.is_not(None))
        .order_by(IndexObservation.valid_fraction.desc())
    ):
        if fid not in out:
            out[fid] = {"own": [{"scene_id": sid, "date": d.isoformat(), "mean": mean, "p10": p10, "p90": p90, "class_shares": shares}], "ndvi": []}
    return out


def _farm_snapshot(ctx: OrgContext, layer: str, mode: str, farm_id: uuid.UUID | None, v: str | None, day: date | None = None) -> list:
    key = (ctx.org.id, layer, mode, farm_id, v, day)
    now = time.monotonic()
    with _farm_lock:
        hit = _FARM_SNAP.get(key)
        if hit and now - hit[0] < _FARM_TTL:
            return hit[1]
    q = select(Field).where(Field.org_id == ctx.org.id, Field.status != "archived")
    if farm_id:
        q = q.where(Field.farm_id == farm_id)
    fields = list(ctx.db.scalars(q))
    ids = [f.id for f in fields]
    lyr = layer if layer in indices.INDEX_DEFS else "ndvi"
    latest = _on_date(ctx, ids, lyr, day) if day else _latest_clear(ctx, ids, lyr)
    items = []
    for f in fields:
        e = latest.get(f.id)
        if not e:
            continue
        cur = (e["own"] or e["ndvi"])[0]
        lo = hi = None
        if mode == "contrast" and e["own"] and cur["p10"] is not None and cur["p90"] is not None and cur["p90"] > cur["p10"]:
            pad = (cur["p90"] - cur["p10"]) * 0.2
            lo, hi = indices.widen_range(layer if layer in indices.INDEX_DEFS else "ndvi", cur["p10"] - pad, cur["p90"] + pad)
        shape = geo.from_db(f.geom)
        items.append((shape, shape.bounds, cur["scene_id"], lo, hi, f"{f.id}:{cur['scene_id']}:{lo}:{hi}:{f.geom_updated_at}"))
    with _farm_lock:
        _FARM_SNAP[key] = (now, items)
        while len(_FARM_SNAP) > 200:
            _FARM_SNAP.popitem(last=False)
    return items


@router.get("/farm-tiles/{layer}/{z}/{x}/{y}.png")
async def farm_tile(
    layer: str,
    z: int,
    x: int,
    y: int,
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    mode: str = Query(default="contrast", pattern="^(contrast|absolute)$"),
    farm_id: uuid.UUID | None = None,
    v: str | None = Query(default=None, max_length=40),
    day: date | None = Query(default=None, alias="date"),
    n: int | None = Query(default=None, ge=3, le=15),
    ids: str | None = Query(default=None, max_length=4000),
):
    """Every field of the organisation (or one farm) filled live with `layer` from its latest clear acquisition, or
    from its image of `date` (fields without a clear image that day stay empty)."""
    if not (0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z):
        raise BadRequest("Invalid tile")
    if layer not in indices.INDEX_DEFS and layer != "truecolor":
        raise BadRequest("Unknown layer")
    if layer in indices.INDEX_DEFS:
        billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(layer), user=ctx.user)
    empty = Response(live_tiles.EMPTY_PNG, media_type="image/png", headers={"Cache-Control": "private, max-age=600"})
    if z < 11:
        return empty
    import math

    from shapely.geometry import box

    x0, y0, x1, y1 = live_tiles.tile_bounds(z, x, y)
    R = 6378137.0
    lon = lambda m: math.degrees(m / R)  # noqa: E731
    lat = lambda m: math.degrees(2 * math.atan(math.exp(m / R)) - math.pi / 2)  # noqa: E731
    tb = (lon(x0), lat(y0), lon(x1), lat(y1))
    tile = box(*tb)
    parts, key = [], []
    only = {x.strip() for x in (ids or "").split(",") if x.strip()}  # the fields selected in the list: only those are filled
    for shape, (bx0, by0, bx1, by1), sid, lo, hi, k in _farm_snapshot(ctx, layer, mode, farm_id, v, day):
        if only and k.split(":", 1)[0] not in only:
            continue
        if bx1 < tb[0] or bx0 > tb[2] or by1 < tb[1] or by0 > tb[3] or not shape.intersects(tile):
            continue
        parts.append((sid, shape, lo, hi))
        key.append(k)
    if not parts:
        return empty

    def draw() -> bytes | None:
        ready = []
        for sid, shape, lo, hi in parts:
            try:
                ready.append((_scene(sid), shape, lo, hi))
            except Exception:  # noqa: BLE001 - a scene the catalogue no longer serves just leaves that field unfilled
                continue
        return live_tiles.render_farm(ready, layer, z, x, y, tuple(sorted(key)), n) if ready else live_tiles.EMPTY_PNG

    png = await _tile_lane(draw)
    if png is None:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers=_NO_STORE)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=600"})


# ------------------------------------------------------------------ index values for the map (hover / tap a point)
_VALUES: "OrderedDict[tuple, dict]" = OrderedDict()


@router.get("/fields/{field_id}/values/{scene_id}/{index}")
async def index_values(field_id: uuid.UUID, scene_id: str, index: str, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The index over the field as a small grid (10 m pixels) the map reads under the pointer — values, not a picture:
    pointing anywhere on the field shows the exact value there with no further requests. int16 × 1e-4, nodata −32768,
    `to_px` maps lon/lat to (column, row)."""
    import base64

    import numpy as np

    if index not in indices.INDEX_DEFS:
        raise BadRequest("Unknown index")
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(index), user=ctx.user)
    key = (str(f.id), scene_id, index, str(f.geom_updated_at))
    hit = _VALUES.get(key)
    if hit is None:
        shape = geo.from_db(f.geom)

        def build() -> dict:
            stack = indices.read_bands_cached(_scene(scene_id), shape, list(indices.INDEX_BANDS[index]))
            v = indices.compute(index, stack.bands)
            h, w = v.shape
            if h * w > 1_500_000:
                raise BadRequest("Field too large for point values")
            q = np.where(stack.valid, np.round(v * 10000), -32768).astype("<i2")
            # lon/lat → pixel: exact affine through three pixel centres (the UTM grid is affine in lon/lat over a field)
            from shapely.geometry import MultiPoint

            px = [(0.5, 0.5), (w - 0.5, 0.5), (0.5, h - 0.5)]
            pts = geo.project(MultiPoint([stack.transform * p for p in px]), stack.crs, "EPSG:4326").geoms
            A = np.array([[p.x, p.y, 1] for p in pts])
            m = np.linalg.solve(A, np.array(px))
            return {
                "w": w,
                "h": h,
                "scale": 1e-4,
                "nodata": -32768,
                "index": index,
                "scene_id": scene_id,
                "to_px": [float(m[0, 0]), float(m[1, 0]), float(m[2, 0]), float(m[0, 1]), float(m[1, 1]), float(m[2, 1])],
                "values": base64.b64encode(q.tobytes()).decode(),
            }

        hit = await _tile_lane(build)
        if hit is None:
            raise BadRequest("The imagery server is busy — try again in a moment")
        _VALUES[key] = hit
        while len(_VALUES) > 64:
            _VALUES.popitem(last=False)
    return hit


_MEANS: "OrderedDict[tuple, dict]" = OrderedDict()


@router.get("/fields/{field_id}/index-means/{scene_id}")
async def index_means(field_id: uuid.UUID, scene_id: str, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The field's mean in every index for one image, for the layer list (one line per index: its reading and where it
    falls on its scale). The field's bands for that image are read once (usually already in memory from the map) and
    every index the plan includes is computed from them. No credits: nothing is stored, like the point values."""
    import numpy as np

    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    allowed = []
    for ix in indices.INDEX_DEFS:
        try:
            billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(ix), user=ctx.user)
            allowed.append(ix)
        except Exception:  # not in the plan: left out of the list's readings
            continue
    key = (str(f.id), scene_id, str(f.geom_updated_at), tuple(allowed))
    hit = _MEANS.get(key)
    if hit is None:
        shape = geo.from_db(f.geom)

        def build() -> dict:
            scene = _scene(scene_id)
            # a STAC scene may lack a band (red edge 2/3 on some catalogues): only the indices its bands allow
            have = set(indices.OPTICAL_BANDS) if scene.get("provider") == "sentinel-hub" else set(scene.get("assets", {}))
            todo = [ix for ix in allowed if set(indices.INDEX_BANDS[ix]) <= have]
            names = sorted({b for ix in todo for b in indices.INDEX_BANDS[ix]})
            stack = indices.read_bands_cached(scene, shape, names)
            means: dict[str, float] = {}
            with np.errstate(all="ignore"):
                for ix in todo:
                    try:
                        v = indices.compute(ix, stack.bands)
                    except Exception:
                        continue
                    ok = stack.valid & np.isfinite(v)
                    if ok.any():
                        means[ix] = round(float(np.mean(v[ok])), 4)
            return {"scene_id": scene_id, "means": means}

        hit = await _tile_lane(build)
        if hit is None:
            raise BadRequest("The imagery server is busy — try again in a moment")
        _MEANS[key] = hit
        while len(_MEANS) > 128:
            _MEANS.popitem(last=False)
    return hit


# ------------------------------------------------------------------ save the map's index / date as a GIS layer
class SaveLayerIn(BaseModel):
    field_id: uuid.UUID
    scene_id: str = PField(min_length=3, max_length=120)
    layer: str = PField(max_length=20)
    vmin: float | None = None
    vmax: float | None = None


@router.post("/gis/layers/satellite", status_code=201)
def save_satellite_layer(body: SaveLayerIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Keep what the map shows (an index or band combination of one date over one field) as a layer of the GIS panel:
    drawn live from the same imagery, with its legend, toggled and re-ordered like any other layer."""
    from app.api.v1.gis import _out
    from app.services.audit import audit

    if body.layer not in indices.INDEX_DEFS and body.layer not in indices.COMPOSITES:
        raise BadRequest("Unknown layer")
    f = get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    if body.layer in indices.INDEX_DEFS:
        billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(body.layer), user=ctx.user)
    sc = _scene(body.scene_id)
    label = body.layer.upper() if body.layer in indices.INDEX_DEFS else {"truecolor": "Natural colour", "falsecolor": "Colour infrared", "agriculture": "Agriculture", "swir": "Short-wave infrared"}[body.layer]
    lo, hi = (body.vmin, body.vmax) if body.vmin is not None and body.vmax is not None and body.vmax > body.vmin else (indices.ABS_RANGE[body.layer] if body.layer in indices.INDEX_DEFS else (None, None))
    legend = {"kind": "continuous", "unit": "", "range": [round(lo, 3), round(hi, 3)], "ramp": indices.RAMPS[indices.INDEX_DEFS[body.layer]["ramp"]]} if body.layer in indices.INDEX_DEFS else None
    name = f"{label} · {f.name} · {sc['date']}"
    b = geo.from_db(f.geom).bounds
    pos = (ctx.db.scalar(select(func.max(GisLayer.position)).where(GisLayer.org_id == ctx.org.id)) or 0) + 1
    ly = GisLayer(
        org_id=ctx.org.id,
        name=name[:200],
        kind="raster",
        source_type="sentinel2",
        source_name="Copernicus Sentinel-2",
        source_layer=body.layer,
        geometry_type="",
        schema=[],
        style={"opacity": 1},
        filter={},
        visible=True,
        position=pos,
        feature_count=0,
        bbox=[b[0], b[1], b[2], b[3]],
        field_id=f.id,
        meta={
            "s2": {"scene_id": body.scene_id, "layer": body.layer, "vmin": lo if legend else None, "vmax": hi if legend else None, "date": sc["date"]},
            "legend": legend,
            "attribution": "Contains modified Copernicus Sentinel-2 data",
            "resolution": "10 m",
        },
    )
    ctx.db.add(ly)
    audit(ctx.db, "gis.layers_added", actor_id=ctx.user.id, org_id=ctx.org.id, data={"source": "sentinel2", "layers": [name]})
    ctx.db.commit()
    return _out(ly)


async def s2_layer_tile(ly: GisLayer, ctx: OrgContext, z: int, x: int, y: int) -> Response:
    """Tile of a saved Sentinel-2 layer: the same live renderer as the map, clipped to the layer's field."""
    s2 = (ly.meta or {}).get("s2") or {}
    f = ctx.db.get(Field, ly.field_id) if ly.field_id else None
    if f is None or f.org_id != ctx.org.id or z < 10:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers={"Cache-Control": "private, max-age=600"})
    shape = geo.from_db(f.geom)
    png = await _tile_lane(lambda: live_tiles.render(_scene(s2["scene_id"]), shape, s2["layer"], z, x, y, s2.get("vmin"), s2.get("vmax")))
    if png is None:
        return Response(live_tiles.EMPTY_PNG, media_type="image/png", headers=_NO_STORE)
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})
