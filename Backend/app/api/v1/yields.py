"""Yield maps: upload yield-monitor files, clean them, report yield by zone / rate / strip trial."""

import uuid
from datetime import date

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import select

from app.api.deps import OrgContext, get_owned, require
from app.core.config import get_settings
from app.core.errors import BadRequest
from app.core.permissions import Perm
from app.models import Field, FieldSeason, Prescription, Season, YieldMap, ZoneMap
from app.services import geo, storage, yield_store
from app.services import yield_maps as ym
from app.services.audit import audit

router = APIRouter(tags=["yield"])


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > max(get_settings().max_upload_mb, 50) * 1024 * 1024:
        raise BadRequest("File too large")
    if not data:
        raise BadRequest("Empty file")
    return data


def _out(y: YieldMap) -> dict:
    return {
        "id": str(y.id),
        "field_id": str(y.field_id),
        "season_id": str(y.season_id) if y.season_id else None,
        "prescription_id": str(y.prescription_id) if y.prescription_id else None,
        "name": y.name,
        "crop": y.crop,
        "harvested_on": y.harvested_on.isoformat() if y.harvested_on else None,
        "source_file": y.source_file,
        "yield_column": y.yield_column,
        "unit": y.unit,
        "stats": y.stats,
        "range": y.value_range,
        "corners": y.corners,
        "created_at": y.created_at.isoformat(),
        "image_url": f"/api/v1/yield-maps/{y.id}/image.png" if y.image_key else None,
    }


