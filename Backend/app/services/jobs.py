"""In-process background jobs with persisted state and automatic credit refunds on failure."""

import gzip
import json
import logging
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Field, FieldSeason, IndexObservation, Job, Zone, ZoneMap
from app.services import credits, geo, indices, sentinel, storage, zoning

log = logging.getLogger("agrosyntra.jobs")


def save_observation(db, org_id, field_id, scene: dict, index: str, result: dict, *, store_image: bool = True) -> IndexObservation:
    st = result["stats"]
    obs = db.scalars(select(IndexObservation).where(IndexObservation.field_id == field_id, IndexObservation.scene_id == scene["id"], IndexObservation.index == index)).first()
    if obs is None:
        obs = IndexObservation(org_id=org_id, field_id=field_id, scene_id=scene["id"], index=index, acquired_on=date.fromisoformat(scene["date"]), valid_fraction=0)
        db.add(obs)
    png = result.get("png")
    if store_image and png:
        if obs.image_key:
            storage.delete(obs.image_key)
            storage.delete(storage.sibling(obs.image_key, "c"))
        obs.image_key = storage.put(f"orgs/{org_id}/imagery/{field_id}", png, "png")
        if result.get("png_contrast"):
            storage.put_at(storage.sibling(obs.image_key, "c"), storage.with_png_tag(result["png_contrast"], "ags-contrast", indices.CONTRAST_VERSION))
        if result.get("corners") is not None:
            obs.corners = result["corners"]
    obs.mean, obs.median, obs.std = st["mean"], st["median"], st["std"]
    obs.p10, obs.p90, obs.min, obs.max = st["p10"], st["p90"], st["min"], st["max"]
    obs.valid_fraction, obs.scene_cloud_cover = st["valid_fraction"], scene.get("cloud_cover")
    obs.class_shares = st.get("class_shares")
    db.flush()
    return obs


def _progress(db, job: Job):
    """Progress callback that also honours cooperative cancellation (checked between scene reads)."""

    def on_progress(frac: float) -> None:
        db.refresh(job, ["cancel_requested"])
        if job.cancel_requested:
            raise zoning.JobCancelled()
        job.progress = round(frac, 3)
        db.commit()

    return on_progress


def crop_windows(db, field_id) -> list[tuple[date, date]]:
    """Sowing→harvest windows recorded for this field (harvest defaults to sowing + 150 days)."""
    out = []
    for fs in db.scalars(select(FieldSeason).where(FieldSeason.field_id == field_id, FieldSeason.sowing_date.is_not(None))):
        end = fs.harvest_date or (fs.sowing_date + timedelta(days=150))
        if end > fs.sowing_date:
            out.append((fs.sowing_date, end))
    return out


def zone_config(params: dict, windows: list[tuple[date, date]]) -> zoning.ZoneConfig:
    months = params.get("months")
    return zoning.ZoneConfig(
        n_zones=params["n_zones"],
        method=params["method"],
        index=params.get("index", "ndvi"),
        years=params["years"],
        per_year=params["per_year"],
        max_cloud=params["max_cloud"],
        min_obs_fraction=params.get("min_obs_fraction", 0.5),
        weighting=params.get("weighting", "season"),
        months=tuple(months) if months else None,
        custom_breaks=params.get("custom_breaks"),
        scene_ids=params.get("scene_ids") or None,
        crop_windows=windows if params.get("use_crop_seasons", True) else [],
    )


def zone_grid_key(image_key: str) -> str:
    return image_key.rsplit(".", 1)[0] + ".grid.json.gz"


