"""GIS data layers: add files and services to the map, style them, filter them, read and edit their attribute tables,
export them — each layer with its own settings, every feature with its original id and attributes."""

from __future__ import annotations

import asyncio
import copy
import io
import json
import uuid
import zipfile
from collections import OrderedDict
from typing import Any
from xml.sax.saxutils import escape

import httpx
from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from pydantic import Field as PField
from sqlalchemy import delete, func, select

from app.api.deps import OrgContext, require
from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound
from app.core.permissions import Perm
from app.models import GisFeature, GisLayer
from app.services import gis_sources as src
from app.services.audit import audit

router = APIRouter(tags=["gis layers"])

PALETTE = ["#2E90FA", "#F79009", "#12B76A", "#7A5AF8", "#EE46BC", "#06AED4", "#F04438", "#84CC16", "#667085", "#B54708"]


# ------------------------------------------------------------------ helpers


def _allow_private() -> bool:
    s = get_settings()
    v = getattr(s, "gis_allow_private_urls", None)
    if v is not None:
        return bool(v)
    return (s.database_url or "").startswith("sqlite")  # a single-machine install may read its own network's servers


def _layer(ctx: OrgContext, layer_id: uuid.UUID) -> GisLayer:
    ly = ctx.db.get(GisLayer, layer_id)
    if not ly or ly.org_id != ctx.org.id:
        raise NotFound("Layer not found")
    return ly


def _out(ly: GisLayer) -> dict:
    raster = ly.kind == "raster"
    return {
        "id": str(ly.id),
        "name": ly.name,
        "kind": ly.kind,
        "source_type": ly.source_type,
        "source_name": ly.source_name,
        "source_layer": ly.source_layer,
        "geometry_type": ly.geometry_type,
        "id_field": ly.id_field,
        "schema": ly.schema,
        "style": ly.style,
        "filter": ly.filter,
        "visible": ly.visible,
        "position": ly.position,
        "feature_count": ly.feature_count,
        "bbox": ly.bbox,
        "field_id": str(ly.field_id) if ly.field_id else None,
        "meta": {k: v for k, v in (ly.meta or {}).items() if k not in ("token", "template")},
        "tiles": f"/api/v1/gis/layers/{ly.id}/tiles/{{z}}/{{x}}/{{y}}.png" if raster else None,
        "data_url": None if raster else f"/api/v1/gis/layers/{ly.id}/features.geojson",
        "refreshable": ly.source_type in ("arcgis", "wfs") and ly.kind != "raster",
        "updated_at": ly.updated_at.isoformat() if ly.updated_at else None,
    }


def _default_style(ctx: OrgContext, geometry_type: str) -> dict:
    n = ctx.db.scalar(select(func.count()).select_from(GisLayer).where(GisLayer.org_id == ctx.org.id)) or 0
    color = PALETTE[n % len(PALETTE)]
    return {"color": color, "stroke": color, "fill_opacity": 0.28, "width": 2 if geometry_type == "LineString" else 1.5, "symbol": "circle", "size": 9, "opacity": 1, "label_field": ""}


def _next_position(ctx: OrgContext) -> int:
    return (ctx.db.scalar(select(func.max(GisLayer.position)).where(GisLayer.org_id == ctx.org.id)) or 0) + 1


def _store(ctx: OrgContext, data: dict, *, name: str, source_type: str, source_name: str, source_layer: str, meta: dict) -> GisLayer:
    feats = data["features"]
    kind = "table" if data.get("is_table") or not any(f.get("geometry") for f in feats) else "vector"
    ly = GisLayer(
        org_id=ctx.org.id,
        name=name[:200],
        kind=kind,
        source_type=source_type,
        source_name=source_name[:500],
        source_layer=str(source_layer)[:300],
        geometry_type=data.get("geometry_type") or "",
        id_field=data.get("id_field") or "",
        schema=data["fields"],
        style=_default_style(ctx, data.get("geometry_type") or ""),
        filter={},
        visible=kind != "table",
        position=_next_position(ctx),
        feature_count=len(feats),
        bbox=data.get("bbox"),
        meta={**meta, "crs": data.get("crs"), **({"columns": data["columns"]} if data.get("columns") else {})},
    )
    ctx.db.add(ly)
    ctx.db.flush()
    _write_features(ctx, ly, feats)
    return ly


def _row(ctx: OrgContext, ly: GisLayer, i: int, f: dict) -> dict:
    b = src.bbox_of(f.get("geometry"))
    return {
        "id": uuid.uuid4(),
        "org_id": ctx.org.id,
        "layer_id": ly.id,
        "seq": i,
        "source_id": str(f.get("id") or "")[:200],
        "geometry": f.get("geometry"),
        "props": f.get("properties") or {},
        "minx": b[0] if b else None,
        "miny": b[1] if b else None,
        "maxx": b[2] if b else None,
        "maxy": b[3] if b else None,
    }


