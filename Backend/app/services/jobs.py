"""In-process background jobs with persisted state and automatic credit refunds on failure."""
import logging
import traceback
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Field, IndexObservation, Job, Zone, ZoneMap
from app.services import credits, geo, indices, sentinel, storage, zoning

log = logging.getLogger("agrosyntra.jobs")


def save_observation(db, org_id, field_id, scene: dict, index: str, result: dict) -> IndexObservation:
    st = result["stats"]
    key = storage.put(f"orgs/{org_id}/imagery/{field_id}", result["png"], "png")
    obs = db.scalars(select(IndexObservation).where(IndexObservation.field_id == field_id, IndexObservation.scene_id == scene["id"],
                                                    IndexObservation.index == index)).first()
    if obs is None:
        obs = IndexObservation(org_id=org_id, field_id=field_id, scene_id=scene["id"], index=index,
                               acquired_on=date.fromisoformat(scene["date"]), valid_fraction=0)
        db.add(obs)
    elif obs.image_key:
        storage.delete(obs.image_key)
    obs.mean, obs.median, obs.std = st["mean"], st["median"], st["std"]
    obs.p10, obs.p90, obs.min, obs.max = st["p10"], st["p90"], st["min"], st["max"]
    obs.valid_fraction, obs.scene_cloud_cover = st["valid_fraction"], scene.get("cloud_cover")
    obs.image_key, obs.corners = key, result["corners"]
    db.flush()
    return obs


def _timeseries(db, job: Job) -> dict:
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    scenes = sentinel.search_scenes(g, date.fromisoformat(p["start"]), date.fromisoformat(p["end"]), max_cloud=p["max_cloud"], limit=100)
    scenes = sorted(scenes, key=lambda s: s["date"])[-p["max_scenes"]:]
    done, skipped = 0, 0
    for i, sc in enumerate(scenes):
        existing = {o.index for o in db.scalars(select(IndexObservation).where(IndexObservation.field_id == field.id, IndexObservation.scene_id == sc["id"]))}
        todo = [ix for ix in p["indices"] if ix not in existing]
        if todo:
            try:
                stack = indices.read_bands(sc, g, sorted({b for ix in todo for b in indices.INDEX_BANDS[ix]}))
            except Exception as e:  # noqa: BLE001 - one bad scene must not fail the series
                log.warning("scene %s skipped: %s", sc["id"], e)
                skipped += 1
                continue
            for ix in todo:
                values = indices.compute(ix, stack.bands)
                vmin, vmax = indices.ABS_RANGE[ix]
                save_observation(db, job.org_id, field.id, sc, ix, {
                    "stats": indices.statistics(values, stack.valid, stack.inside),
                    "png": indices.colorize(values, stack.valid, indices.RAMPS[ix], vmin, vmax),
                    "corners": indices.corners(stack.transform, values.shape, stack.crs)})
        done += 1
        job.progress = round((i + 1) / max(len(scenes), 1), 3)
        db.commit()
    return {"scenes": len(scenes), "processed": done, "skipped": skipped}


def _zones(db, job: Job) -> dict:
    p = job.params
    field = db.get(Field, uuid.UUID(p["field_id"]))
    g = geo.from_db(field.geom)
    out = zoning.build(g, p["n_zones"], p["method"], years=p["years"], per_year=p["per_year"], max_cloud=p["max_cloud"])
    zm = ZoneMap(org_id=job.org_id, field_id=field.id, name=p["name"], source="productivity", method=p["method"],
                 n_zones=p["n_zones"], scenes=out["scenes"], corners=out["corners"],
                 image_key=storage.put(f"orgs/{job.org_id}/zones/{field.id}", out["png"], "png"))
    db.add(zm)
    db.flush()
    for z in out["zones"]:
        db.add(Zone(org_id=job.org_id, zone_map_id=zm.id, zone_class=z["zone_class"], geom=geo.to_db(z["geom"]),
                    area_ha=z["area_ha"], mean_value=z["mean_value"]))
    db.commit()
    return {"zone_map_id": str(zm.id), "zones": len(out["zones"]), "scenes": len(out["scenes"])}


RUNNERS = {"timeseries": _timeseries, "zones": _zones}


def run(job_id: uuid.UUID) -> None:
    db = SessionLocal()
    try:
        job = db.get(Job, job_id)
        job.status = "running"
        db.commit()
        try:
            result = RUNNERS[job.kind](db, job)
            job.status, job.result, job.progress = "succeeded", result, 1.0
        except Exception as e:  # noqa: BLE001
            db.rollback()
            job = db.get(Job, job_id)
            job.status = "failed"
            job.error = getattr(e, "detail", {}).get("message") if isinstance(getattr(e, "detail", None), dict) else str(e)
            log.error("job %s failed: %s", job_id, traceback.format_exc())
            if job.credit_txn_id:
                credits.refund_charge(db, job.credit_txn_id, note=f"Automatic refund: {job.kind} job failed")
        job.finished_at = datetime.now(UTC)
        db.commit()
    finally:
        db.close()