def save_zone_map(db, job: Job, field: Field, out: dict, *, source: str, method: str, n_zones: int, params: dict, class_names: list[str] | None = None) -> ZoneMap:
    image_key = storage.put(f"orgs/{job.org_id}/zones/{field.id}", out["png"], "png")
    stats = dict(out.get("stats", {}))
    if out.get("grid"):  # where each zone, stable part and season lies, for the report's map (precision.zone_map_grid)
        storage.put_at(zone_grid_key(image_key), gzip.compress(json.dumps(out["grid"], separators=(",", ":")).encode()))
        stats["grid"] = True
    zm = ZoneMap(
        org_id=job.org_id,
        field_id=field.id,
        name=params["name"],
        source=source,
        method=method,
        n_zones=n_zones,
        scenes=out["scenes"],
        corners=out["corners"],
        params=params,
        stats=stats,
        algorithm_version=zoning.ALGORITHM_VERSION,
        class_names=class_names,
        image_key=image_key,
    )
    db.add(zm)
    db.flush()
    for z in out["zones"]:
        db.add(
            Zone(
                org_id=job.org_id,
                zone_map_id=zm.id,
                zone_class=z["zone_class"],
                geom=geo.to_db(z["geom"]),
                area_ha=z["area_ha"],
                mean_value=z["mean_value"],
                homogeneity_pct=z.get("homogeneity_pct"),
                stable_pct=z.get("stable_pct"),
            )
        )
    db.commit()
    return zm


THUMB_INDICES = {"ndvi"}


def _search_range(g, start: date, end: date, max_cloud: float) -> list[dict]:
    """Every scene of a range: searched in windows of 120 days, so no part of a long range is cut by the search limit."""
    wins, a = [], start
    while a <= end:
        b = min(end, a + timedelta(days=119))
        wins.append((a, b))
        a = b + timedelta(days=1)
    out: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=min(6, len(wins) or 1)) as pool:  # the windows are searched at the same time
        for found in pool.map(lambda w: sentinel.search_scenes(g, w[0], w[1], max_cloud=max_cloud, limit=100), wins):
            for sc in found:
                out[sc["id"]] = sc
    return sorted(out.values(), key=lambda s: s["date"])


def _coarse_to_fine(items: list) -> list:
    """The same items in the order that draws the whole range first and then fills it in: last, first, middle,
    quarters, eighths… A chart refreshed while they are read shows the full period's shape after a few dates."""
    n = len(items)
    if n <= 2:
        return items[::-1]
    order, seen, spans = [n - 1, 0], {n - 1, 0}, [(0, n - 1)]
    while spans:
        nxt = []
        for a, b in spans:
            if b - a < 2:
                continue
            m = (a + b) // 2
            if m not in seen:
                seen.add(m)
                order.append(m)
            nxt += [(a, m), (m, b)]
        spans = nxt
    order += [i for i in range(n) if i not in seen]
    return [items[i] for i in order]


def _spread(items: list, n: int) -> list:
    """At most n items, evenly spread over the list's order (dates): the first and last are always kept."""
    items = sorted(items, key=lambda w: w[0]["date"])
    if len(items) <= n:
        return items
    if n <= 1:
        return items[-1:]
    step = (len(items) - 1) / (n - 1)
    return [items[round(i * step)] for i in range(n)]


def _has_classes(ix: str) -> bool:
    from app.services import index_classes

    sc = index_classes.scheme(ix)
    return bool(sc and sc.get("classes"))


