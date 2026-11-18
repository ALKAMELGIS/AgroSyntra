import csv
import io
import json
import re
import uuid
from datetime import UTC, date, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import func, select

from app.api.deps import OrgContext, get_owned, require
from app.core.errors import BadRequest, Conflict, NotFound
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
    VegetationZonesIn,
    ZoneEditIn,
    ZoneMapIn,
)
from app.services import billing, credits, exports, geo, indices, jobs, sampling, sentinel, storage, zone_edges, zone_edit, zoning
from app.services.audit import audit

router = APIRouter(tags=["precision agriculture"])


# ================================================================== zone maps
CLASS_NAMES = {
    2: ["Low", "High"],
    3: ["Low", "Medium", "High"],
    4: ["Very low", "Low", "High", "Very high"],
    5: ["Very low", "Low", "Medium", "High", "Very high"],
    6: ["Very low", "Low", "Below average", "Above average", "High", "Very high"],
    7: ["Very low", "Low", "Below average", "Average", "Above average", "High", "Very high"],
}


def class_names_of(zm: ZoneMap) -> list[str]:
    if zm.class_names and len(zm.class_names) == zm.n_zones:
        return zm.class_names
    return CLASS_NAMES.get(zm.n_zones, [f"Zone {i}" for i in range(1, zm.n_zones + 1)])


def zone_map_out(zm: ZoneMap, with_geometry: bool = True, field: Field | None = None) -> dict:
    total = sum(z.area_ha for z in zm.zones) or 0.0
    wmean = sum((z.mean_value or 0) * z.area_ha for z in zm.zones if z.mean_value is not None) / max(sum(z.area_ha for z in zm.zones if z.mean_value is not None), 1e-9)
    names = class_names_of(zm) if zm.source != "sampling" else None

    def zrow(z: Zone) -> dict:
        d = {
            "id": str(z.id),
            "zone_class": z.zone_class,
            "area_ha": z.area_ha,
            "mean_value": z.mean_value,
            "homogeneity_pct": z.homogeneity_pct,
            "stable_pct": z.stable_pct,
            "pct": round(100 * z.area_ha / total, 1) if total else None,
            "rel_pct": round((z.mean_value / wmean - 1) * 100, 1) if z.mean_value is not None and wmean else None,
        }
        if names and 1 <= z.zone_class <= len(names):
            d["name"] = names[z.zone_class - 1]
        return d

    d = {
        "id": str(zm.id),
        "field_id": str(zm.field_id),
        "name": zm.name,
        "source": zm.source,
        "method": zm.method,
        "n_zones": zm.n_zones,
        "scenes": zm.scenes,
        "corners": zm.corners,
        "created_at": zm.created_at.isoformat(),
        "image_url": f"/api/v1/zone-maps/{zm.id}/image.png" if zm.image_key else None,
        # pixel grid of zones / stable parts / seasons; an edited version's zones no longer match it
        "grid_url": f"/api/v1/zone-maps/{zm.id}/grid" if zm.image_key and (zm.stats or {}).get("grid") and not zm.parent_id else None,
        "params": zm.params or {},
        "stats": zm.stats or {},
        "algorithm_version": zm.algorithm_version,
        "class_names": names,
        "parent_id": str(zm.parent_id) if zm.parent_id else None,
        "version": zm.version,
        "total_area_ha": round(total, 4),
        "zones": [zrow(z) for z in sorted(zm.zones, key=lambda z: (z.zone_class, -z.area_ha))],
    }
    if field is not None:
        d["stale"] = bool(field.geom_updated_at and zm.created_at < field.geom_updated_at)
    if zm.source == "sampling" and zm.zones:
        areas = [z.area_ha for z in zm.zones]
        d["stats"] = {**d["stats"], "count": len(zm.zones), "avg_ha": round(sum(areas) / len(areas), 2), "min_ha": round(min(areas), 2), "max_ha": round(max(areas), 2)}
    if with_geometry:
        d["geojson"] = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": geo.geojson_of(z.geom),
                    "properties": {
                        k: v
                        for k, v in {
                            "zone_id": r["id"],
                            "zone": z.zone_class,
                            "area_ha": z.area_ha,
                            "pct": r["pct"],
                            "mean_value": z.mean_value,
                            "rel_pct": r["rel_pct"],
                            "name": r.get("name"),
                            "homogeneity_pct": z.homogeneity_pct,
                            "stable_pct": z.stable_pct,
                        }.items()
                        if v is not None
                    },
                }
                for z in zm.zones
                for r in [zrow(z)]
            ],
        }
    return d