def _write_features(ctx: OrgContext, ly: GisLayer, feats: list[dict]) -> None:
    rows = [_row(ctx, ly, i, f) for i, f in enumerate(feats)]
    for k in range(0, len(rows), 2000):
        ctx.db.execute(GisFeature.__table__.insert(), rows[k : k + 2000])
    _cache.pop(str(ly.id), None)


# ------------------------------------------------------------------ filters

OPS = ("=", "!=", ">", ">=", "<", "<=", "contains", "starts", "in", "empty", "not_empty")


def _cmp(a: Any, op: str, b: Any) -> bool:
    if op == "empty":
        return a in (None, "")
    if op == "not_empty":
        return a not in (None, "")
    if a is None:
        return op == "!="
    if op == "contains":
        return str(b).lower() in str(a).lower()
    if op == "starts":
        return str(a).lower().startswith(str(b).lower())
    if op == "in":
        opts = [x.strip().lower() for x in str(b).split(",")]
        return str(a).strip().lower() in opts
    try:
        x, y = float(a), float(b)
    except (TypeError, ValueError):
        x, y = str(a).lower(), str(b).lower()
    return {"=": x == y, "!=": x != y, ">": x > y, ">=": x >= y, "<": x < y, "<=": x <= y}.get(op, True)


def _matches(props: dict, flt: dict | None) -> bool:
    rules = [r for r in (flt or {}).get("rules") or [] if r.get("field") and r.get("op") in OPS]
    if not rules:
        return True
    hits = (_cmp(props.get(r["field"]), r["op"], r.get("value")) for r in rules)
    return any(hits) if (flt or {}).get("match") == "any" else all(hits)


# features as GeoJSON, cached per layer version (a 50k-feature layer is read from the database once per change)
_cache: OrderedDict[str, tuple[str, list[dict]]] = OrderedDict()


def _features(ctx: OrgContext, ly: GisLayer) -> list[dict]:
    stamp = f"{ly.updated_at}:{ly.feature_count}"
    hit = _cache.get(str(ly.id))
    if hit and hit[0] == stamp:
        _cache.move_to_end(str(ly.id))
        return hit[1]
    rows = ctx.db.execute(select(GisFeature.id, GisFeature.source_id, GisFeature.geometry, GisFeature.props).where(GisFeature.layer_id == ly.id).order_by(GisFeature.seq)).all()
    feats = [{"type": "Feature", "id": i, "geometry": g, "properties": p or {}, "_fid": str(fid), "_sid": sid} for i, (fid, sid, g, p) in enumerate(rows)]
    _cache[str(ly.id)] = (stamp, feats)
    while len(_cache) > 24:
        _cache.popitem(last=False)
    return feats


def _touch(ly: GisLayer) -> None:
    from app.db.base import utcnow

    ly.updated_at = utcnow()
    _cache.pop(str(ly.id), None)


# ------------------------------------------------------------------ add data


@router.post("/gis/inspect/file")
async def inspect_file(file: UploadFile = File(...), options: str = Form("{}"), ctx: OrgContext = Depends(require(Perm.fields_read))):
    """What a file holds (layers, geometry, fields with types, a few rows) before anything is stored."""
    data = await _read(file)
    try:
        res = await asyncio.to_thread(src.read_file, file.filename or "", data, json.loads(options or "{}"))
    except src.SourceError as e:
        raise BadRequest(str(e)) from e
    return {"source_type": res["source_type"], "layers": [src.summary(x) for x in res["layers"]]}


