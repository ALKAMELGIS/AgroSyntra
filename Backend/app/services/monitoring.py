"""Automatic field monitoring (OneSoil-style "new image" / "vegetation dropped" notifications) + weather alerts.

Each run, per organisation:
  * looks for Sentinel-2 acquisitions of the last days that are not analysed yet, computes NDVI and NDMI for every
    active field from one band read, stores the observations (with the map images the timeline shows);
  * a clear new image  → "new image" alert;
  * compares it pixel-by-pixel with the previous clear image of that field: if part of the field lost vegetation
    (NDVI −0.10 or more), a "vegetation dropped" alert with the affected area and where it is (for navigation);
    the same for canopy moisture (NDMI);
  * reads the forecast once per farm area: heat, frost, strong wind, heavy rain in the next 3 days.
Alerts are de-duplicated (one per field and image / per farm and day) and optionally e-mailed.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Alert, AlertPreference, Field, IndexObservation, Membership, MonitoringState, Organization, User
from app.services import geo, indices, jobs, locks, sentinel, storage, weather

log = logging.getLogger("agrosyntra.monitoring")

LOOKBACK_DAYS = 12
CLEAR = 0.55  # share of the field visible for an image to count as clear
DEFAULT_PREFS: dict = {
    # WhatsApp and the daily weather brief (personal; the phone is set only through verification)
    "whatsapp": False,
    "whatsapp_min": "warning",
    "lang": "ar",
    "weather_brief": False,
    "weather_brief_hour": 6.0,
    "weather_brief_whatsapp": True,
    "weather_brief_email": False,
    "new_image": True,
    "vegetation_drop": True,
    "moisture_drop": True,
    "irrigation": True,
    "heat": True,
    "frost": True,
    "wind": True,
    "rain": True,
    "sensor_silent": True,
    "operation_overdue": True,
    "email": False,
    "drop_ndvi": 0.10,
    "drop_area_pct": 5.0,
    "heat_c": 44.0,
    "frost_c": 2.0,
    "wind_kmh": 40.0,
    "rain_mm": 10.0,
    "fleet_geofence": True,
    "fleet_idle": True,
    "fleet_fuel": True,
    "fleet_offline": True,
    "fleet_after_hours": True,
    "fleet_work": True,
    "fleet_geofence_m": 300.0,
    "fleet_idle_min": 20.0,
    "fleet_fuel_pct": 15.0,
}
KIND_FOR_PREF = {
    "new_image": "new_image",
    "vegetation_drop": "vegetation_drop",
    "moisture_drop": "moisture_drop",
    "irrigation": "irrigation",
    "heat": "heat",
    "frost": "frost",
    "wind": "wind",
    "rain": "rain",
    "sensor_silent": "sensor_silent",
    "operation_overdue": "operation_overdue",
    "fleet_geofence": "fleet_geofence",
    "fleet_idle": "fleet_idle",
    "fleet_fuel": "fleet_fuel",
    "fleet_offline": "fleet_offline",
    "fleet_after_hours": "fleet_after_hours",
    "fleet_work": "fleet_work",
}


def org_thresholds(db: Session, org_id: uuid.UUID) -> dict:
    """Thresholds used when creating alerts: the most sensitive value any member asked for."""
    t = dict(DEFAULT_PREFS)
    for (p,) in db.execute(select(AlertPreference.prefs).where(AlertPreference.org_id == org_id)):
        for k in ("drop_ndvi", "drop_area_pct", "wind_kmh", "rain_mm", "heat_c", "fleet_geofence_m", "fleet_idle_min"):
            if isinstance(p.get(k), (int, float)):
                t[k] = min(t[k], float(p[k]))
        for k in ("frost_c", "fleet_fuel_pct"):
            if isinstance(p.get(k), (int, float)):
                t[k] = max(t[k], float(p[k]))
    return t


def _add(db: Session, org_id, key: str, **kw) -> Alert | None:
    if db.scalar(select(Alert.id).where(Alert.org_id == org_id, Alert.dedupe_key == key)) is not None:
        return None
    a = Alert(org_id=org_id, dedupe_key=key[:200], **kw)
    try:
        with db.begin_nested():
            db.add(a)
            db.flush()
    except IntegrityError:
        return None
    return a


def _drop_area(prev, cur, index: str, threshold: float) -> dict | None:
    """Pixel comparison of two clear images of the same field: share/area that dropped by ≥ threshold + its centre."""
    if prev.bands["red"].shape != cur.bands["red"].shape:
        return None
    a = indices.compute(index, prev.bands)
    b = indices.compute(index, cur.bands)
    both = prev.valid & cur.valid
    if both.sum() < 20:
        return None
    drop = both & ((b - a) <= -threshold)
    n_in = int(cur.inside.sum())
    share = 100.0 * float(drop.sum()) / max(n_in, 1)
    if not drop.any():
        return {"share_pct": 0.0, "area_ha": 0.0, "mean_delta": float((b - a)[both].mean())}
    from app.services import scouting

    places = scouting.analyse(drop, cur.inside, cur.transform, cur.crs)
    rows, cols = np.nonzero(drop)
    # centre of the largest cluster ≈ median position of dropped pixels (robust to scattered noise)
    r, c = float(np.median(rows)) + 0.5, float(np.median(cols)) + 0.5
    x, y = cur.transform * (c, r)
    pt = geo.project(geo.point(0, 0).__class__(x, y), cur.crs, "EPSG:4326")
    px_ha = abs(cur.transform.a * cur.transform.e) / 10_000
    return {
        "share_pct": round(share, 1),
        "area_ha": round(float(drop.sum()) * px_ha, 2),
        "mean_delta": round(float((b - a)[both].mean()), 3),
        "lon": round(pt.x, 6),
        "lat": round(pt.y, 6),
        "pattern": places["pattern"],
        "points": [{k: p[k] for k in ("lat", "lon", "area_ha")} for p in places["points"]],
        "_png": scouting.change_png(drop, cur.inside, places["points"]),
    }


def _field_scan(db: Session, f: Field, th: dict, today: date) -> dict:
    g = geo.from_db(f.geom)
    out = {"new_obs": 0, "alerts": 0}
    try:
        # every pass, however cloudy its whole tile: a tile can be 80 % cloud with the field itself clear, and a cloudy
        # pass is still shown (as cloudy) so the newest date is never silently missing
        scenes = sentinel.search_scenes(g, today - timedelta(days=LOOKBACK_DAYS), today, max_cloud=100, limit=30)
    except Exception as e:  # noqa: BLE001 - catalogue down: try again next run
        log.warning("field %s: scene search failed: %s", f.id, e)
        return out
    have = {sid for (sid,) in db.execute(select(IndexObservation.scene_id).where(IndexObservation.field_id == f.id, IndexObservation.index == "ndvi"))}
    for sc in sorted(scenes, key=lambda s: s["date"]):
        if sc["id"] in have:
            continue
        try:
            stack = indices.read_bands_cached(sc, g, ["red", "nir", "swir16"])
        except Exception as e:  # noqa: BLE001 - one unreadable scene must not stop the run
            log.warning("field %s scene %s skipped: %s", f.id, sc["id"], e)
            continue
        res = {}
        for ix in ("ndvi", "ndmi"):
            v = indices.compute(ix, stack.bands)
            r: dict = {"stats": indices.statistics(v, stack.valid, stack.inside, ix)}
            if ix == "ndvi" and stack.valid.any():
                ramp = indices.RAMPS[indices.INDEX_DEFS[ix]["ramp"]]
                cmin, cmax = indices.render_range(ix, v, stack.valid, "relative")
                r |= {
                    "png": indices.render_smooth(v, stack, indices.abs_ramp(ix), *indices.ABS_RANGE[ix], clouds=True),
                    "png_contrast": indices.render_smooth(v, stack, ramp, cmin, cmax, clouds=True),
                    "corners": indices.corners(stack.transform, v.shape, stack.crs),
                }
            res[ix] = r
            jobs.save_observation(db, f.org_id, f.id, sc, ix, r, store_image="png" in r)
        out["new_obs"] += 1
        vf = res["ndvi"]["stats"]["valid_fraction"] or 0
        if vf < CLEAR:
            db.commit()
            continue
        mean = res["ndvi"]["stats"]["mean"]
        prev = db.scalars(
            select(IndexObservation)
            .where(
                IndexObservation.field_id == f.id,
                IndexObservation.index == "ndvi",
                IndexObservation.scene_id != sc["id"],
                IndexObservation.acquired_on < date.fromisoformat(sc["date"]),
                IndexObservation.valid_fraction >= CLEAR,
                IndexObservation.mean.is_not(None),
            )
            .order_by(IndexObservation.acquired_on.desc())
        ).first()
        delta = (mean - prev.mean) if prev and mean is not None else None
        body = f"NDVI {mean:.2f}" + (f" ({'+' if delta >= 0 else ''}{delta:.2f} since {prev.acquired_on:%b %d})" if delta is not None else "")
        if _add(
            db,
            f.org_id,
            f"img:{f.id}:{sc['id']}",
            field_id=f.id,
            kind="new_image",
            severity="info",
            title=f"New clear image of {f.name}",
            body=body,
            data={"scene_id": sc["id"], "date": sc["date"], "ndvi": mean, "delta": delta, "cloud_cover": sc.get("cloud_cover")},
        ):
            out["alerts"] += 1
        if prev is not None:
            try:
                pscene = sentinel.get_scene(prev.scene_id)
                pstack = indices.read_bands_cached(pscene, g, ["red", "nir", "swir16"])
            except Exception as e:  # noqa: BLE001
                log.info("field %s: previous scene unreadable (%s) — using field means only", f.id, e)
                pstack = None
            for ix, kind, label in (("ndvi", "vegetation_drop", "Vegetation"), ("ndmi", "moisture_drop", "Canopy moisture")):
                thr = th["drop_ndvi"] if ix == "ndvi" else max(th["drop_ndvi"] * 0.8, 0.06)
                d = _drop_area(pstack, stack, ix, thr) if pstack is not None else None
                if d is None:
                    pm = db.scalar(select(IndexObservation.mean).where(IndexObservation.field_id == f.id, IndexObservation.index == ix, IndexObservation.scene_id == prev.scene_id))
                    cm = res[ix]["stats"]["mean"]
                    if pm is None or cm is None or cm - pm > -thr:
                        continue
                    d = {"share_pct": 100.0, "area_ha": round(f.area_ha, 2), "mean_delta": round(cm - pm, 3)}
                if d["share_pct"] < th["drop_area_pct"]:
                    continue
                sev = "critical" if d["share_pct"] >= 25 or d["mean_delta"] <= -0.12 else "warning"
                png = d.pop("_png", None)
                if png:  # the change map for the scouting sheet
                    try:
                        d["scout_key"] = storage.put(f"orgs/{f.org_id}/scouting/{f.id}", png, "png")
                    except Exception:  # noqa: BLE001 - the alert still says where to go
                        pass
                where = f" — {d['area_ha']:.1f} ha ({d['share_pct']:.0f}% of the field)" if d["share_pct"] < 99 else ""
                if _add(
                    db,
                    f.org_id,
                    f"{kind}:{f.id}:{sc['id']}",
                    field_id=f.id,
                    kind=kind,
                    severity=sev,
                    title=f"{label} dropped in {f.name}{where}",
                    body=f"{ix.upper()} fell by {thr:.2f} or more between {prev.acquired_on:%b %d} and {date.fromisoformat(sc['date']):%b %d}. Field average change {d['mean_delta']:+.2f}. Scout the area.",
                    data={**d, "index": ix, "threshold": round(thr, 2), "scene_id": sc["id"], "date": sc["date"], "prev_scene_id": prev.scene_id, "prev_date": prev.acquired_on.isoformat()},
                ):
                    out["alerts"] += 1
        db.commit()
    return out


def _weather_alerts(db: Session, org_id, fields: list[Field], th: dict, today: date) -> int:
    """One forecast per ~10 km cluster of fields."""
    clusters: dict[tuple[float, float], list[Field]] = {}
    for f in fields:
        c = geo.from_db(f.geom).centroid
        clusters.setdefault((round(c.y, 1), round(c.x, 1)), []).append(f)
    n = 0
    for (lat, lon), fs in clusters.items():
        try:
            fc = weather.forecast(db, lat, lon)
        except Exception as e:  # noqa: BLE001 - weather provider down / not configured
            log.info("weather for %s,%s unavailable: %s", lat, lon, e)
            continue
        d = fc.get("daily") or {}
        names = ", ".join(sorted({f.name for f in fs})[:4]) + ("…" if len(fs) > 4 else "")
        for i, day in enumerate((d.get("time") or [])[:3]):
            if date.fromisoformat(day) < today:
                continue
            tmax, tmin = (d.get("temperature_2m_max") or [None])[i], (d.get("temperature_2m_min") or [None])[i]
            wind, rain = (d.get("wind_speed_10m_max") or [None])[i], (d.get("precipitation_sum") or [None])[i]
            when = "today" if day == today.isoformat() else ("tomorrow" if day == (today + timedelta(days=1)).isoformat() else date.fromisoformat(day).strftime("%A"))
            checks = [
                (
                    "heat",
                    tmax is not None and tmax >= th["heat_c"],
                    "critical" if (tmax or 0) >= th["heat_c"] + 3 else "warning",
                    f"Extreme heat {when}: {tmax:.0f} °C" if tmax is not None else "",
                    "Irrigate early morning / night, avoid spraying and field work at midday.",
                ),
                (
                    "frost",
                    tmin is not None and tmin <= th["frost_c"],
                    "critical" if (tmin or 9) <= 0 else "warning",
                    f"Frost risk {when}: {tmin:.0f} °C" if tmin is not None else "",
                    "Protect sensitive crops; consider irrigation before dawn.",
                ),
                ("wind", wind is not None and wind >= th["wind_kmh"], "warning", f"Strong wind {when}: {wind:.0f} km/h" if wind is not None else "", "Postpone spraying; check pivots and shade nets."),
                ("rain", rain is not None and rain >= th["rain_mm"], "warning", f"Heavy rain {when}: {rain:.0f} mm" if rain is not None else "", "Pause irrigation; postpone fertiliser and spraying."),
            ]
            values = {"heat": tmax, "frost": tmin, "wind": wind, "rain": rain}
            for kind, hit, sev, title, advice in checks:
                if hit and _add(
                    db,
                    org_id,
                    f"{kind}:{lat}:{lon}:{day}",
                    field_id=fs[0].id if len(fs) == 1 else None,
                    kind=kind,
                    severity=sev,
                    title=title,
                    body=f"{names}. {advice}",
                    data={"date": day, "lat": lat, "lon": lon, "field_ids": [str(f.id) for f in fs], "value": values[kind], "fields": names},
                ):
                    n += 1
    db.commit()
    return n


def _irrigation_alerts(db: Session, org_id, fields: list[Field], today: date) -> int:
    """Soil-water balance per irrigated field: alert when the root zone has used its readily available water."""
    from app.services import irrigation

    n = 0
    for f in fields:
        if (f.irrigation or "").lower() in ("", "rainfed"):
            continue
        try:
            p = irrigation.plan(db, f, today)
        except Exception as e:  # noqa: BLE001 - weather unavailable
            log.info("irrigation plan for %s unavailable: %s", f.id, e)
            continue
        if p["status"] not in ("irrigate_now", "stress"):
            continue
        w = p["week"]
        sev = "critical" if p["status"] == "stress" else "warning"
        extra = f" ≈ {w['pump_hours']:.0f} pump hours" if w.get("pump_hours") else ""
        if _add(
            db,
            org_id,
            f"irrigation:{f.id}:{today.isoformat()}",
            field_id=f.id,
            kind="irrigation",
            severity=sev,
            title=f"{'Water stress' if sev == 'critical' else 'Irrigate'} {f.name} now — soil water {p['soil']['soil_water_pct']:.0f}%",
            body=f"Root zone used {p['soil']['depletion_mm']:.0f} of {p['soil']['taw_mm']:.0f} mm. This week: {w['gross_mm']:.0f} mm gross ({w['volume_m3']:.0f} m³){extra}.",
            data={"soil": p["soil"], "week": w},
        ):
            n += 1
    db.commit()
    return n


SILENT_HOURS = 24
OVERDUE_DAYS = 2


def _location_alerts(db: Session, org_id, fields: list[Field], today: date) -> int:
    """Alerts about a location's own records: a sensor on the field that stopped reporting, and planned work that is
    late. Each names the field's Location ID; one alert per station per day and one per late job."""
    from app.models import Operation, SensorStation

    by_id = {f.id: f for f in fields}
    now = datetime.now(UTC)
    n = 0
    for s_ in db.scalars(select(SensorStation).where(SensorStation.org_id == org_id, SensorStation.field_id.in_(list(by_id)))).all():
        last = s_.last_communication
        if last is None:
            continue  # never reported: a setup matter, not an outage
        if last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        hours = (now - last).total_seconds() / 3600
        if hours < SILENT_HOURS:
            continue
        f = by_id[s_.field_id]
        name = s_.name or s_.external_id
        if _add(
            db, org_id, f"sensor_silent:{s_.id}:{today.isoformat()}", field_id=f.id, kind="sensor_silent", severity="critical" if hours >= 72 else "warning",
            title=f"{name} on {f.name} ({f.location_id}) has not reported for {hours:.0f} h",
            body=f"Last data {last.strftime('%Y-%m-%d %H:%M')} UTC. Readings for this location are missing until it reports again: check power, signal and the logger.",
            data={"location_id": f.location_id, "station": name, "last_contact": last.isoformat(), "silent_hours": round(hours)},
        ):
            n += 1
    late = db.scalars(
        select(Operation).where(
            Operation.org_id == org_id, Operation.field_id.in_(list(by_id)), Operation.status.in_(("planned", "in_progress")),
            Operation.planned_date.is_not(None), Operation.planned_date <= today - timedelta(days=OVERDUE_DAYS),
        )
    ).all()
    for o in late:
        f = by_id[o.field_id]
        days = (today - o.planned_date).days
        if _add(
            db, org_id, f"operation_overdue:{o.id}", field_id=f.id, kind="operation_overdue", severity="critical" if days >= 7 else "warning",
            title=f"{o.kind.capitalize()} on {f.name} ({f.location_id}) is {days} days late",
            body=f"Planned for {o.planned_date.isoformat()}, not marked done. Mark it done, move it or cancel it.",
            data={"location_id": f.location_id, "operation_id": str(o.id), "operation": o.kind, "planned": o.planned_date.isoformat(), "days_late": days},
        ):
            n += 1
    db.commit()
    return n