def _timeseries(db, job: Job) -> dict:
    """Index statistics for every clear scene in a date range. Scenes are read concurrently (each read is several
    ranged HTTP requests); every requested index of a scene comes from that one read. Already stored (scene, index)
    pairs are skipped, so re-running only fills gaps."""
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    scenes = _search_range(g, date.fromisoformat(p["start"]), date.fromisoformat(p["end"]), p["max_cloud"])
    # images: true → map / thumbnail images for every date; false → statistics only (charts: several times faster);
    # unset → NDVI thumbnails only
    with_images = set(p["indices"]) if p.get("images") else set() if p.get("images") is False else THUMB_INDICES
    existing: dict[str, set[str]] = {}
    rows = db.execute(
        select(IndexObservation.scene_id, IndexObservation.index, IndexObservation.image_key, IndexObservation.valid_fraction, IndexObservation.class_shares).where(
            IndexObservation.field_id == field.id
        )
    )
    for sid, ix, key, vf, shares in rows:
        if vf and vf >= 0.05 and shares is None and _has_classes(ix):
            continue  # analysed before class shares were counted: read it once more
        if (
            ix in with_images
            and vf
            and vf >= 0.05
            and (
                not key
                or not storage.complete_png(key)
                or (ix in indices.INDEX_DEFS and storage.png_tag(key, "ags-render") != indices.RENDER_VERSION)
                or (storage.png_tag(storage.sibling(key, "c"), "ags-contrast") != indices.CONTRAST_VERSION)
            )
        ):
            continue  # stats only so far, image cut off, clouds drawn the old way or noise stretched: redo its image
        existing.setdefault(sid, set()).add(ix)
    work = [(sc, [ix for ix in p["indices"] if ix not in existing.get(sc["id"], set())]) for sc in scenes]
    # only what is still missing, then at most max_scenes of it spread evenly over the whole range (not the newest
    # ones: a long range would otherwise re-read its last months on every run and never reach its start)
    todo = _spread([(sc, ixs) for sc, ixs in work if ixs], p["max_scenes"])
    # newest date first, then the whole range from coarse to fine: the chart shows the period's shape almost at once
    todo = _coarse_to_fine(sorted(todo, key=lambda w: w[0]["date"]))
    _progress(db, job)(0.02)

    def compute(item):
        sc, ixs = item
        try:
            # statistics of the asked indices only: no superset read (a third of the network for NDVI alone)
            need = {b for ix in ixs for b in indices.INDEX_BANDS[ix]} | ({"blue", "green", "red"} if set(ixs) & with_images else set())
            stack = indices.read_bands_cached(sc, g, sorted(need), superset=False)  # + visible bands to draw clouds
        except Exception as e:  # noqa: BLE001 - one bad scene must not fail the series
            log.warning("scene %s skipped: %s", sc["id"], e)
            return sc, None
        out = {}
        for ix in ixs:
            values = indices.compute(ix, stack.bands)
            r: dict = {"stats": indices.statistics(values, stack.valid, stack.inside, ix)}
            if ix in with_images and stack.valid.any():
                # the default layer gets map/thumbnail images straight away (the timeline cards show the real raster)
                ramp = indices.RAMPS[indices.INDEX_DEFS[ix]["ramp"]]
                cmin, cmax = indices.render_range(ix, values, stack.valid, "relative")
                r |= {
                    "png": indices.render_smooth(values, stack, indices.abs_ramp(ix), *indices.ABS_RANGE[ix], clouds=True),
                    "png_contrast": indices.render_smooth(values, stack, ramp, cmin, cmax, clouds=True),
                    "corners": indices.corners(stack.transform, values.shape, stack.crs),
                }
            out[ix] = r
        return sc, out

    done, skipped = len(work) - len(todo), 0
    on_progress = _progress(db, job)
    with ThreadPoolExecutor(max_workers=min(24 if not with_images else 8, max(1, len(todo)))) as pool:
        # each date is saved the moment it is ready (not in order), so the app shows it straight away
        for i, (sc, stats) in enumerate(f.result() for f in as_completed([pool.submit(compute, w) for w in todo])):
            if stats is None:
                skipped += 1
            else:
                for ix, r in stats.items():
                    save_observation(db, job.org_id, field.id, sc, ix, r, store_image="png" in r)
                done += 1
            db.commit()
            on_progress((i + 1) / max(len(todo), 1))
    return {"scenes": len(scenes), "processed": done, "skipped": skipped, "indices": p["indices"]}


def _zones(db, job: Job) -> dict:
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    cfg = zone_config(p, crop_windows(db, field.id))
    out = zoning.build(g, cfg=cfg, on_progress=_progress(db, job))
    zm = save_zone_map(db, job, field, out, source="productivity", method=p["method"], n_zones=p["n_zones"], params=p, class_names=p.get("class_names"))
    return {"zone_map_id": str(zm.id), "zones": len(out["zones"]), "scenes": len(out["scenes"])}