@router.post("/gis/layers/file", status_code=201)
async def add_file(file: UploadFile = File(...), layers: str = Form("[]"), options: str = Form("{}"), name: str = Form(""), ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Store the chosen layers of a file (all when none are named) as map layers."""
    data = await _read(file)
    try:
        res = await asyncio.to_thread(src.read_file, file.filename or "", data, json.loads(options or "{}"))
    except src.SourceError as e:
        raise BadRequest(str(e)) from e
    wanted = set(json.loads(layers or "[]"))
    chosen = [x for x in res["layers"] if not wanted or x["name"] in wanted]
    if not chosen:
        raise BadRequest("Choose at least one layer")
    out = []
    for x in chosen:
        title = name if name and len(chosen) == 1 else x["name"]
        out.append(_store(ctx, x, name=title, source_type=res["source_type"], source_name=file.filename or "", source_layer=x["name"], meta={"options": json.loads(options or "{}")}))
    audit(ctx.db, "gis.layers_added", actor_id=ctx.user.id, org_id=ctx.org.id, data={"file": file.filename, "layers": [o.name for o in out]})
    ctx.db.commit()
    return [_out(o) for o in out]


async def _read(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > max(get_settings().max_upload_mb, 100) * 1024 * 1024:
        raise BadRequest("File too large")
    return data


class UrlIn(BaseModel):
    url: str = PField(min_length=8, max_length=2000)
    kind: str | None = None  # arcgis · wfs · wms · wmts (detected when empty)
    token: str | None = PField(default=None, max_length=2000)


class UrlAddIn(UrlIn):
    layer_ids: list[str] = PField(min_length=1, max_length=50)
    name: str | None = None


@router.post("/gis/inspect/url")
async def inspect_url(body: UrlIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """The layers a service offers (ArcGIS REST, WFS, WMS, WMTS) with their fields where the service lists them."""
    try:
        url = await asyncio.to_thread(src.check_url, body.url, _allow_private())
        return await asyncio.to_thread(src.inspect_url, url, body.kind, body.token)
    except src.SourceError as e:
        raise BadRequest(str(e)) from e


@router.post("/gis/layers/url", status_code=201)
async def add_url(body: UrlAddIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Add the chosen service layers: features are read and stored (with their ids); map images are drawn from the service."""
    try:
        url = await asyncio.to_thread(src.check_url, body.url, _allow_private())
        info = await asyncio.to_thread(src.inspect_url, url, body.kind, body.token)
    except src.SourceError as e:
        raise BadRequest(str(e)) from e
    kind = info["source_type"]
    by_id = {str(x["id"]): x for x in info["layers"]}
    out = []
    for lid in body.layer_ids:
        x = by_id.get(str(lid))
        if not x:
            raise BadRequest(f"The service has no layer {lid}")
        meta: dict[str, Any] = {"service_url": info["url"], "service_title": info.get("title"), "layer_id": str(lid)}
        if body.token:
            meta["token"] = body.token
        title = body.name if body.name and len(body.layer_ids) == 1 else x["name"]
        if x.get("kind") == "raster":
            template = x.get("template") if kind == "wmts" else src.wms_tiles(info["url"], str(lid)) if kind == "wms" else src.arcgis_image_tiles(info["url"], body.token)
            meta["template"] = template
            ly = GisLayer(
                org_id=ctx.org.id,
                name=title[:200],
                kind="raster",
                source_type=kind,
                source_name=info["url"][:500],
                source_layer=str(lid)[:300],
                geometry_type="",
                schema=[],
                style={"opacity": 1},
                filter={},
                visible=True,
                position=_next_position(ctx),
                feature_count=0,
                meta=meta,
            )
            ctx.db.add(ly)
            ctx.db.flush()
        else:
            try:
                data = await asyncio.to_thread(_fetch_vector, kind, x, info, body.token)
            except src.SourceError as e:
                raise BadRequest(f"{x['name']}: {e}") from e
            ly = _store(ctx, data, name=title, source_type=kind, source_name=info["url"], source_layer=str(lid), meta=meta)
        out.append(ly)
    audit(ctx.db, "gis.layers_added", actor_id=ctx.user.id, org_id=ctx.org.id, data={"url": info["url"], "layers": [o.name for o in out]})
    ctx.db.commit()
    return [_out(o) for o in out]


def _fetch_vector(kind: str, x: dict, info: dict, token: str | None) -> dict:
    if kind == "arcgis":
        return src.arcgis_features(x["url"], token)
    if kind == "wfs":
        return src.wfs_features(info["url"], str(x["id"]))
    raise src.SourceError("This service draws images only")


@router.post("/gis/layers/{layer_id}/refresh")
async def refresh(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    """Read a service layer again: features matched by their source id are updated in place (our ids, edits to other
    attributes and links stay), new ones are added, ones gone from the source are removed."""
    ly = _layer(ctx, layer_id)
    if ly.source_type not in ("arcgis", "wfs") or ly.kind == "raster":
        raise BadRequest("Only ArcGIS and WFS layers can be read again")
    meta = ly.meta or {}
    try:
        info = await asyncio.to_thread(src.inspect_url, meta.get("service_url") or ly.source_name, ly.source_type, meta.get("token"))
        x = next(v for v in info["layers"] if str(v["id"]) == str(meta.get("layer_id") or ly.source_layer))
        data = await asyncio.to_thread(_fetch_vector, ly.source_type, x, info, meta.get("token"))
    except StopIteration as e:
        raise BadRequest("The layer is no longer in the service") from e
    except src.SourceError as e:
        raise BadRequest(str(e)) from e
    existing = {r.source_id: r for r in ctx.db.scalars(select(GisFeature).where(GisFeature.layer_id == ly.id))}
    seen, added, updated = set(), 0, 0
    for i, f in enumerate(data["features"]):
        sid = str(f.get("id") or "")
        row = existing.get(sid)
        b = src.bbox_of(f.get("geometry"))
        if row is not None and sid:
            row.geometry, row.props, row.seq = f.get("geometry"), f.get("properties") or {}, i
            row.minx, row.miny, row.maxx, row.maxy = b or (None, None, None, None)
            updated += 1
            seen.add(sid)
        else:
            ctx.db.execute(GisFeature.__table__.insert(), [_row(ctx, ly, i, f)])
            added += 1
    gone = [r.id for s, r in existing.items() if s not in seen]
    if gone:
        ctx.db.execute(delete(GisFeature).where(GisFeature.id.in_(gone)))
    ly.feature_count = len(data["features"])
    ly.bbox = data.get("bbox")
    known = {f["name"] for f in ly.schema}
    ly.schema = [*copy.deepcopy(ly.schema), *[f for f in data["fields"] if f["name"] not in known]]
    _touch(ly)
    ctx.db.commit()
    return {"layer": _out(ly), "added": added, "updated": updated, "removed": len(gone)}


# ------------------------------------------------------------------ manage


@router.get("/gis/layers")
def list_layers(ctx: OrgContext = Depends(require(Perm.fields_read))):
    rows = ctx.db.scalars(select(GisLayer).where(GisLayer.org_id == ctx.org.id).order_by(GisLayer.position.desc())).all()
    return [_out(x) for x in rows]  # top of the map first


class LayerPatch(BaseModel):
    name: str | None = PField(default=None, min_length=1, max_length=200)
    style: dict | None = None
    filter: dict | None = None
    visible: bool | None = None
    schema_: list[dict] | None = PField(default=None, alias="schema")
    id_field: str | None = None


@router.patch("/gis/layers/{layer_id}")
def update_layer(layer_id: uuid.UUID, body: LayerPatch, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ly = _layer(ctx, layer_id)
    if body.name is not None:
        ly.name = body.name.strip()
    if body.style is not None:
        ly.style = {**(ly.style or {}), **body.style}
    if body.filter is not None:
        rules = [r for r in body.filter.get("rules") or [] if r.get("field") and r.get("op") in OPS]
        ly.filter = {"match": "any" if body.filter.get("match") == "any" else "all", "rules": rules}
    if body.visible is not None:
        ly.visible = body.visible
    if body.schema_ is not None:  # alias, auto-fill flag per field; names and types stay the source's
        by = {f.get("name"): f for f in body.schema_}
        ly.schema = [{**f, "alias": str(by.get(f["name"], {}).get("alias") or f.get("alias") or f["name"])[:120], "autofill": bool(by.get(f["name"], {}).get("autofill", f.get("autofill")))} for f in ly.schema]
    if body.id_field is not None:
        ly.id_field = body.id_field
    _touch(ly)
    ctx.db.commit()
    return _out(ly)


@router.post("/gis/layers/{layer_id}/duplicate", status_code=201)
def duplicate(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ly = _layer(ctx, layer_id)
    cp = GisLayer(
        org_id=ly.org_id,
        name=f"{ly.name} (copy)"[:200],
        kind=ly.kind,
        source_type=ly.source_type,
        source_name=ly.source_name,
        source_layer=ly.source_layer,
        geometry_type=ly.geometry_type,
        id_field=ly.id_field,
        schema=copy.deepcopy(ly.schema),
        style=copy.deepcopy(ly.style),
        filter=copy.deepcopy(ly.filter),
        visible=ly.visible,
        position=_next_position(ctx),
        feature_count=ly.feature_count,
        bbox=ly.bbox,
        meta=copy.deepcopy(ly.meta),
        field_id=ly.field_id,
    )
    ctx.db.add(cp)
    ctx.db.flush()
    rows = ctx.db.execute(
        select(GisFeature.seq, GisFeature.source_id, GisFeature.geometry, GisFeature.props, GisFeature.minx, GisFeature.miny, GisFeature.maxx, GisFeature.maxy).where(GisFeature.layer_id == ly.id)
    ).all()
    batch = [{"id": uuid.uuid4(), "org_id": ly.org_id, "layer_id": cp.id, "seq": r[0], "source_id": r[1], "geometry": r[2], "props": r[3], "minx": r[4], "miny": r[5], "maxx": r[6], "maxy": r[7]} for r in rows]
    for k in range(0, len(batch), 2000):
        ctx.db.execute(GisFeature.__table__.insert(), batch[k : k + 2000])
    ctx.db.commit()
    return _out(cp)


@router.delete("/gis/layers/{layer_id}", status_code=204)
def delete_layer(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    ly = _layer(ctx, layer_id)
    ctx.db.execute(delete(GisFeature).where(GisFeature.layer_id == ly.id))
    ctx.db.delete(ly)
    _cache.pop(str(layer_id), None)
    audit(ctx.db, "gis.layer_deleted", actor_id=ctx.user.id, org_id=ctx.org.id, data={"name": ly.name})
    ctx.db.commit()
    return Response(status_code=204)


class OrderIn(BaseModel):
    ids: list[uuid.UUID]  # top of the map first


@router.post("/gis/layers/order")
def reorder(body: OrderIn, ctx: OrgContext = Depends(require(Perm.fields_write))):
    rows = {x.id: x for x in ctx.db.scalars(select(GisLayer).where(GisLayer.org_id == ctx.org.id))}
    ids = [i for i in body.ids if i in rows] + [i for i in sorted(rows, key=lambda k: -rows[k].position) if i not in body.ids]
    for pos, i in enumerate(reversed(ids), start=1):
        rows[i].position = pos
    ctx.db.commit()
    return [_out(rows[i]) for i in ids]


# ------------------------------------------------------------------ features


@router.get("/gis/layers/{layer_id}/features.geojson")
def features(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), all: bool = False):  # noqa: A002
    """The layer's features for the map (its filter applied unless `all`); each carries `_fid` (ours) and `_sid` (the source's id)."""
    ly = _layer(ctx, layer_id)
    feats = [f for f in _features(ctx, ly) if f["geometry"] and (all or _matches(f["properties"], ly.filter))]
    out = {"type": "FeatureCollection", "features": [{"type": "Feature", "id": f["id"], "geometry": f["geometry"], "properties": {**f["properties"], "_fid": f["_fid"], "_sid": f["_sid"]}} for f in feats]}
    return Response(json.dumps(out, separators=(",", ":"), default=str), media_type="application/geo+json", headers={"Cache-Control": "no-store"})


@router.get("/gis/layers/{layer_id}/table")
def table(layer_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_read)), offset: int = 0, limit: int = 100, q: str = "", sort: str = "", desc: bool = False, filtered: bool = True):
    """Attribute table: rows with every field, searchable, sortable, paged; the layer's filter applied when `filtered`."""
    ly = _layer(ctx, layer_id)
    rows = _features(ctx, ly)
    if filtered:
        rows = [r for r in rows if _matches(r["properties"], ly.filter)]
    if q.strip():
        needle = q.strip().lower()
        rows = [r for r in rows if needle in r["_sid"].lower() or any(needle in str(v).lower() for v in r["properties"].values() if v is not None)]
    if sort:

        def key(r):
            v = r["properties"].get(sort)
            return (v is None, (0, v) if isinstance(v, (int, float)) and not isinstance(v, bool) else (1, str(v).lower()))

        rows = sorted(rows, key=key, reverse=desc)
    limit = max(1, min(limit, 1000))
    page = rows[offset : offset + limit]
    return {
        "total": len(rows),
        "count": ly.feature_count,
        "offset": offset,
        "fields": ly.schema,
        "id_field": ly.id_field,
        "rows": [{"id": r["_fid"], "source_id": r["_sid"], "has_geometry": r["geometry"] is not None, "bbox": src.bbox_of(r["geometry"]), "props": r["properties"]} for r in page],
    }


@router.get("/gis/layers/{layer_id}/values")
def field_values(layer_id: uuid.UUID, field: str, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """Distinct values of one field (for filters and the fields list), most frequent first."""
    ly = _layer(ctx, layer_id)
    counts: dict[str, int] = {}
    for r in _features(ctx, ly):
        v = r["properties"].get(field)
        if v not in (None, ""):
            counts[str(v)] = counts.get(str(v), 0) + 1
    top = sorted(counts.items(), key=lambda kv: -kv[1])[:100]
    return {"field": field, "distinct": len(counts), "values": [{"value": k, "count": n} for k, n in top]}


class FeaturePatch(BaseModel):
    props: dict | None = None  # changed attributes only
    geometry: dict | None = None


@router.patch("/gis/features/{feature_id}")
def edit_feature(feature_id: uuid.UUID, body: FeaturePatch, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = ctx.db.get(GisFeature, feature_id)
    if not f or f.org_id != ctx.org.id:
        raise NotFound("Feature not found")
    ly = ctx.db.get(GisLayer, f.layer_id)
    if body.props:
        types = {x["name"]: x["type"] for x in ly.schema}
        merged = dict(f.props or {})
        for k, v in body.props.items():
            if k not in types:
                raise BadRequest(f"The layer has no field {k}")
            merged[k] = _coerce(v, types[k])
        f.props = merged
    if body.geometry is not None:
        try:
            from shapely.geometry import shape

            if not shape(body.geometry).is_valid:
                raise BadRequest("The geometry is not valid")
        except (ValueError, TypeError, AttributeError) as e:
            raise BadRequest("The geometry cannot be read") from e
        f.geometry = body.geometry
        b = src.bbox_of(body.geometry)
        f.minx, f.miny, f.maxx, f.maxy = b or (None, None, None, None)
    _touch(ly)
    ctx.db.commit()
    return {"id": str(f.id), "source_id": f.source_id, "props": f.props, "geometry": f.geometry}


def _coerce(v: Any, t: str) -> Any:
    if v in (None, ""):
        return None
    try:
        if t == "integer":
            return int(float(v))
        if t == "double":
            return float(v)
        if t == "boolean":
            return v if isinstance(v, bool) else str(v).lower() in ("1", "true", "yes", "y")
    except (TypeError, ValueError) as e:
        raise BadRequest(f"'{v}' is not a valid {t}") from e
    return str(v)


@router.delete("/gis/features/{feature_id}", status_code=204)
def delete_feature(feature_id: uuid.UUID, ctx: OrgContext = Depends(require(Perm.fields_write))):
    f = ctx.db.get(GisFeature, feature_id)
    if not f or f.org_id != ctx.org.id:
        raise NotFound("Feature not found")
    ly = ctx.db.get(GisLayer, f.layer_id)
    ctx.db.delete(f)
    ly.feature_count = max(0, ly.feature_count - 1)
    _touch(ly)
    ctx.db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ export

EXPORTS = {
    "geojson": ("application/geo+json", "geojson"),
    "kml": ("application/vnd.google-earth.kml+xml", "kml"),
    "csv": ("text/csv", "csv"),
    "shp": ("application/zip", "zip"),
    "gpkg": ("application/geopackage+sqlite3", "gpkg"),
    "xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
}


@router.get("/gis/layers/{layer_id}/export")
async def export(layer_id: uuid.UUID, format: str = "geojson", filtered: bool = True, ctx: OrgContext = Depends(require(Perm.fields_read))):  # noqa: A002
    """The layer as a file: original ids and every attribute kept (the filter applied when `filtered`)."""
    ly = _layer(ctx, layer_id)
    if format not in EXPORTS:
        raise BadRequest(f"Formats: {', '.join(EXPORTS)}")
    feats = [f for f in _features(ctx, ly) if not filtered or _matches(f["properties"], ly.filter)]
    try:
        body = await asyncio.to_thread(_export, ly, feats, format)
    except src.SourceError as e:
        raise BadRequest(str(e)) from e
    mime, ext = EXPORTS[format]
    safe = "".join(c if c.isalnum() or c in "-_ " else "_" for c in ly.name).strip() or "layer"
    return Response(body, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{safe}.{ext}"'})


def _export(ly: GisLayer, feats: list[dict], fmt: str) -> bytes:
    names = [f["name"] for f in ly.schema]
    if fmt == "geojson":
        fc = {"type": "FeatureCollection", "name": ly.name, "features": [{"type": "Feature", "id": f["_sid"] or f["_fid"], "geometry": f["geometry"], "properties": f["properties"]} for f in feats]}
        return json.dumps(fc, ensure_ascii=False, default=str).encode()
    if fmt == "csv":
        import csv

        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["source_id", *names, "wkt"])
        from shapely.geometry import shape

        for f in feats:
            w.writerow([f["_sid"], *[f["properties"].get(n) for n in names], shape(f["geometry"]).wkt if f["geometry"] else ""])
        return ("﻿" + buf.getvalue()).encode()
    if fmt == "xlsx":
        from openpyxl import Workbook

        wb = Workbook()
        ws = wb.active
        ws.title = ly.name[:31] or "Layer"
        ws.append(["source_id", *names])
        for f in feats:
            ws.append([f["_sid"], *[_cell(f["properties"].get(n)) for n in names]])
        out = io.BytesIO()
        wb.save(out)
        return out.getvalue()
    if fmt == "kml":
        return _kml(ly, feats, names)
    if fmt == "shp":
        return _shp(ly, feats, names)
    if fmt == "gpkg":
        return _gpkg(ly, feats, names)
    raise src.SourceError("Unknown format")


def _cell(v: Any) -> Any:
    return v if isinstance(v, (int, float, str, bool)) or v is None else str(v)


def _kml_coords(c) -> str:
    return " ".join(f"{p[0]},{p[1]}" for p in c)


def _kml_geom(g: dict) -> str:
    t, c = g.get("type"), g.get("coordinates")
    if t == "Point":
        return f"<Point><coordinates>{c[0]},{c[1]}</coordinates></Point>"
    if t == "LineString":
        return f"<LineString><coordinates>{_kml_coords(c)}</coordinates></LineString>"
    if t == "Polygon":
        outer = f"<outerBoundaryIs><LinearRing><coordinates>{_kml_coords(c[0])}</coordinates></LinearRing></outerBoundaryIs>"
        inner = "".join(f"<innerBoundaryIs><LinearRing><coordinates>{_kml_coords(r)}</coordinates></LinearRing></innerBoundaryIs>" for r in c[1:])
        return f"<Polygon>{outer}{inner}</Polygon>"
    if t and t.startswith("Multi"):
        base = t[5:]
        return "<MultiGeometry>" + "".join(_kml_geom({"type": base, "coordinates": p}) for p in c) + "</MultiGeometry>"
    if t == "GeometryCollection":
        return "<MultiGeometry>" + "".join(_kml_geom(x) for x in g.get("geometries", [])) + "</MultiGeometry>"
    return ""


def _kml(ly: GisLayer, feats: list[dict], names: list[str]) -> bytes:
    color = (ly.style or {}).get("color", "#2E90FA").lstrip("#")
    abgr = f"ff{color[4:6]}{color[2:4]}{color[0:2]}" if len(color) == 6 else "ffff902e"
    fill = f"66{color[4:6]}{color[2:4]}{color[0:2]}" if len(color) == 6 else "66ff902e"
    parts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>',
        f"<name>{escape(ly.name)}</name>",
        f'<Style id="s"><LineStyle><color>{abgr}</color><width>2</width></LineStyle><PolyStyle><color>{fill}</color></PolyStyle><IconStyle><color>{abgr}</color></IconStyle></Style>',
        '<Schema name="attributes" id="attributes">' + "".join(f'<SimpleField name="{escape(n)}" type="string"/>' for n in names) + "</Schema>",
    ]
    label = (ly.style or {}).get("label_field") or next((n for n in names if n.lower() == "name"), None)
    for f in feats:
        if not f["geometry"]:
            continue
        p = f["properties"]
        title = escape(str(p.get(label) if label and p.get(label) is not None else f["_sid"]))
        data = "".join(f'<SimpleData name="{escape(n)}">{escape(str(p.get(n)))}</SimpleData>' for n in names if p.get(n) is not None)
        parts.append(
            f'<Placemark id="{escape(f["_sid"] or f["_fid"])}"><name>{title}</name><styleUrl>#s</styleUrl>'
            f'<ExtendedData><SchemaData schemaUrl="#attributes">{data}</SchemaData></ExtendedData>{_kml_geom(f["geometry"])}</Placemark>'
        )
    parts.append("</Document></kml>")
    return "".join(parts).encode()


def _shp(ly: GisLayer, feats: list[dict], names: list[str]) -> bytes:
    import shapefile

    kinds = {(f["geometry"] or {}).get("type", "").replace("Multi", "") for f in feats if f["geometry"]}
    if len(kinds) != 1:
        raise src.SourceError("A Shapefile holds one geometry type; this layer mixes them — export GeoJSON, KML or GeoPackage")
    kind = kinds.pop()
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType={"Point": shapefile.POINT, "LineString": shapefile.POLYLINE, "Polygon": shapefile.POLYGON}[kind], encoding="utf-8")
    types = {f["name"]: f["type"] for f in ly.schema}
    short: dict[str, str] = {}
    for n in names:  # dBase names: 10 characters, unique
        base = "".join(c if c.isalnum() or c == "_" else "_" for c in n)[:10] or "F"
        k, i = base, 1
        while k in short.values():
            k = f"{base[:8]}{i:02d}"
            i += 1
        short[n] = k
        t = types.get(n, "string")
        if t == "integer":
            w.field(k, "N", size=18, decimal=0)
        elif t == "double":
            w.field(k, "N", size=24, decimal=8)
        elif t == "boolean":
            w.field(k, "L")
        else:
            w.field(k, "C", size=254)
    for f in feats:
        g = f["geometry"]
        if not g:
            continue
        t, c = g["type"], g["coordinates"]
        if kind == "Point":
            w.multipoint(c) if t == "MultiPoint" else w.point(*c[:2])
        elif kind == "LineString":
            w.line(c if t == "MultiLineString" else [c])
        else:
            rings = [r for poly in (c if t == "MultiPolygon" else [c]) for r in poly]
            w.poly(rings)
        w.record(*[_dbf(f["properties"].get(n), types.get(n)) for n in names])
    w.close()
    out = io.BytesIO()
    base = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in ly.name) or "layer"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{base}.shp", shp.getvalue())
        z.writestr(f"{base}.shx", shx.getvalue())
        z.writestr(f"{base}.dbf", dbf.getvalue())
        z.writestr(f"{base}.cpg", "UTF-8")
        z.writestr(f"{base}.prj", 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]')
        z.writestr("field_names.csv", "original,shapefile\n" + "\n".join(f'"{n}",{short[n]}' for n in names))
    return out.getvalue()


def _dbf(v: Any, t: str | None) -> Any:
    if v is None:
        return None
    if t in ("integer", "double"):
        try:
            return float(v) if t == "double" else int(float(v))
        except (TypeError, ValueError):
            return None
    if t == "boolean":
        return bool(v)
    return str(v)[:254]


def _gpkg(ly: GisLayer, feats: list[dict], names: list[str]) -> bytes:
    import tempfile
    from pathlib import Path

    try:
        import numpy as np
        from pyogrio import raw
        from shapely import to_wkb
        from shapely.geometry import shape
    except ImportError as e:
        raise src.SourceError("GeoPackage export needs the pyogrio package; it installs with the next update") from e
    with_geom = [f for f in feats if f["geometry"]]
    if not with_geom:
        raise src.SourceError("The layer has no geometry")
    types = {f["name"]: f["type"] for f in ly.schema}
    geoms = np.array([to_wkb(shape(f["geometry"])) for f in with_geom], dtype=object)
    cols, fields = [], []
    for n in [*names, "source_id"]:
        vals = [f["_sid"] if n == "source_id" else f["properties"].get(n) for f in with_geom]
        t = types.get(n, "string")
        if t == "integer" and all(v is None or isinstance(v, int) for v in vals) and all(v is not None for v in vals):
            cols.append(np.array(vals, dtype=np.int64))
        elif t == "double" and all(v is not None for v in vals):
            cols.append(np.array([float(v) for v in vals], dtype=np.float64))
        else:
            cols.append(np.array([None if v is None else str(v) for v in vals], dtype=object))
        fields.append(n)
    gtype = {"Point": "Point", "LineString": "LineString", "Polygon": "Polygon"}.get(ly.geometry_type, "Unknown")
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "layer.gpkg"
        raw.write(str(p), geometry=geoms, field_data=cols, fields=fields, crs="EPSG:4326", driver="GPKG", geometry_type=gtype, layer=ly.name[:60] or "layer", promote_to_multi=True)
        return p.read_bytes()


# ------------------------------------------------------------------ raster tiles (WMS / WMTS / ArcGIS map image)

_tiles: OrderedDict[str, bytes] = OrderedDict()
_types: dict[str, str] = {}
_TILE_MAX = 600
_R = 20037508.342789244


@router.get("/gis/layers/{layer_id}/tiles/{z}/{x}/{y}.png")
async def raster_tile(layer_id: uuid.UUID, z: int, x: int, y: int, ctx: OrgContext = Depends(require(Perm.fields_read))):
    """A service's map tile through this server: no browser CORS limits, credentials stay here, tiles cached in memory."""
    ly = _layer(ctx, layer_id)
    if ly.source_type == "openlandmap" and 0 <= z <= 22 and 0 <= x < 2**z and 0 <= y < 2**z:
        from app.api.v1.openlandmap import olm_tile

        return await olm_tile(ly, z, x, y)
    if ly.source_type == "sentinel2" and 0 <= z <= 22 and 0 <= x < 2**z and 0 <= y < 2**z:
        from app.api.v1.imagery import s2_layer_tile

        return await s2_layer_tile(ly, ctx, z, x, y)
    tpl = (ly.meta or {}).get("template")
    if ly.kind != "raster" or not tpl or not (0 <= z <= 22 and 0 <= x < 2**z and 0 <= y < 2**z):
        raise NotFound("No tile")
    span = 2 * _R / 2**z
    bbox = f"{x * span - _R:.3f},{_R - (y + 1) * span:.3f},{(x + 1) * span - _R:.3f},{_R - y * span:.3f}"
    url = tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y)).replace("{bbox-epsg-3857}", bbox)
    hit = _tiles.get(url)
    if hit is None:
        try:
            async with httpx.AsyncClient(timeout=25, follow_redirects=True, headers={"User-Agent": "AgroSyntra GIS"}) as c:
                r = await c.get(url)
        except httpx.HTTPError:
            return Response(status_code=204, headers={"Cache-Control": "no-store"})
        if r.status_code >= 400 or not r.headers.get("content-type", "").startswith("image/"):
            return Response(status_code=204, headers={"Cache-Control": "no-store"})
        hit = r.content
        _tiles[url] = hit
        _types[url] = r.headers.get("content-type", "image/png").split(";")[0]
        while len(_tiles) > _TILE_MAX:
            _types.pop(_tiles.popitem(last=False)[0], None)
    return Response(hit, media_type=_types.get(url, "image/png"), headers={"Cache-Control": "private, max-age=3600"})