def first_scan(field_id: uuid.UUID) -> None:
    """A field that was just drawn or imported: read its recent clear images now, so its satellite analysis shows on the map
    right away instead of after the next scheduled run (or only once someone opens the field). Runs after the response."""
    if not get_settings().monitoring_enabled:
        return
    from app.db.session import SessionLocal

    db = SessionLocal()
    try:
        f = db.get(Field, field_id)
        if f is None or f.status != "active":
            return
        _field_scan(db, f, org_thresholds(db, f.org_id), datetime.now(UTC).date())
        db.commit()
    except Exception:  # noqa: BLE001 - the scheduled run picks it up later
        log.exception("first scan of field %s failed", field_id)
        db.rollback()
    finally:
        db.close()


def scan_org(db: Session, org_id: uuid.UUID, today: date | None = None) -> dict:
    s = get_settings()
    today = today or datetime.now(UTC).date()
    th = org_thresholds(db, org_id)
    fields = list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active").order_by(Field.created_at).limit(s.monitoring_max_fields_per_org)))
    res = {"fields": len(fields), "new_obs": 0, "alerts": 0}
    for f in fields:
        r = _field_scan(db, f, th, today)
        res["new_obs"] += r["new_obs"]
        res["alerts"] += r["alerts"]
    if fields:
        res["alerts"] += _weather_alerts(db, org_id, fields, th, today)
        res["alerts"] += _irrigation_alerts(db, org_id, fields, today)
        res["alerts"] += _location_alerts(db, org_id, fields, today)
    st = db.scalar(select(MonitoringState).where(MonitoringState.org_id == org_id))
    if st is None:
        st = MonitoringState(org_id=org_id)
        db.add(st)
    st.last_run_at, st.last_result = datetime.now(UTC), res
    db.commit()
    try:
        send_emails(db, org_id)
    except Exception:  # noqa: BLE001 - mail problems never break monitoring
        log.exception("alert e-mail failed")
    return res