@router.post("/fields/{field_id}/yield-maps/preview")
async def preview_yield_file(field_id: uuid.UUID, file: UploadFile = File(...), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Read the file and suggest the yield column, unit and speed column — nothing is stored."""
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    pts = ym.read_points(file.filename or "", await _read_upload(file))
    d = ym.describe(pts, geo.from_db(f.geom))
    if d["inside_pct"] < 5:
        d["warning"] = "Almost no points fall inside this field — is the file for another field?"
    return d


@router.post("/fields/{field_id}/yield-maps", status_code=201)
async def create_yield_map(
    field_id: uuid.UUID,
    file: UploadFile = File(...),
    yield_column: str = Form(...),
    unit: str = Form("t/ha", pattern="^(t/ha|kg/ha|bu/ac|t/ac)$"),
    speed_column: str | None = Form(None),
    name: str | None = Form(None),
    crop: str = Form(""),
    harvested_on: date | None = Form(None),
    season_id: uuid.UUID | None = Form(None),
    set_season_yield: str = Form("true"),  # multipart booleans arrive as text
    ctx: OrgContext = Depends(require(Perm.fields_write)),
):
    f = get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    if season_id:
        get_owned(ctx.db, Season, season_id, ctx.org.id, "Season")
    data = await _read_upload(file)
    pts = ym.read_points(file.filename or "", data)
    y, res = yield_store.save(
        ctx.db,
        ctx.org.id,
        f,
        pts,
        filename=file.filename or "",
        yield_column=yield_column,
        unit=unit,
        crop=crop,
        speed_column=speed_column,
        harvested_on=harvested_on,
        season_id=season_id,
        name=name,
        set_season_yield=set_season_yield.lower() not in ("false", "0", "no", ""),
    )
    audit(ctx.db, "yield_map.created", actor_id=ctx.user.id, org_id=ctx.org.id, target_type="yield_map", target_id=y.id, data={"points": res["stats"]["points_raw"], "mean_t_ha": res["stats"]["mean_t_ha"]})
    ctx.db.commit()
    return _out(y)


@router.get("/fields/{field_id}/yield-maps")
def list_yield_maps(field_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    get_owned(ctx.db, Field, field_id, ctx.org.id, "Field")
    rows = ctx.db.scalars(select(YieldMap).where(YieldMap.org_id == ctx.org.id, YieldMap.field_id == field_id).order_by(YieldMap.harvested_on.desc().nulls_last(), YieldMap.created_at.desc()))
    return [_out(y) for y in rows]


@router.get("/yield-maps/{ym_id}/image.png")
def yield_image(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    if not y.image_key:
        raise BadRequest("No image")
    return Response(storage.get(y.image_key), media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/yield-maps/{ym_id}/export.tif")
def yield_geotiff(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    grid, t, crs = ym.unpack_grid(storage.get(y.grid_key))
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in y.name)[:60] or "yield"
    return Response(ym.geotiff(grid, t, crs), media_type="image/tiff", headers={"Content-Disposition": f'attachment; filename="{safe}.tif"'})


@router.get("/yield-maps/{ym_id}/report")
def yield_report(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), zone_map_id: uuid.UUID | None = Query(default=None), prescription_id: uuid.UUID | None = Query(default=None)):
    """Yield by productivity zone (latest zone map unless given), by applied rate and trial strips of a prescription."""
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    grid, t, crs = ym.unpack_grid(storage.get(y.grid_key))
    rx = get_owned(ctx.db, Prescription, prescription_id, ctx.org.id, "Prescription") if prescription_id else None
    if rx and rx.field_id != y.field_id:
        raise BadRequest("Prescription belongs to another field")
    zm_id = zone_map_id or (rx.zone_map_id if rx else None)
    zm = (
        get_owned(ctx.db, ZoneMap, zm_id, ctx.org.id, "Zone map")
        if zm_id
        else ctx.db.scalar(select(ZoneMap).where(ZoneMap.org_id == ctx.org.id, ZoneMap.field_id == y.field_id).order_by(ZoneMap.created_at.desc()))
    )
    if zm and zm.field_id != y.field_id:
        raise BadRequest("Zone map belongs to another field")
    names = (zm.class_names or []) if zm else []
    zones = [{"zone_class": z.zone_class, "geom": geo.from_db(z.geom), "name": names[z.zone_class - 1] if len(names) >= z.zone_class else None} for z in (zm.zones if zm else [])]
    rep = ym.report(grid, t, crs, y.stats.get("mean_t_ha") or 0, zones, {"products": rx.products, "trial_geojson": rx.trial_geojson} if rx else None)
    fs = ctx.db.scalar(select(FieldSeason).where(FieldSeason.field_id == y.field_id, FieldSeason.season_id == y.season_id)) if y.season_id else None
    rep.update(
        {
            "yield_map": _out(y),
            "zone_map": {"id": str(zm.id), "name": zm.name, "n_zones": zm.n_zones} if zm else None,
            "prescription": {"id": str(rx.id), "name": rx.name, "kind": rx.kind} if rx else None,
            "expected_t_ha": fs.expected_yield_t_ha if fs else None,
        }
    )
    return rep


@router.get("/yield-maps/{ym_id}/classes")
def yield_classes(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The map in five yield classes (where and how much of each) and how the crop's harvest is carried (sacks, bales, crates, cartons)."""
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    grid, t, _ = ym.unpack_grid(storage.get(y.grid_key))
    crop = y.crop
    if not crop and y.season_id:
        fs = ctx.db.scalar(select(FieldSeason).where(FieldSeason.field_id == y.field_id, FieldSeason.season_id == y.season_id))
        crop = fs.crop if fs and fs.crop else ""
    return {**ym.yield_classes(grid, t), "crop": crop, "load": ym.load_kind(crop)}


@router.get("/yield-maps/{ym_id}/economics")
def yield_economics(
    ym_id: uuid.UUID, prescription_id: uuid.UUID, crop_price: float = Query(gt=0, le=1_000_000), product: int = Query(default=0, ge=0, le=7), ctx: OrgContext = Depends(require(Perm.fields_read))
):
    """Revenue, input cost and margin per zone for the applied prescription; rate response from the strip trial and next season's rates."""
    from app.services.rx_economics import economics

    rep = yield_report(ym_id, ctx, None, prescription_id)
    rx = ctx.db.get(Prescription, prescription_id)
    prods = rx.products or []
    if product >= len(prods):
        raise BadRequest("No such product in the prescription")
    out = economics(rep, prods[product], crop_price)
    out["products"] = [p.get("name", "") for p in prods]
    out["prescription"] = rep.get("prescription")
    return out


class NextRxIn(BaseModel):
    prescription_id: uuid.UUID
    crop_price: float = PField(gt=0, le=1_000_000)
    product: int = PField(default=0, ge=0, le=7)
    name: str | None = PField(default=None, max_length=200)
    trial: bool = True


@router.post("/yield-maps/{ym_id}/next-prescription", status_code=201)
def next_prescription(ym_id: uuid.UUID, body: NextRxIn, ctx: OrgContext = Depends(require(Perm.prescriptions_write))):
    """New prescription for next season: same zones and products, the analysed product at the advised rates, a strip trial to keep measuring."""
    from app.api.v1.precision import create_prescription
    from app.schemas.common import PrescriptionIn

    eco = yield_economics(ym_id, body.prescription_id, body.crop_price, body.product, ctx)
    old = ctx.db.get(Prescription, body.prescription_id)
    y = ctx.db.get(YieldMap, ym_id)
    prods = [dict(p) for p in old.products]
    target = prods[body.product]
    target["rates"] = {str(z["zone_class"]): z["advice"]["suggested_rate"] for z in eco["zones"]} | {
        k: v for k, v in (target.get("rates") or {}).items() if k not in {str(z["zone_class"]) for z in eco["zones"]}
    }
    unit = target.get("unit", "")
    notes = {}
    for z in eco["zones"]:
        a = z["advice"]
        delta = a["suggested_rate"] - z["rate"]
        change = f"{'+' if delta > 0 else ''}{delta:g} {unit}" if abs(delta) > 1e-9 else "unchanged"
        notes[str(z["zone_class"])] = f"{change} ({z['rate']:g} → {a['suggested_rate']:g}). {a['reason']}"[:500]
    trial = None
    if body.trial:
        tc = old.trial_config or {}
        trial = {
            "enabled": True,
            "direction_deg": tc.get("direction_deg", 0),
            "orientation": tc.get("orientation", "parallel"),
            "n_strips": tc.get("n_strips", 4),
            "control_width_m": tc.get("control_width_m", 30),
        }
    when = y.harvested_on.isoformat() if y and y.harvested_on else "the last harvest"
    payload = PrescriptionIn(
        zone_map_id=old.zone_map_id,
        name=(body.name or f"{old.name} · next season")[:200],
        kind=old.kind,
        products=prods,
        trial=trial,
        zone_notes=notes,
        notes=(
            f"Built from the yield of {when} and the trial of “{old.name}” at a crop price of {body.crop_price:g} "
            f"{eco['currency']}/t. Control strips keep the standard rate so the response can be measured again."
        )[:2000],
    )
    return create_prescription(old.field_id, payload, ctx)


def _applied_rx(db, y: YieldMap) -> tuple[Prescription | None, bool]:
    """The prescription applied in this yield map's season: the one saved with it, else the latest one dated before the harvest."""
    if y.prescription_id:
        return db.get(Prescription, y.prescription_id), True
    rxs = list(db.scalars(select(Prescription).where(Prescription.field_id == y.field_id).order_by(Prescription.created_at.desc())))
    if y.harvested_on:
        dated = [r for r in rxs if r.application_date and r.application_date <= y.harvested_on]
        if dated:
            return max(dated, key=lambda r: r.application_date), False
        rxs = [r for r in rxs if r.created_at.date() <= y.harvested_on]
    return (rxs[0] if rxs else None), False


@router.get("/analytics/vra")
def vra_results(ctx: OrgContext = Depends(require(Perm.fields_read)), prices: str = Query(default="", max_length=2000), season_id: uuid.UUID | None = None):
    """Variable-rate results across the farm: per harvested field, input planned vs a uniform rate, the strip-trial yield effect
    and — with crop prices (`prices=wheat:1250,alfalfa:900`) — what the variable rate earned."""
    from app.models import Field
    from app.services.rx_economics import economics

    price_of: dict[str, float] = {}
    for part in prices.split(","):
        k, _, v = part.partition(":")
        try:
            if k.strip() and float(v) > 0:
                price_of[k.strip().lower()] = float(v)
        except ValueError:
            continue
    q = select(YieldMap).where(YieldMap.org_id == ctx.org.id)
    if season_id:
        q = q.where(YieldMap.season_id == season_id)
    ymaps = list(ctx.db.scalars(q.order_by(YieldMap.harvested_on.desc().nulls_last(), YieldMap.created_at.desc()).limit(200)))
    fields = {f.id: f for f in ctx.db.scalars(select(Field).where(Field.org_id == ctx.org.id))}
    rows, saved, crops = [], {}, set()
    gain_total, gain_ha_area, trial_diffs = 0.0, 0.0, []
    for y in ymaps:
        f = fields.get(y.field_id)
        if f is None:
            continue
        rx, linked = _applied_rx(ctx.db, y)
        crop_key = (y.crop or "").lower()
        crops.add(y.crop or "")
        row = {
            "yield_map_id": str(y.id),
            "field_id": str(f.id),
            "field_name": f.name,
            "area_ha": f.area_ha,
            "crop": y.crop,
            "harvested_on": y.harvested_on.isoformat() if y.harvested_on else None,
            "mean_t_ha": (y.stats or {}).get("mean_t_ha"),
            "prescription": None,
            "inputs": [],
            "trial": None,
            "vra_gain": None,
            "vra_gain_ha": None,
            "advice": None,
        }
        if rx is not None:
            row["prescription"] = {"id": str(rx.id), "name": rx.name, "linked": linked}
            for pr in (rx.summary or {}).get("products") or []:
                item = {
                    "name": pr.get("name"),
                    "quantity_unit": pr.get("quantity_unit"),
                    "total": pr.get("total"),
                    "flat_total": pr.get("flat_rate_total"),
                    "difference_pct": pr.get("difference_pct"),
                    "saving": pr.get("saving"),
                    "currency": pr.get("currency"),
                }
                row["inputs"].append(item)
                if pr.get("difference") is not None:
                    s_ = saved.setdefault(
                        (pr.get("name"), pr.get("quantity_unit")), {"name": pr.get("name"), "quantity_unit": pr.get("quantity_unit"), "saved": 0.0, "money": 0.0, "currency": pr.get("currency")}
                    )
                    s_["saved"] += pr["difference"]
                    s_["money"] += pr.get("saving") or 0.0
            try:
                rep = yield_report(y.id, ctx, None, rx.id)
            except Exception:  # noqa: BLE001 - a broken zone map must not break the farm overview
                rep = None
            if rep and rep.get("trial"):
                t = rep["trial"]
                row["trial"] = {"diff_t_ha": t["diff_t_ha"], "diff_pct": t["diff_pct"], "reliable": t["reliable"]}
                if t.get("diff_pct") is not None:
                    trial_diffs.append((t["diff_pct"], t.get("vra_ha") or 0))
            price = price_of.get(crop_key)
            if rep and price and rx.products:
                e = economics(rep, rx.products[0], price)
                row["vra_gain"], row["vra_gain_ha"] = e["totals"]["vra_gain"], e["totals"]["vra_gain_ha"]
                acts = [z["advice"]["action"] for z in e["zones"]]
                row["advice"] = {k: acts.count(k) for k in ("increase", "decrease", "keep", "test") if acts.count(k)}
                row["currency"] = e["currency"]
                if e["totals"]["vra_gain"] is not None:
                    gain_total += e["totals"]["vra_gain"]
                    gain_ha_area += sum(z["area_ha"] for z in e["zones"] if z["trial"] and z["trial"]["gain_ha"] is not None)
        rows.append(row)
    w = sum(a for _, a in trial_diffs)
    return {
        "rows": rows,
        "crops": sorted(c for c in crops if c),
        "prices": price_of,
        "totals": {
            "harvests": len(rows),
            "with_prescription": sum(1 for r in rows if r["prescription"]),
            "with_trial": sum(1 for r in rows if r["trial"]),
            "inputs_saved": [{**v, "saved": round(v["saved"], 1), "money": round(v["money"], 2)} for v in saved.values()],
            "trial_yield_effect_pct": round(sum(d * a for d, a in trial_diffs) / w, 1) if w else None,
            "vra_gain": round(gain_total, 2) if gain_ha_area else None,
            "vra_gain_ha": round(gain_total / gain_ha_area, 2) if gain_ha_area else None,
        },
    }


class YieldRxIn(BaseModel):
    prescription_id: uuid.UUID | None = None


@router.put("/yield-maps/{ym_id}/prescription")
def set_yield_prescription(ym_id: uuid.UUID, body: YieldRxIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Remember which prescription was applied in the season of this yield map (used by the farm-level results)."""
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    if body.prescription_id:
        rx = get_owned(ctx.db, Prescription, body.prescription_id, ctx.org.id, "Prescription")
        if rx.field_id != y.field_id:
            raise BadRequest("Prescription belongs to another field")
    y.prescription_id = body.prescription_id
    ctx.db.commit()
    return _out(y)


@router.delete("/yield-maps/{ym_id}", status_code=204)
def delete_yield_map(ym_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    y = get_owned(ctx.db, YieldMap, ym_id, ctx.org.id, "Yield map")
    for k in (y.grid_key, y.image_key):
        if k:
            storage.delete(k)
    ctx.db.delete(y)
    ctx.db.commit()