def _queue(ctx: OrgContext, bg: BackgroundTasks, f: Field, kind: str, params: dict, action: str = "productivity_zones") -> Job:
    txn = credits.charge(ctx.db, ctx.org.id, action, user_id=ctx.user.id, reference=f"field:{f.id}", platform=ctx.platform)
    job = Job(org_id=ctx.org.id, kind=kind, created_by=ctx.user.id, credit_txn_id=txn.id if txn else None, params={**params, "field_id": str(f.id)})
    ctx.db.add(job)
    ctx.db.commit()
    bg.add_task(jobs.run, job.id)
    return job


@router.post("/fields/{field_id}/zone-maps", response_model=JobOut, status_code=202)
def create_zone_map(field_id: uuid.UUID, body: ZoneMapIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Multi-season productivity zones (background job). `scene_ids` re-runs the analysis on exactly the scenes the
    user kept in the image gallery."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "zones", user=ctx.user)
    return _queue(ctx, bg, f, "zones", body.model_dump(mode="json"))


@router.post("/fields/{field_id}/vegetation-zones", response_model=JobOut, status_code=202)
def create_vegetation_zones(field_id: uuid.UUID, body: VegetationZonesIn, bg: BackgroundTasks, ctx: OrgContext = Depends(require(Perm.analysis_run))):
    """Zones from a single clear scene (in-season crop status). Stored with source="vegetation"."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "zones", user=ctx.user)
    billing.require_feature(ctx.db, ctx.org.id, indices.feature_for(body.index), user=ctx.user)
    return _queue(ctx, bg, f, "vegetation_zones", body.model_dump(mode="json"))


@router.get("/fields/{field_id}/zone-candidates")
def zone_candidates(
    field_id: uuid.UUID,
    ctx: OrgContext = Depends(require(Perm.fields_read)),
    years: int = Query(default=4, ge=1, le=8),
    max_cloud: float = Query(default=30, ge=0, le=100),
    month_start: int | None = Query(default=None, ge=1, le=12),
    month_end: int | None = Query(default=None, ge=1, le=12),
    use_crop_seasons: bool = True,
):
    """Catalogue scenes inside each season window (no pixels read, free) — the image gallery's choices."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    g = geo.from_db(f.geom)
    months = (month_start, month_end) if month_start and month_end else None
    windows = zoning.season_windows(g.centroid.y, years, date.today(), months, jobs.crop_windows(ctx.db, f.id) if use_crop_seasons else None)
    out = []
    for i, (s, e) in enumerate(windows):
        for sc in sentinel.search_scenes(g, s, e, max_cloud=max_cloud, limit=40):
            out.append({k: sc.get(k) for k in ("id", "date", "cloud_cover", "mgrs_tile", "thumbnail")} | {"season": i})
    return {"windows": [{"start": s.isoformat(), "end": e.isoformat()} for s, e in windows], "scenes": out}


@router.post("/fields/{field_id}/zone-maps/import", status_code=201)
async def import_zone_map(
    field_id: uuid.UUID, file: UploadFile = File(...), attribute: str | None = Form(default=None), name: str = Form(default="Imported zones"), ctx: OrgContext = Depends(require(Perm.prescriptions_write))
):
    """Custom GIS layer (GeoJSON / zipped Shapefile) → zone map clipped to the field, as a gap/overlap-free coverage.
    Classes come from `attribute` (numbers are ranked, text values become categories) or one class per feature."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    data = await file.read()
    try:
        feats = geo.parse_upload(file.filename or "", data)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    if attribute:
        vals = [(ft.get("properties") or {}).get(attribute) for ft in feats]
        if any(v is None for v in vals):
            raise BadRequest(f"Attribute '{attribute}' is missing on some features")
        try:
            keys = sorted({float(v) for v in vals})
            cls_of = {k: i + 1 for i, k in enumerate(keys)}
            classes = [cls_of[float(v)] for v in vals]
            names = [f"{k:g}" for k in keys]
        except (TypeError, ValueError):
            keys_s = sorted({str(v) for v in vals})
            cls_s = {k: i + 1 for i, k in enumerate(keys_s)}
            classes = [cls_s[str(v)] for v in vals]
            names = keys_s
    else:
        classes = list(range(1, len(feats) + 1))
        names = [ft["name"] for ft in feats]
    n = max(classes) if classes else 0
    if not 1 <= n <= 50:
        raise BadRequest("The layer must define between 1 and 50 zone classes")
    rows = zone_edit.apply([], "replace", n_zones=n, field_geom=geo.from_db(f.geom), features=[{"geometry": ft["geometry"], "zone_class": c} for ft, c in zip(feats, classes, strict=True)])
    if not rows:
        raise BadRequest("No part of the layer overlaps this field")
    zm = ZoneMap(
        org_id=ctx.org.id,
        field_id=f.id,
        name=name[:200],
        source="custom",
        method="import",
        n_zones=n,
        scenes=[],
        params={"file": file.filename, "attribute": attribute},
        stats={},
        class_names=names if n <= 7 else None,
        algorithm_version=zoning.ALGORITHM_VERSION,
    )
    ctx.db.add(zm)
    ctx.db.flush()
    for r in rows:
        ctx.db.add(Zone(org_id=ctx.org.id, zone_map_id=zm.id, zone_class=r["zone_class"], geom=geo.to_db(r["geom"]), area_ha=r["area_ha"]))
    ctx.db.commit()
    ctx.db.refresh(zm)
    return zone_map_out(zm, field=f)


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
        zm = ZoneMap(
            org_id=ctx.org.id,
            field_id=f.id,
            name=body.name,
            source="sampling",
            method=f"vra:{src.id}",
            n_zones=src.n_zones,
            scenes=src.scenes,
            corners=src.corners,
            image_key=src.image_key,
            params={"source_zone_map_id": str(src.id)},
            stats={},
            algorithm_version=src.algorithm_version,
        )
        ctx.db.add(zm)
        ctx.db.flush()
        for z in src.zones:
            ctx.db.add(Zone(org_id=ctx.org.id, zone_map_id=zm.id, zone_class=z.zone_class, geom=z.geom, area_ha=z.area_ha, mean_value=z.mean_value, homogeneity_pct=None))
        ctx.db.commit()
        ctx.db.refresh(zm)
        return zone_map_out(zm, field=f)

    job = _queue(ctx, bg, f, "sampling_zones", body.model_dump(mode="json"))
    return JobOut.model_validate(job).model_dump(mode="json") | {"async": True}


@router.get("/fields/{field_id}/zone-maps")
def list_zone_maps(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    rows = ctx.db.scalars(select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == field_id).order_by(ZoneMap.created_at.desc()))
    return [zone_map_out(z, with_geometry=False, field=f) for z in rows]


@router.get("/zone-maps/{zm_id}")
def get_zone_map(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    return zone_map_out(zm, field=ctx.db.get(Field, zm.field_id))


@router.get("/zone-maps/{zm_id}/image.png")
def zone_map_image(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    if not zm.image_key:
        raise BadRequest("No image")
    return Response(storage.get(zm.image_key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/zone-maps/{zm_id}/grid")
def zone_map_grid(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Where each zone, stable part and season's zone lies, pixel by pixel over the map's corners (see zoning.zone_grid)."""
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    if not zm.image_key or zm.parent_id or not (zm.stats or {}).get("grid"):
        raise NotFound("This map has no pixel grid; rebuild it to see stable parts and seasons on the map")
    key = jobs.zone_grid_key(zm.image_key)
    if not storage.exists(key):
        raise NotFound("Grid not found")
    return Response(storage.get(key), media_type="application/json", headers={"Content-Encoding": "gzip", "Cache-Control": "private, max-age=86400"})


@router.get("/zone-maps/{zm_id}/edges")
def zone_map_edges(zm_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Where zones of different classes meet, grouped by how many classes apart they are (see zone_edges)."""
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    out = zone_edges.cached(f"{zm.id}:{zm.version}", lambda: [(z.zone_class, geo.from_db(z.geom)) for z in zm.zones])
    return Response(json.dumps(out, separators=(",", ":")), media_type="application/json", headers={"Cache-Control": "private, max-age=3600"})


def _rows(zm: ZoneMap) -> list[dict]:
    return [
        {"id": str(z.id), "zone_class": z.zone_class, "geom": geo.from_db(z.geom), "area_ha": z.area_ha, "mean_value": z.mean_value, "homogeneity_pct": z.homogeneity_pct, "stable_pct": z.stable_pct}
        for z in zm.zones
    ]


@router.post("/zone-maps/{zm_id}/edit", status_code=201)
def edit_zone_map(zm_id: uuid.UUID, body: ZoneEditIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    """Merge / split / reclassify / replace zones → a new version (parent_id = this map). `rename` edits in place."""
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    field = ctx.db.get(Field, zm.field_id)
    if body.op == "rename":
        if body.name:
            zm.name = body.name
        if body.class_names is not None:
            if len(body.class_names) != zm.n_zones or any(not n.strip() for n in body.class_names):
                raise BadRequest("class_names needs one non-empty name per class")
            zm.class_names = [n.strip()[:40] for n in body.class_names]
        ctx.db.commit()
        return zone_map_out(zm, field=field)
    rows = zone_edit.apply(
        _rows(zm), body.op, n_zones=zm.n_zones, field_geom=geo.from_db(field.geom), zone_ids=[str(i) for i in body.zone_ids], zone_class=body.zone_class, line=body.line, features=body.features
    )
    root = zm.name.split(" · v")[0]
    new = ZoneMap(
        org_id=ctx.org.id,
        field_id=zm.field_id,
        name=body.name or f"{root} · v{zm.version + 1}",
        source=zm.source,
        method=zm.method,
        n_zones=zm.n_zones,
        scenes=zm.scenes,
        corners=zm.corners,
        image_key=zm.image_key,
        params={**(zm.params or {}), "edit": {"op": body.op, "from": str(zm.id)}},
        stats=zm.stats or {},
        algorithm_version=zm.algorithm_version,
        class_names=zm.class_names,
        parent_id=zm.id,
        version=zm.version + 1,
    )
    ctx.db.add(new)
    ctx.db.flush()
    for r in rows:
        ctx.db.add(
            Zone(
                org_id=ctx.org.id,
                zone_map_id=new.id,
                zone_class=r["zone_class"],
                geom=geo.to_db(r["geom"]),
                area_ha=r["area_ha"],
                mean_value=r.get("mean_value"),
                homogeneity_pct=r.get("homogeneity_pct"),
                stable_pct=r.get("stable_pct"),
            )
        )
    audit(ctx.db, "zone_map.edited", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="zone_map", target_id=new.id, data={"op": body.op, "from": str(zm.id)})
    ctx.db.commit()
    ctx.db.refresh(new)
    return zone_map_out(new, field=field)


@router.get("/zone-maps/{a_id}/compare/{b_id}")
def compare_zone_maps(a_id: uuid.UUID, b_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    a = get_owned(ctx.db, ZoneMap, a_id, ctx.org.id, "Zone map")
    b = get_owned(ctx.db, ZoneMap, b_id, ctx.org.id, "Zone map")
    if a.field_id != b.field_id:
        raise BadRequest("Both zone maps must belong to the same field")
    return zone_edit.compare(_rows(a), _rows(b))


@router.get("/zone-maps/{zm_id}/export")
def export_zone_map(zm_id: uuid.UUID, format: str = Query(default="geojson", pattern="^(geojson|csv|shp)$"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    out = zone_map_out(zm)
    base = f"{zm.source}-{zm.id}"
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["zone", "name", "area_ha", "pct", "mean_value", "rel_pct", "stable_pct", "homogeneity_pct"])
        for z in out["zones"]:
            w.writerow([z["zone_class"], z.get("name", ""), z["area_ha"], z["pct"], z["mean_value"], z["rel_pct"], z["stable_pct"], z["homogeneity_pct"]])
        return Response(buf.getvalue().encode("utf-8-sig"), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{base}.csv"'})
    if format == "shp":
        parts = [{"zone_class": r["zone_class"], "geom": r["geom"], "area_ha": r["area_ha"], "role": "zone"} for r in _rows(zm)]
        data = exports.shapefile_zip(parts, [], zm.name)
        return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{base}.zip"'})
    return Response(json.dumps(out["geojson"]), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="{base}.geojson"'})


@router.delete("/zone-maps/{zm_id}", status_code=204)
def delete_zone_map(zm_id: uuid.UUID, force: bool = False, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    zm = get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
    n_rx = ctx.db.scalar(select(func.count(Prescription.id)).where(Prescription.zone_map_id == zm.id))
    if n_rx and not force:
        raise Conflict(f"{n_rx} prescription map(s) are built on this zone map and would be deleted too")
    key = zm.image_key
    ctx.db.delete(zm)
    ctx.db.flush()
    # versions and "match VRA" sampling maps share the PNG: delete the file only when nothing else points at it
    if key and not ctx.db.scalar(select(func.count(ZoneMap.id)).where(ZoneMap.image_key == key)):
        storage.delete(key)
    ctx.db.commit()


# ================================================================== prescriptions
def _zones_of(zm: ZoneMap) -> list[dict]:
    return [{"zone_class": z.zone_class, "area_ha": z.area_ha, "geom": geo.from_db(z.geom)} for z in zm.zones]


def rx_out(p: Prescription) -> dict:
    return {
        "id": str(p.id),
        "field_id": str(p.field_id),
        "zone_map_id": str(p.zone_map_id),
        "name": p.name,
        "kind": p.kind,
        "products": p.products,
        "summary": p.summary,
        "application_date": p.application_date.isoformat() if p.application_date else None,
        "created_at": p.created_at.isoformat(),
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
        "trial": p.trial_config,
        "trial_geojson": p.trial_geojson,
        "zone_notes": p.zone_notes or {},
        "notes": p.notes or "",
    }


def _trial_fields(body_trial, field_geom) -> tuple[dict | None, dict | None]:
    if not body_trial or not body_trial.enabled:
        return None, None
    try:
        fc = geo.generate_trial_strips(field_geom, body_trial.direction_deg, body_trial.orientation, body_trial.n_strips, body_trial.control_width_m)
    except geo.GeometryError as e:
        raise BadRequest(str(e)) from e
    return body_trial.model_dump(), fc


def _summary(zm: ZoneMap, field: Field, products: list[dict], trial_fc: dict | None) -> dict:
    return exports.prescription_summary(_zones_of(zm), products, field_area=field.area_ha, trial_fc=trial_fc)


def _apply_body(p: Prescription, body: PrescriptionIn, zm: ZoneMap, field: Field) -> None:
    classes = {str(z.zone_class) for z in zm.zones}
    products = []
    for pr in body.products:
        d = pr.model_dump()
        d["rates"] = {k: v for k, v in d["rates"].items() if k in classes}
        for c in classes:  # every class gets an explicit rate so exports never depend on a fallback
            d["rates"].setdefault(c, d["standard_rate"])
        products.append(d)
    p.zone_map_id, p.name, p.kind, p.application_date = zm.id, body.name, body.kind, body.application_date
    p.products = products
    p.zone_notes = {k: v[:500] for k, v in body.zone_notes.items() if k in classes and v.strip()}
    p.notes = body.notes
    p.trial_config, p.trial_geojson = _trial_fields(body.trial, geo.from_db(field.geom))
    p.summary = _summary(zm, field, products, p.trial_geojson)


@router.post("/fields/{field_id}/prescriptions", status_code=201)
def create_prescription(field_id: uuid.UUID, body: PrescriptionIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    billing.require_feature(ctx.db, ctx.org.id, "prescriptions", user=ctx.user)
    zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
    if zm.field_id != f.id:
        raise BadRequest("Zone map belongs to another field")
    p = Prescription(org_id=ctx.org.id, field_id=f.id)
    _apply_body(p, body, zm, f)
    ctx.db.add(p)
    ctx.db.commit()
    return rx_out(p)


@router.post("/prescriptions/preview")
def preview_prescription(body: PrescriptionIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Server-side totals + validation for the editor while the user types (nothing is saved)."""
    zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
    field = ctx.db.get(Field, zm.field_id)
    p = Prescription(org_id=ctx.org.id, field_id=field.id)
    _apply_body(p, body, zm, field)
    return {"summary": p.summary, "trial_geojson": p.trial_geojson}


@router.put("/prescriptions/{rx_id}")
def update_prescription(rx_id: uuid.UUID, body: PrescriptionIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = get_owned(ctx.db, ZoneMap, body.zone_map_id, ctx.org.id, "Zone map")
    if zm.field_id != p.field_id:
        raise BadRequest("Zone map belongs to another field")
    _apply_body(p, body, zm, get_owned(ctx.db, Field, p.field_id, ctx.org.id, "Field"))
    ctx.db.commit()
    return rx_out(p)


@router.get("/fields/{field_id}/prescriptions")
def list_prescriptions(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    return [rx_out(p) for p in ctx.db.scalars(select(Prescription).where(Prescription.org_id == ctx.org.id, Prescription.field_id == field_id).order_by(Prescription.created_at.desc()))]


def _parts(p: Prescription, zm: ZoneMap) -> list[dict]:
    return exports.task_features(_zones_of(zm), p.trial_geojson)


@router.get("/prescriptions/{rx_id}")
def get_prescription(rx_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = ctx.db.get(ZoneMap, p.zone_map_id)
    return {**rx_out(p), "geojson": json.loads(exports.geojson(_parts(p, zm), p.products))}


EXPORTS = {"shp": ("application/zip", "zip"), "geojson": ("application/geo+json", "geojson"), "csv": ("text/csv", "csv"), "tif": ("image/tiff", "tif"), "isoxml": ("application/zip", "zip")}


def _isoxml_bytes(ctx: OrgContext, p: Prescription, field: Field, parts, mode: str, cell_m: float) -> bytes:
    from app.models import Farm
    from app.services import isoxml

    farm = ctx.db.get(Farm, field.farm_id) if field.farm_id else None
    try:
        return isoxml.task_zip(
            parts,
            p.products,
            task_name=p.name,
            field_name=field.name,
            field_geom=geo.from_db(field.geom),
            field_area_ha=field.area_ha,
            farm_name=farm.name if farm else "",
            customer=ctx.org.name,
            mode=mode,
            cell_m=cell_m,
        )
    except isoxml.IsoxmlError as e:
        raise BadRequest(str(e)) from e


@router.get("/prescriptions/{rx_id}/destinations")
def rx_destinations(rx_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Connected machine-data platforms this prescription can be sent to, and what was sent already."""
    from app.models import FleetConnection
    from app.services.fleet.providers import REGISTRY
    from app.services.fleet.secrets import unseal

    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    out = []
    for c in ctx.db.scalars(select(FleetConnection).where(FleetConnection.org_id == ctx.org.id).order_by(FleetConnection.name)):
        cls = REGISTRY.get(c.provider)
        if cls is None or not cls.can_send_files:
            continue
        out.append({"id": str(c.id), "name": c.name, "provider": c.provider, "provider_label": cls.label, "ready": c.status != "disabled" and bool(unseal(c.secret_enc).get("access_token"))})
    return {"destinations": out, "deliveries": list(reversed(p.deliveries or []))}


class RxSend(BaseModel):
    connection_id: uuid.UUID
    mode: str = PField(default="grid", pattern="^(grid|zones)$")
    resolution_m: float = PField(default=5, ge=1, le=30)


@router.post("/prescriptions/{rx_id}/send")
def send_prescription(rx_id: uuid.UUID, body: RxSend, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    """Send the prescription as ISOXML to a connected platform (John Deere Operations Center → the machines' displays)."""
    from app.models import FleetConnection
    from app.services import isoxml
    from app.services.fleet.base import AuthRequired, ConnectorError
    from app.services.fleet.secrets import seal, unseal
    from app.services.fleet.service import connector_for

    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    conn = get_owned(ctx.db, FleetConnection, body.connection_id, ctx.org.id, "Connection")
    zm = ctx.db.get(ZoneMap, p.zone_map_id)
    field = ctx.db.get(Field, p.field_id)
    summary = _summary(zm, field, p.products, p.trial_geojson)
    if summary["errors"]:
        raise HTTPException(status_code=422, detail={"code": "invalid_prescription", "message": "This prescription is not valid for export", "errors": summary["errors"]})
    try:
        isoxml.check_products(p.products)
        c = connector_for(conn)
    except (isoxml.IsoxmlError, ConnectorError) as e:
        raise BadRequest(str(e)) from e
    if not c.can_send_files:
        raise BadRequest(f"{c.label} can't receive prescriptions")
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", f"{field.name}_{p.name}").strip("_")[:60] or "prescription"
    name = f"{safe}_ISOXML.zip"
    with credits.metered(ctx.db, ctx.org.id, "prescription_export", user_id=ctx.user.id, reference=f"rx:{p.id}:send:{conn.id}", platform=ctx.platform):
        data = _isoxml_bytes(ctx, p, field, _parts(p, zm), body.mode, body.resolution_m)
        try:
            file_id = c.send_file(name, data)
        except AuthRequired as e:
            conn.status, conn.last_error = "needs_auth", str(e)
            ctx.db.commit()
            raise BadRequest(str(e)) from e
        except ConnectorError as e:
            raise BadRequest(str(e)) from e
    if c.secrets != unseal(conn.secret_enc):
        conn.secret_enc = seal(c.secrets)
    rec = {
        "at": datetime.now(UTC).isoformat(),
        "connection_id": str(conn.id),
        "connection": conn.name,
        "provider": conn.provider,
        "mode": body.mode,
        "file_id": file_id,
        "file_name": name,
        "by": ctx.user.full_name or ctx.user.email,
    }
    p.deliveries = [*(p.deliveries or []), rec][-50:]
    ctx.db.commit()
    return rec


@router.get("/prescriptions/{rx_id}/export")
def export_prescription(
    rx_id: uuid.UUID,
    format: str = Query(default="shp", pattern="^(shp|geojson|csv|tif|isoxml)$"),
    resolution_m: float = Query(default=5, ge=1, le=30),
    ctx: OrgContext = Depends(require(Perm.prescriptions_write)),
    isoxml_mode: str = Query(default="grid", pattern="^(grid|zones)$"),
):
    p = get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription")
    zm = ctx.db.get(ZoneMap, p.zone_map_id)
    field = ctx.db.get(Field, p.field_id)
    summary = _summary(zm, field, p.products, p.trial_geojson)  # re-validated at export time, never trusted from storage
    if summary["errors"]:
        raise HTTPException(status_code=422, detail={"code": "invalid_prescription", "message": "This prescription is not valid for export", "errors": summary["errors"]})
    parts = _parts(p, zm)
    mt, ext = EXPORTS[format]
    if format == "isoxml":
        from app.services import isoxml

        try:
            isoxml.check_products(p.products)  # before charging credits
        except isoxml.IsoxmlError as e:
            raise BadRequest(str(e)) from e
    with credits.metered(ctx.db, ctx.org.id, "prescription_export", user_id=ctx.user.id, reference=f"rx:{p.id}:{format}", platform=ctx.platform):
        if format == "geojson":
            data = exports.geojson(parts, p.products)
        elif format == "csv":
            data = exports.csv_bytes(parts, p.products)
        elif format == "tif":
            try:
                data = exports.geotiff(parts, p.products, resolution_m)
            except ValueError as e:
                raise BadRequest(str(e)) from e
        elif format == "isoxml":
            data = _isoxml_bytes(ctx, p, field, parts, isoxml_mode, resolution_m)
        else:
            data = exports.shapefile_zip(parts, p.products, p.name)
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", p.name).strip("_")[:40] or "prescription"
    if format == "isoxml":
        safe = f"{safe}_ISOXML"
    return Response(data, media_type=mt, headers={"Content-Disposition": f'attachment; filename="{safe}.{ext}"'})


@router.delete("/prescriptions/{rx_id}", status_code=204)
def delete_prescription(rx_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    ctx.db.delete(get_owned(ctx.db, Prescription, rx_id, ctx.org.id, "Prescription"))
    ctx.db.commit()


# ================================================================== soil sampling
def point_out(pt: SamplePoint) -> dict:
    g = geo.from_db(pt.geom)
    c = geo.from_db(pt.collected_geom) if pt.collected_geom is not None else None
    return {
        "id": str(pt.id),
        "number": pt.number,
        "zone_class": pt.zone_class,
        "lon": g.x,
        "lat": g.y,
        "status": pt.status,
        "collected_at": pt.collected_at.isoformat() if pt.collected_at else None,
        "collected_lon": c.x if c else None,
        "collected_lat": c.y if c else None,
        "depth_cm": pt.depth_cm,
        "results": pt.results,
    }


def plan_out(p: SamplingPlan, with_points: bool = True) -> dict:
    d = {
        "id": str(p.id),
        "field_id": str(p.field_id),
        "zone_map_id": str(p.zone_map_id) if p.zone_map_id else None,
        "name": p.name,
        "strategy": p.strategy,
        "params": p.params,
        "status": p.status,
        "created_at": p.created_at.isoformat(),
        "point_count": len(p.points),
        "collected": sum(1 for x in p.points if x.status != "pending"),
    }
    if with_points:
        d["points"] = [point_out(x) for x in p.points]
        d["recommendations"] = sampling.recommendations([x.results for x in p.points if x.results])
        by_zone: dict[int, list] = {}
        for x in p.points:
            if x.zone_class is not None and x.results:
                by_zone.setdefault(x.zone_class, []).append(x.results)
        d["zone_averages"] = {
            str(z): {
                k: round(sum(r[k] for r in rs if isinstance(r.get(k), (int, float))) / max(1, sum(1 for r in rs if isinstance(r.get(k), (int, float)))), 3)
                for k in {k for r in rs for k, v in r.items() if isinstance(v, (int, float))}
            }
            for z, rs in by_zone.items()
        }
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
        plan = SamplingPlan(org_id=ctx.org.id, field_id=f.id, zone_map_id=body.zone_map_id if body.strategy == "zones" else None, name=body.name, strategy=body.strategy, params=params)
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
    return [plan_out(p, False) for p in ctx.db.scalars(select(SamplingPlan).where(SamplingPlan.org_id == ctx.org.id, SamplingPlan.field_id == field_id).order_by(SamplingPlan.created_at.desc()))]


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
    fc = {
        "type": "FeatureCollection",
        "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [p["lon"], p["lat"]]}, "properties": {"number": p["number"], "zone": p["zone_class"], **p["results"]}} for p in pts],
    }
    return Response(json.dumps(fc), media_type="application/geo+json", headers={"Content-Disposition": f'attachment; filename="sampling-{plan.id}.geojson"'})


@router.delete("/sampling-plans/{plan_id}", status_code=204)
def delete_plan(plan_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.sampling_write))):
    ctx.db.delete(get_owned(ctx.db, SamplingPlan, plan_id, ctx.org.id, "Sampling plan"))
    ctx.db.commit()


# ================================================================== trials
def trial_out(t: Trial, ctx: OrgContext) -> dict:
    plots = [{"id": str(p.id), "label": p.label, "treatment_id": str(p.treatment_id), "area_ha": p.area_ha, "geometry": geo.geojson_of(p.geom)} for p in t.plots]
    obs = ctx.db.scalars(select(TrialObservation).where(TrialObservation.org_id == ctx.org.id, TrialObservation.plot_id.in_([p.id for p in t.plots]))).all() if t.plots else []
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
        results.append({"treatment_id": tid, "metric": metric, "n": len(vals), "mean": round(mean, 4), "vs_control_pct": round((mean - ctrl) / ctrl * 100, 2) if ctrl else None})
    return {
        "id": str(t.id),
        "field_id": str(t.field_id),
        "name": t.name,
        "objective": t.objective,
        "status": t.status,
        "start_date": t.start_date.isoformat() if t.start_date else None,
        "treatments": [{"id": str(tr.id), "name": tr.name, "description": tr.description, "is_control": tr.is_control} for tr in t.treatments],
        "plots": plots,
        "observations": [{"id": str(o.id), "plot_id": str(o.plot_id), "observed_on": o.observed_on.isoformat(), "metric": o.metric, "value": o.value, "notes": o.notes} for o in obs],
        "results": results,
    }


@router.get("/trials")
def list_trials(ctx: OrgContext = Depends(require(Perm.fields_read)), field_id: uuid.UUID | None = None):
    stmt = select(Trial).where(Trial.org_id == ctx.org.id).order_by(Trial.created_at.desc())
    if field_id:
        stmt = stmt.where(Trial.field_id == field_id)
    return [{"id": str(t.id), "field_id": str(t.field_id), "name": t.name, "status": t.status, "treatments": len(t.treatments), "plots": len(t.plots)} for t in ctx.db.scalars(stmt)]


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
    ctx.db.add(TrialPlot(org_id=ctx.org.id, trial_id=t.id, treatment_id=tr.id, label=body.label, geom=geo.to_db(mp.geoms[0]), area_ha=round(geo.area_ha(mp), 4)))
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