def scan_all(db: Session) -> dict:
    """Every organisation with fields (suspended ones skipped). Guarded by a Postgres advisory lock."""
    lock = locks.acquire(db, 727301)
    if lock is None:
        return {"skipped": "another worker is running the scan"}
    try:
        orgs = list(db.scalars(select(Organization.id).where(Organization.is_suspended.is_(False), Organization.id.in_(select(Field.org_id).distinct()))))
        out = {"orgs": len(orgs), "alerts": 0, "new_obs": 0}
        for oid in orgs:
            try:
                r = scan_org(db, oid)
                out["alerts"] += r["alerts"]
                out["new_obs"] += r["new_obs"]
            except Exception:  # noqa: BLE001 - one tenant's failure must not stop the others
                db.rollback()
                log.exception("monitoring failed for org %s", oid)
        return out
    finally:
        db.commit()
        locks.release(lock)


# ------------------------------------------------------------------ e-mail
def send_emails(db: Session, org_id: uuid.UUID) -> int:
    from app.services import mailer

    s = get_settings()
    if not mailer.configured(db):
        return 0
    pending = list(db.scalars(select(Alert).where(Alert.org_id == org_id, Alert.emailed_at.is_(None), Alert.severity != "info").order_by(Alert.created_at)))
    if not pending:
        return 0
    users = db.execute(
        select(User.id, User.email, AlertPreference.prefs)
        .join(Membership, Membership.user_id == User.id)
        .outerjoin(AlertPreference, (AlertPreference.user_id == User.id) & (AlertPreference.org_id == org_id))
        .where(Membership.org_id == org_id, User.is_active.is_(True))
    ).all()
    sent = 0
    for _uid, email, prefs in users:
        p = {**DEFAULT_PREFS, **(prefs or {})}
        if not p.get("email"):
            continue
        mine = [a for a in pending if p.get(KIND_FOR_PREF.get(a.kind, a.kind), True)]
        if not mine:
            continue
        subject = mine[0].title if len(mine) == 1 else f"{len(mine)} field alerts — {mine[0].title}"
        lines = [f"• {a.title}\n  {a.body}" for a in mine]
        mailer.send(db, [email], subject, "\n\n".join(lines) + f"\n\nOpen AgroSyntra: {s.public_web_url}/fields\n")
        sent += 1
    now = datetime.now(UTC)
    for a in pending:
        a.emailed_at = now
    db.commit()
    return sent
