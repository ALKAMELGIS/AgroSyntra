"""Create a stored yield map from a yield-monitor file (upload or a machine-data platform import)."""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy.orm import Session

from app.models import Field, YieldMap
from app.services import geo, storage
from app.services import yield_maps as ym


def save(
    db: Session,
    org_id: uuid.UUID,
    f: Field,
    points: ym.Points,
    *,
    filename: str,
    yield_column: str,
    unit: str,
    crop: str = "",
    speed_column: str | None = None,
    harvested_on: date | None = None,
    season_id: uuid.UUID | None = None,
    name: str | None = None,
    set_season_yield: bool = True,
) -> tuple[YieldMap, dict]:
    res = ym.clean_and_grid(points, geo.from_db(f.geom), yield_column, unit, crop, speed_column or None)
    y = YieldMap(
        org_id=org_id,
        field_id=f.id,
        season_id=season_id,
        crop=crop[:80],
        harvested_on=harvested_on,
        source_file=(filename or "")[:255],
        yield_column=yield_column[:80],
        unit=unit,
        stats=res["stats"],
        value_range=res["range"],
        corners=res["corners"],
        name=(name or f"Yield {harvested_on.isoformat() if harvested_on else ''}".strip() or "Yield map")[:200],
    )
    db.add(y)
    db.flush()
    y.grid_key = storage.put(f"orgs/{org_id}/yield/{y.id}", ym.pack_grid(res["grid"], res["transform"], res["crs"]), "npz")
    y.image_key = storage.put(f"orgs/{org_id}/yield/{y.id}", res["png"], "png")
    if set_season_yield:
        from app.services.rotation import record_yield

        sid, _ = record_yield(db, org_id, f, season_id, harvested_on, crop, res["stats"]["mean_t_ha"])
        if sid and not y.season_id:
            y.season_id = sid  # the yield map now belongs to the season its harvest day falls in
    return y, res
