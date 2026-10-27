import csv
import io
import json
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import Response
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, Job, Prescription, SamplePoint, SamplingPlan, Trial, TrialObservation, TrialPlot, TrialTreatment, Zone, ZoneMap
from app.schemas.common import (
    JobOut,
    PlotIn,
    PrescriptionIn,
    SamplePointUpdate,
    SamplingPlanIn,
    SamplingZonesIn,
    TreatmentIn,
    TrialIn,
    TrialObservationIn,
    ZoneMapIn,
)
from app.services import billing, credits, exports, geo, jobs, sampling, storage

router = APIRouter(tags=["precision agriculture"])


# ================================================================== zone maps
def zone_map_out(zm: ZoneMap, with_geometry: bool = True) -> dict:
    d = {"id": str(zm.id), "field_id": str(zm.field_id), "name": zm.name, "source": zm.source, "method": zm.method,
         "n_zones": zm.n_zones, "scenes": zm.scenes, "corners": zm.corners, "created_at": zm.created_at.isoformat(),
         "image_url": f"/api/v1/zone-maps/{zm.id}/image.png" if zm.image_key else None,
         "zones": [{"zone_class": z.zone_class, "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct} for z in zm.zones]}
    if zm.source == "sampling" and zm.zones:
        areas = [z.area_ha for z in zm.zones]
        d["stats"] = {"count": len(zm.zones), "avg_ha": round(sum(areas) / len(areas), 2), "min_ha": round(min(areas), 2), "max_ha": round(max(areas), 2)}
    if with_geometry:
        def _props(z):
            p = {"zone": z.zone_class, "area_ha": z.area_ha}
            if z.mean_value is not None:
                p["mean_value"] = z.mean_value
            if z.homogeneity_pct is not None:
                p["homogeneity_pct"] = z.homogeneity_pct
            return p
        d["geojson"] = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": geo.geojson_of(z.geom), "properties": _props(z)} for z in zm.zones]}
    return d


@router.post("/fields/{field_id}/zone-maps", response_model=JobOut, status_code=202)
def create_zone_map(field_id: uuid.UUID, body: ZoneMapIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "zones", user=ctx.user)
    txn = credits.charge(ctx.db, ctx.org.id, "productivity_zones", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform)
    job = Job(org_id=ctx.org.id, kind="zones", created_by=ctx.user.id, credit_txn_id=txn.id if txn else None,
              params={**body.model_dump(), "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return job


@router.post("/fields/{field_id}/sampling-zones", status_code=201)
def create_sampling_zones(field_id: uuid.UUID, body: SamplingZonesIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Soil-sampling zones. Two modes: `match_vra` clones an existing Productivity zone map's own zones instantly
    (free — no new imagery read); otherwise this kicks off a background job that builds fresh zones sized to
    `zone_size_ha`, each carrying a homogeneity score (returns 202 + a Job to poll instead of the zone map)."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "sampling", user=ctx.user)

    if body.match_vra:
        if not body.source_zone_map_id:
            raise BadRequest("source_zone_map_id required when match_vra is set")
        src = get_owned(ctx.db, ZoneMap, body.source_zone_map_id, ctx.org.id, "Zone map")
        if src.field_id != f.id:
            raise BadRequest("Zone map belongs to another field")
        zm = ZoneMap(org_id=ctx.org.id, field_id=f.id, name=body.name, source="sampling", method=f"vra:{src.id}",
                     n_zones=src.n_zones, scenes=src.scenes, corners=src.corners, image_key=src.image_key)
        ctx.db.add(zm)
        ctx.db.flush()
        for z in src.zones:
            ctx.db.add(Zone(org_id=ctx.org.id, zone_map_id=zm.id, zone_class=z.zone_class, geom=z.geom,
                            area_ha=z.area_ha, mean_value=z.mean_value, homogeneity_pct=None))
        ctx.db.commit()
        ctx.db.refresh(zm)
        return zone_map_out(zm)

    txn = credits.charge(ctx.db, ctx.org.id, "productivity_zones", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform)
    job = Job(org_id=ctx.org.id, kind="sampling_zones", created_by=ctx.user.id, credit_txn_id=txn.id if txn else None,
              params={**body.model_dump(mode="json"), "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return JobOut.model_validate(job).model_dump(mode="json") | {"async": True}


@router.get("/fields/{field_id}/zone-maps")
def list_zone_maps(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    rows = ctx.db.scalars(select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == field_id).order_by(ZoneMap.created_at.desc()))
    return [zone_map_out(z, with_geometry=False) for z in rows]


@router.get("/zone-maps/{zm_id}")
def get_zone_map(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    return zone_map_out(get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map"))


@router.get("/zone-maps/{zm_id}/image.png")
def zone_map_image(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    if not zm.image_key:
        raise BadRequest("No image")
    return Response(storage.get(zm.image_key), media_type="image/png")


@router.get("/zone-maps/{zm_id}/export")
def export_zone_map(zm_id: uuid.UUID, format: str = Query(default="geojson", pattern="^(geojson|csv)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["zone", "area_ha", "mean_value", "homogeneity_pct"])
        for z in zm.zones:
            w.writerow([z.zone_class, z.area_ha, z.mean_value, z.homogeneity_pct])
        return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{zm.source}-{zm.id}.csv"'})
    return Response(json.dumps(zone_map_out(zm)["geojson"]), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="{zm.source}-{zm.id}.geojson"'})


@router.delete("/zone-maps/{zm_id}", status_code=204)
def delete_zone_map(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    if zm.image_key:
        storage.delete(zm.image_key)
    ctx.db.delete(zm)
    ctx.db.commit()


# ================================================================== prescriptions
def _zones_of(zm: ZoneMap) -> list[dict]:
    return [{"zone_class": z.zone_class, "area_ha": z.area_ha, "geom": geo.from_db(z.geom)} for z in zm.zones]


def rx_out(p: Prescription) -> dict:
    return {"id": str(p.id), "field_id": str(p.field_id), "zone_map_id": str(p.zone_map_id), "name": p.name, "kind": p.kind,
            "products": p.products, "summary": p.summary, "application_date": p.application_date.isoformat() if p.application_date else None,
            "created_at": p.created_at.isoformat()}


@router.post("/fields/{field_id}/prescriptions", status_code=201)
def create_prescription(field_id: uuid.UUID, body: PrescriptionIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "prescriptions", user=ctx.user)
    zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
    if zm.field_id != field_id:
        raise BadRequest("Zone map belongs to another field")
    products = [p.model_dump() for p in body.products]
    p = Prescription(org_id=ctx.org.id, field_id=field_id, zone_map_id=zm.id, name=body.name, kind=body.kind, products=products,
                     summary=exports.prescription_summary(_zones_of(zm), products), application_date=body.application_date)
    ctx.db.add(p)
    ctx.db.commit()
    return rx_out(p)


@router.put("/prescriptions/{rx_id}")
def update_prescription(rx_id: uuid.UUID, body: PrescriptionIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
    if zm.field_id != p.field_id:
        raise BadRequest("Zone map belongs to another field")
    p.zone_map_id, p.name, p.kind, p.application_date = zm.id, body.name, body.kind, body.application_date
    p.products = [x.model_dump() for x in body.products]
    p.summary = exports.prescription_summary(_zones_of(zm), p.products)
    ctx.db.commit()
    return rx_out(p)


@router.get("/fields/{field_id}/prescriptions")
def list_prescriptions(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return [rx_out(p) for p in ctx.db.scalars(select(Prescription).where(Prescription.org_id == ctx.org.id, Prescription.field_id == field_id)
                                                 .order_by(Prescription.created_at.desc()))]


@router.get("/prescriptions/{rx_id}")
def get_prescription(rx_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = ctx.db.get(ZoneMap, p.zone_map_id)
    return {**rx_out(p), "geojson": json.loads(exports.geojson(_zones_of(zm), p.products))}


@router.get("/prescriptions/{rx_id}/export")
def export_prescription(rx_id: uuid.UUID, format: str = Query(default="shp", pattern="^(shp|geojson)$"),
                        ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = ctx.db.get(ZoneMap, p.zone_map_id)
    zones = _zones_of(zm)
    with credits.metered(ctx.db, ctx.org.id, "prescription_export", user_id=ctx.user.id, reference=f"rx:{p.id}:{format}", platform=ctx.platform):
        if format == "geojson":
            data, mt, ext = exports.geojson(zones, p.products), "application/geo+json", "geojson"
        else:
            data, mt, ext = exports.shapefile_zip(zones, p.products, p.name), "application/zip", "zip"
    return Response(data, media_type=mt, headers={"Content-Disposition": f'attachment; filename="prescription-{p.id}.{ext}"'})


@router.delete("/prescriptions/{rx_id}", status_code=204)
def delete_prescription(rx_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    ctx.db.delete(get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription"))
    ctx.db.commit()


# ================================================================== soil sampling
def point_out(pt: SamplePoint) -> dict:
    g = geo.from_db(pt.geom)
    c = geo.from_db(pt.collected_geom) if pt.collected_geom is not None else None
    return {"id": str(pt.id), "number": pt.number, "zone_class": pt.zone_class, "lon": g.x, "lat": g.y, "status": pt.status,
            "collected_at": pt.collected_at.isoformat() if pt.collected_at else None,
            "collected_lon": c.x if c else None, "collected_lat": c.y if c else None, "depth_cm": pt.depth_cm, "results": pt.results}


def plan_out(p: SamplingPlan, with_points: bool = True) -> dict:
    d = {"id": str(p.id), "field_id": str(p.field_id), "zone_map_id": str(p.zone_map_id) if p.zone_map_id else None, "name": p.name,
         "strategy": p.strategy, "params": p.params, "status": p.status, "created_at": p.created_at.isoformat(),
         "point_count": len(p.points), "collected": sum(1 for x in p.points if x.status != "pending")}
    if with_points:
        d["points"] = [point_out(x) for x in p.points]
        d["recommendations"] = sampling.recommendations([x.results for x in p.points if x.results])
        by_zone: dict[int, list] = {}
        for x in p.points:
            if x.zone_class is not None and x.results:
                by_zone.setdefault(x.zone_class, []).append(x.results)
        d["zone_averages"] = {str(z): {k: round(sum(r[k] for r in rs if isinstance(r.get(k), (int, float))) / max(1, sum(1 for r in rs if isinstance(r.get(k), (int, float)))), 3)
                                       for k in {k for r in rs for k, v in r.items() if isinstance(v, (int, float))}} for z, rs in by_zone.items()}
    return d


@router.post("/fields/{field_id}/sampling-plans", status_code=201)
def create_sampling_plan(field_id: uuid.UUID, body: SamplingPlanIn, ctx: OrgContext = Depends(require(Perm.sampling_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "sampling", user=ctx.user)
    if body.strategy == "zones":
        if not body.zone_map_id:
            raise BadRequest("zone_map_id required for zone-based sampling")
        zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
        if zm.field_id != f.id:
            raise BadRequest("Zone map belongs to another field")
    with credits.metered(ctx.db, ctx.org.id, "sampling_plan", user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform):
        if body.strategy == "grid":
            pts = sampling.grid_points(geo.from_db(f.geom), body.cell_size_ha, body.buffer_m)
            params = {"cell_size_ha": body.cell_size_ha, "buffer_m": body.buffer_m, "start_number": body.start_number}
        else:
            pts = sampling.zone_points([(z.zone_class, geo.from_db(z.geom)) for z in zm.zones], body.points_per_zone, body.buffer_m)
            params = {"points_per_zone": body.points_per_zone, "buffer_m": body.buffer_m, "start_number": body.start_number}
        if not pts:
            raise BadRequest("No sampling points could be placed; reduce the buffer or cell size")
        plan = SamplingPlan(org_id=ctx.org.id, field_id=f.id, zone_map_id=body.zone_map_id if body.strategy == "zones" else None,
                            name=body.name, strategy=body.strategy, params=params)
        ctx.db.add(plan)
        ctx.db.flush()
        for i, p in enumerate(pts):
            ctx.db.add(SamplePoint(org_id=ctx.org.id, plan_id=plan.id, number=body.start_number + i, zone_class=p["zone_class"], geom=geo.to_db(p["point"])))
        ctx.db.commit()
    ctx.db.refresh(plan)
    return plan_out(plan)


@router.get("/fields/{field_id}/sampling-plans")
def list_sampling_plans(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return [plan_out(p, False) for p in ctx.db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == ctx.org.id, SamplingPlan.field_id == field_id)
                                                      .order_by(SamplingPlan.created_at.desc()))]


@router.get("/sampling-plans/{plan_id}")
def get_sampling_plan(plan_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    return plan_out(get_owned(ctx.db, SamplingPlan, plan_id, ctx.org.id, "Sampling plan"))


@router.patch("/sample-points/{point_id}")
def update_point(point_id: uuid.UUID, body: SamplePointUpdate, ctx: OrgContext = Depends(require(Perm.sampling_write))):
    pt = get_owned(ctx.db, SamplePoint, point_id, ctx.org.id, "Sample point")
    if body.collected_lon is not None and body.collected_lat is not None:
        try:
            pt.collected_geom = geo.to_db(geo.point(body.collected_lon, body.collected_lat))
        except geo.GeometryError as e:
            raise BadRequest(str(e)) from e
    if body.status:
        pt.status = body.status
        if body.status != "pending" and pt.collected_at is None:
            pt.collected_at = datetime.now(UTC)
    if body.depth_cm is not None:
        pt.depth_cm = body.depth_cm
    if body.results is not None:
        pt.results = {**pt.results, **{k: v for k, v in body.results.items() if v is not None}}
        if pt.status == "pending":
            pt.status = "analyzed"
    plan = ctx.db.get(SamplingPlan, pt.plan_id)
    plan.status = "completed" if all(x.status != "pending" for x in plan.points) else "in_progress"
    ctx.db.commit()
    return point_out(pt)


@router.get("/sampling-plans/{plan_id}/export")
def export_plan(plan_id: uuid.UUID, format: str = Query(default="geojson", pattern="^(geojson|csv)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    plan = get_owned(ctx.db, SamplingPlan, plan_id, ctx.org.id, "Sampling plan")
    pts = [point_out(x) for x in plan.points]
    if format == "csv":
        keys = sorted({k for p in pts for k in p["results"]})
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["number", "zone", "lon", "lat", "status", "depth_cm", *keys])
        for p in pts:
            w.writerow([p["number"], p["zone_class"], p["lon"], p["lat"], p["status"], p["depth_cm"], *[p["results"].get(k) for k in keys]])
        return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="sampling-{plan.id}.csv"'})
    fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [p["lon"], p["lat"]]},
                                                      "properties": {"number": p["number"], "zone": p["zone_class"], **p["results"]}} for p in pts]}
    return Response(json.dumps(fc), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="sampling-{plan.id}.geojson"'})


@router.delete("/sampling-plans/{plan_id}", status_code=204)
def delete_plan(plan_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.sampling_write))):
    ctx.db.delete(get_owned(ctx.db, SamplingPlan, plan_id, ctx.org.id, "Sampling plan"))
    ctx.db.commit()


# ================================================================== trials
def trial_out(t: Trial, ctx: OrgContext) -> dict:
    plots = [{"id": str(p.id), "label": p.label, "treatment_id": str(p.treatment_id), "area_ha": p.area_ha, "geometry": geo.geojson_of(p.geom)} for p in t.plots]
    obs = ctx.db.scalars(select(TrialObservation).where(TrialObservation.org_id == ctx.org.id,
                                                        TrialObservation.plot_id.in_([p.id for p in t.plots]))).all() if t.plots else []
    plot_tr = {p.id: p.treatment_id for p in t.plots}
    agg: dict[tuple[str, str], list[float]] = {}
    for o in obs:
        agg.setdefault((str(plot_tr[o.plot_id]), o.metric), []).append(o.value)
    control = next((tr for tr in t.treatments if tr.is_control), None)
    results = []
    for (tid, metric), vals in sorted(agg.items()):
        mean = sum(vals) / len(vals)
        ctrl_vals = agg.get((str(control.id), metric)) if control else None
        ctrl = sum(ctrl_vals) / len(ctrl_vals) if ctrl_vals else None
        results.append({"treatment_id": tid, "metric": metric, "n": len(vals), "mean": round(mean, 4),
                        "vs_control_pct": round((mean - ctrl) / ctrl * 100, 2) if ctrl else None})
    return {"id": str(t.id), "field_id": str(t.field_id), "name": t.name, "objective": t.objective, "status": t.status,
            "start_date": t.start_date.isoformat() if t.start_date else None,
            "treatments": [{"id": str(tr.id), "name": tr.name, "description": tr.description, "is_control": tr.is_control} for tr in t.treatments],
            "plots": plots,
            "observations": [{"id": str(o.id), "plot_id": str(o.plot_id), "observed_on": o.observed_on.isoformat(), "metric": o.metric, "value": o.value, "notes": o.notes} for o in obs],
            "results": results}


@router.get("/trials")
def list_trials(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None):
    stmt = select(Trial).where(Trial.org_id == ctx.org.id).order_by(Trial.created_at.desc())
    if field_id:
        stmt = stmt.where(Trial.field_id == field_id)
    return [{"id": str(t.id), "field_id": str(t.field_id), "name": t.name, "status": t.status, "treatments": len(t.treatments), "plots": len(t.plots)}
            for t in ctx.db.scalars(stmt)]


@router.post("/trials", status_code=201)
def create_trial(body: TrialIn, ctx: OrgContext = Depends(require(Perm.trials_write))):
    get_owned(ctx.db, Field, body.field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "trials", user=ctx.user)
    t = Trial(org_id=ctx.org.id, **body.model_dump())
    ctx.db.add(t)
    ctx.db.commit()
    return trial_out(t, ctx)


@router.get("/trials/{trial_id}")
def get_trial(trial_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    return trial_out(get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial"), ctx)


@router.patch("/trials/{trial_id}")
def update_trial(trial_id: uuid.UUID, body: TrialIn, ctx: OrgContext = Depends(require(Perm.trials_write))):
    t = get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial")
    for k in ("name", "objective", "status", "start_date"):
        setattr(t, k, getattr(body, k))
    ctx.db.commit()
    return trial_out(t, ctx)


@router.delete("/trials/{trial_id}", status_code=204)
def delete_trial(trial_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.trials_write))):
    ctx.db.delete(get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial"))
    ctx.db.commit()


@router.post("/trials/{trial_id}/treatments", status_code=201)
def add_treatment(trial_id: uuid.UUID, body: TreatmentIn, ctx: OrgContext = Depends(require(Perm.trials_write))):
    t = get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial")
    if body.is_control:
        for tr in t.treatments:
            tr.is_control = False
    ctx.db.add(TrialTreatment(org_id=ctx.org.id, trial_id=t.id, **body.model_dump()))
    ctx.db.commit()
    ctx.db.refresh(t)
    return trial_out(t, ctx)


@router.post("/trials/{trial_id}/plots", status_code=201)
def add_plot(trial_id: uuid.UUID, body: PlotIn, ctx: OrgContext = Depends(require(Perm.trials_write))):
    t = get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial")
    tr = get_owned(ctx.db, TrialTreatment, body.treatment_id, ctx.org.id, "Treatment")
    if tr.trial_id != t.id:
        raise BadRequest("Treatment belongs to another trial")
    try:
        mp = geo.to_multipolygon(body.geometry)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    if len(mp.geoms) != 1:
        raise BadRequest("Plot must be a single polygon")
    field = ctx.db.get(Field, t.field_id)
    if not geo.from_db(field.geom).buffer(1e-5).contains(mp.geoms[0]):
        raise BadRequest("Plot must lie inside the trial field")
    ctx.db.add(TrialPlot(org_id=ctx.org.id, trial_id=t.id, treatment_id=tr.id, label=body.label,
                         geom=geo.to_db(mp.geoms[0]), area_ha=round(geo.area_ha(mp), 4)))
    ctx.db.commit()
    ctx.db.refresh(t)
    return trial_out(t, ctx)


@router.post("/trials/{trial_id}/observations", status_code=201)
def add_observation(trial_id: uuid.UUID, body: TrialObservationIn, ctx: OrgContext = Depends(require(Perm.trials_write))):
    t = get_owned(ctx.db, Trial, trial_id, ctx.org.id, "Trial")
    plot = get_owned(ctx.db, TrialPlot, body.plot_id, ctx.org.id, "Plot")
    if plot.trial_id != t.id:
        raise BadRequest("Plot belongs to another trial")
    ctx.db.add(TrialObservation(org_id=ctx.org.id, **body.model_dump()))
    ctx.db.commit()
    return trial_out(t, ctx)