def _vegetation_zones(db, job: Job) -> dict:
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    scene = sentinel.get_scene(p["scene_id"])
    out = zoning.build_single(geo.from_db(field.geom), scene, p["index"], p["n_zones"], p["method"], p.get("custom_breaks"))
    zm = save_zone_map(db, job, field, out, source="vegetation", method=p["method"], n_zones=p["n_zones"], params=p, class_names=p.get("class_names"))
    return {"zone_map_id": str(zm.id), "zones": len(out["zones"]), "scenes": 1}


def _sampling_zones(db, job: Job) -> dict:
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    out = zoning.adaptive_zones(g, field.area_ha, p["zone_size_ha"], complexity=p["complexity"], shape=p.get("shape", "natural"), on_progress=_progress(db, job), crop_windows=crop_windows(db, field.id))
    zm = save_zone_map(db, job, field, out, source="sampling", method="adaptive", n_zones=out["stats"]["count"], params=p)
    return {"zone_map_id": str(zm.id), "scenes": len(out["scenes"]), **out["stats"]}


def _spectral_series(db, job: Job) -> dict:
    """Any formula over every clear scene of a date range (Spectral lab → Time series)."""
    from app.services import spectral

    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    _progress(db, job)(0.02)
    scenes = sentinel.search_scenes(g, date.fromisoformat(p["start"]), date.fromisoformat(p["end"]), max_cloud=p["max_cloud"], limit=100)
    scenes = sorted(scenes, key=lambda s: s["date"])[-p["max_scenes"] :]
    if not scenes:
        return {"formula": p["expression"], "points": [], "skipped": [], "scenes": 0, "trend": None, "elapsed_ms": 0}
    on_progress = _progress(db, job)
    return spectral.series(scenes, g, p["expression"], p.get("resolution", "10"), p.get("min_clear", 0.3), on_progress=on_progress)


RUNNERS = {"timeseries": _timeseries, "spectral_series": _spectral_series, "zones": _zones, "vegetation_zones": _vegetation_zones, "sampling_zones": _sampling_zones}


def run(job_id: uuid.UUID) -> None:
    db = SessionLocal()
    try:
        job = db.get(Job, job_id)
        if job.cancel_requested:
            _fail(db, job, "Cancelled", cancelled=True)
            return
        job.status = "running"
        db.commit()
        try:
            result = RUNNERS[job.kind](db, job)
            job.status, job.result, job.progress = "succeeded", result, 1.0
        except zoning.JobCancelled:
            db.rollback()
            _fail(db, db.get(Job, job_id), "Cancelled by user", cancelled=True)
            return
        except Exception as e:  # noqa: BLE001
            db.rollback()
            job = db.get(Job, job_id)
            log.error("job %s failed: %s", job_id, traceback.format_exc())
            msg = getattr(e, "detail", {}).get("message") if isinstance(getattr(e, "detail", None), dict) else str(e)
            _fail(db, job, msg)
            return
        job.finished_at = datetime.now(UTC)
        db.commit()
    finally:
        db.close()


def _fail(db, job: Job, message: str, *, cancelled: bool = False) -> None:
    job.status = "cancelled" if cancelled else "failed"
    job.error = message
    job.finished_at = datetime.now(UTC)
    if job.credit_txn_id:
        credits.refund_charge(db, job.credit_txn_id, note=f"Automatic refund: {job.kind} job {job.status}")
    db.commit()


STALE_AFTER = timedelta(minutes=15)  # running jobs commit progress at least every scene read


def is_stale(job: Job, now: datetime | None = None) -> bool:
    return job.status in ("queued", "running") and job.updated_at < (now or datetime.now(UTC)) - STALE_AFTER


def recover_interrupted() -> int:
    """Jobs run in-process: one whose process died (restart, crash, deploy) stops updating and can never finish.
    Fail those (no progress for STALE_AFTER) and refund their credits — safe with several API workers because a
    live job keeps touching its row."""
    db = SessionLocal()
    try:
        cutoff = datetime.now(UTC) - STALE_AFTER
        stuck = db.scalars(select(Job).where(Job.status.in_(("queued", "running")), Job.updated_at < cutoff)).all()
        for job in stuck:
            _fail(db, job, "Interrupted by a server restart — please run it again")
        return len(stuck)
    finally:
        db.close()
