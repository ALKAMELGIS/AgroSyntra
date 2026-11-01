"""Integration tests against a real PostGIS database."""
from datetime import UTC, datetime, timedelta

import numpy as np

from tests.conftest import FIELD, needs_db

pytestmark = needs_db


# ------------------------------------------------------------------ milestone 1: identity & tenancy
def test_register_login_refresh_rotation(client, make_account):
    a = make_account(email="farmer@example.com")
    r = client.post("/api/v1/auth/login", json={"email": "FARMER@example.com", "password": "super-secret-pass"})
    assert r.status_code == 200
    rt = r.json()["refresh_token"]
    r2 = client.post("/api/v1/auth/refresh", json={"refresh_token": rt})
    assert r2.status_code == 200
    # reusing the rotated token is rejected and revokes the family
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": rt}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": r2.json()["refresh_token"]}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": a.email, "password": "nope-nope-nope"}).status_code == 401
    assert client.post("/api/v1/auth/register", json={"email": a.email, "password": "another-password", "org_name": "Other farm"}).status_code == 409


def test_login_rate_limit(client, make_account):
    a = make_account()
    codes = [client.post("/api/v1/auth/login", json={"email": a.email, "password": "wrong-password"}).status_code for _ in range(12)]
    assert 429 in codes


def test_new_org_gets_free_plan_and_credits(client, make_account):
    a = make_account()
    b = client.get("/api/v1/billing", headers=a.h).json()
    assert b["plan"]["code"] == "free"
    assert b["wallet"]["balance"] == 20


def test_tenant_isolation(client, make_account):
    a, b = make_account("A farm"), make_account("B farm")
    f = client.post("/api/v1/fields", headers=a.h, json={"name": "North", "geometry": FIELD})
    assert f.status_code == 201, f.text
    fid = f.json()["id"]
    assert 14 < f.json()["area_ha"] < 16
    # B cannot read, update or delete A's field — and gets 404 (no existence leak)
    assert client.get(f"/api/v1/fields/{fid}", headers=b.h).status_code == 404
    assert client.patch(f"/api/v1/fields/{fid}", headers=b.h, json={"name": "pwned"}).status_code == 404
    assert client.delete(f"/api/v1/fields/{fid}", headers=b.h).status_code == 404
    assert client.get("/api/v1/fields", headers=b.h).json() == []
    # B cannot act inside A's org by spoofing the header
    spoof = {"Authorization": b.h["Authorization"], "X-Org-Id": a.org_id}
    assert client.get("/api/v1/fields", headers=spoof).status_code == 404
    assert client.get("/api/v1/fields", headers={"Authorization": b.h["Authorization"]}).status_code == 403


def test_rbac_viewer_cannot_write(client, make_account):
    owner = make_account("Team farm")
    viewer = make_account("Viewer home")
    inv = client.post("/api/v1/orgs/current/invitations", headers=owner.h, json={"email": viewer.email, "role": "viewer"})
    assert inv.status_code == 201, inv.text
    acc = client.post("/api/v1/invitations/accept", headers={"Authorization": viewer.h["Authorization"]}, json={"token": inv.json()["token"]})
    assert acc.status_code == 200
    vh = {"Authorization": viewer.h["Authorization"], "X-Org-Id": owner.org_id}
    assert client.get("/api/v1/fields", headers=vh).status_code == 200
    assert client.post("/api/v1/fields", headers=vh, json={"name": "x", "geometry": FIELD}).status_code == 403
    assert client.post("/api/v1/billing/change-plan", headers=vh, json={"plan_code": "basic"}).status_code == 403
    # owner promotes to operator → can write notes but not fields
    uid = next(m["user_id"] for m in client.get("/api/v1/orgs/current/members", headers=owner.h).json() if m["email"] == viewer.email)
    assert client.patch(f"/api/v1/orgs/current/members/{uid}", headers=owner.h, json={"role": "operator"}).status_code == 200
    assert client.post("/api/v1/notes", headers=vh, json={"lon": 32.003, "lat": 48.501, "category": "pest", "text": "aphids"}).status_code == 201
    # last owner cannot be demoted
    me_id = next(m["user_id"] for m in client.get("/api/v1/orgs/current/members", headers=owner.h).json() if m["email"] == owner.email)
    assert client.patch(f"/api/v1/orgs/current/members/{me_id}", headers=owner.h, json={"role": "viewer"}).status_code == 409


# ------------------------------------------------------------------ milestone 2: GIS core
def test_fields_crud_seasons_and_limits(client, make_account):
    a = make_account()
    s = client.post("/api/v1/seasons", headers=a.h, json={"name": "Season '26", "start_date": "2025-09-01", "end_date": "2026-08-31"}).json()
    f = client.post("/api/v1/fields", headers=a.h, json={"name": "05kl", "geometry": FIELD}).json()
    r = client.put(f"/api/v1/fields/{f['id']}/crops", headers=a.h, json={"season_id": s["id"], "crop": "Corn, grain", "variety": "P9911"})
    assert r.status_code == 200
    listed = client.get(f"/api/v1/fields?season_id={s['id']}", headers=a.h).json()
    assert listed[0]["crops"][0]["crop"] == "Corn, grain"
    # free plan: max 100 ha total → a ~15 ha field ×7 exceeds it
    codes = [client.post("/api/v1/fields", headers=a.h, json={"name": f"F{i}", "geometry": FIELD}).status_code for i in range(7)]
    assert 403 in codes
    bad = client.post("/api/v1/fields", headers=a.h, json={"name": "bad", "geometry": {"type": "Point", "coordinates": [1, 2]}})
    assert bad.status_code == 400
    exp = client.get("/api/v1/fields/export.geojson", headers=a.h)
    assert exp.status_code == 200 and exp.json()["type"] == "FeatureCollection"


def test_import_geojson(client, make_account):
    a = make_account()
    fc = '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"Imported"},"geometry":' + __import__("json").dumps(FIELD) + "}]}"
    r = client.post("/api/v1/fields/import", headers=a.h, files={"file": ("fields.geojson", fc, "application/geo+json")})
    assert r.status_code == 201, r.text
    assert r.json()[0]["name"] == "Imported"


# ------------------------------------------------------------------ milestone 3/4: metered analysis & credits
def _fake_analysis(monkeypatch, fail=False):
    from app.services import indices, sentinel

    scene = {"id": "S2A_TEST_20260601_0_L2A", "date": "2026-06-01", "cloud_cover": 3.0, "assets": {}}
    monkeypatch.setattr(sentinel, "get_scene", lambda sid: scene)

    def analyze(sc, g, index, stretch="absolute"):
        if fail:
            raise RuntimeError("COG read failed")
        v = np.full((5, 5), 0.62, np.float32)
        valid = np.ones((5, 5), bool)
        return {"stats": indices.statistics(v, valid, valid), "png": indices.colorize(v, valid, indices.RAMPS["ndvi"], 0, 0.9),
                "corners": [[32, 48.6], [32.1, 48.6], [32.1, 48.5], [32, 48.5]], "range": [0, 0.9]}

    monkeypatch.setattr(indices, "analyze", analyze)
    return scene


def test_analysis_deducts_credits_and_caches(client, make_account, monkeypatch):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "N", "geometry": FIELD}).json()["id"]
    scene = _fake_analysis(monkeypatch)
    r = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": scene["id"], "index": "ndvi"})
    assert r.status_code == 200, r.text
    assert r.json()["mean"] == 0.62
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 19
    img = client.get(r.json()["image_url"], headers=a.h)
    assert img.status_code == 200 and img.content[:4] == b"\x89PNG"
    # cached: no second charge
    client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": scene["id"], "index": "ndvi"})
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 19
    obs = client.get(f"/api/v1/fields/{fid}/observations?index=ndvi", headers=a.h).json()
    assert len(obs) == 1
    assert client.get("/api/v1/fields", headers=a.h).json()[0]["latest_ndvi"] == 0.62
    # free plan lacks NDMI
    assert client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": scene["id"], "index": "ndmi"}).status_code == 403


def test_failed_analysis_refunds_credits(client, make_account, monkeypatch):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "N", "geometry": FIELD}).json()["id"]
    scene = _fake_analysis(monkeypatch, fail=True)
    try:
        client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": scene["id"], "index": "ndvi"})
    except RuntimeError:
        pass
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 20
    kinds = [t["kind"] for t in client.get("/api/v1/billing/credits/transactions", headers=a.h).json()]
    assert kinds[:2] == ["refund", "charge"]


def test_insufficient_credits_returns_402(client, make_account, monkeypatch, db):
    from app.services import credits

    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "N", "geometry": FIELD}).json()["id"]
    import uuid
    credits.post(db, uuid.UUID(a.org_id), -20, "adjustment", note="drain")
    db.commit()
    scene = _fake_analysis(monkeypatch)
    r = client.post(f"/api/v1/fields/{fid}/analysis", headers=a.h, json={"scene_id": scene["id"], "index": "ndvi"})
    assert r.status_code == 402


# ------------------------------------------------------------------ milestone 4: zones → prescription → sampling
def _seed_zone_map(db, org_id, field_id):
    import uuid

    from shapely.geometry import MultiPolygon, Polygon

    from app.models import Zone, ZoneMap
    from app.services import geo

    zm = ZoneMap(org_id=uuid.UUID(org_id), field_id=uuid.UUID(field_id), name="Zones", source="productivity", n_zones=2, scenes=[])
    db.add(zm)
    db.flush()
    halves = [Polygon([(32.0, 48.5), (32.0034, 48.5), (32.0034, 48.5027), (32.0, 48.5027)]),
              Polygon([(32.0034, 48.5), (32.0068, 48.5), (32.0068, 48.5027), (32.0034, 48.5027)])]
    for i, h in enumerate(halves, 1):
        mp = MultiPolygon([h])
        db.add(Zone(org_id=zm.org_id, zone_map_id=zm.id, zone_class=i, geom=geo.to_db(mp), area_ha=round(geo.area_ha(mp), 4), mean_value=0.8 + 0.2 * i))
    db.commit()
    return str(zm.id)


def test_prescription_and_sampling_flow(client, make_account, owner, db):
    a = make_account()
    # upgrade to professional via manual invoice paid by platform owner
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "professional", "method": "manual"}).json()
    assert r["status"] == "pending_payment"
    inv_id = r["invoice"]["id"]
    assert client.post(f"/api/v1/admin/invoices/{inv_id}/mark-paid", headers=owner.h, json={"reference": "BANK-123"}).status_code == 200
    b = client.get("/api/v1/billing", headers=a.h).json()
    assert b["plan"]["code"] == "professional" and b["wallet"]["balance"] == 1020

    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "05kl", "geometry": FIELD}).json()["id"]
    zm_id = _seed_zone_map(db, a.org_id, fid)
    rx = client.post(f"/api/v1/fields/{fid}/prescriptions", headers=a.h, json={
        "zone_map_id": zm_id, "name": "Planting", "kind": "planting",
        "products": [{"name": "Seed", "unit": "seeds/ha", "standard_rate": 70000, "rates": {"1": 68000, "2": 86000}}]})
    assert rx.status_code == 201, rx.text
    p = rx.json()["summary"]["products"][0]
    assert p["total"] > 0 and p["flat_rate_total"] > 0
    shp = client.get(f"/api/v1/prescriptions/{rx.json()['id']}/export?format=shp", headers=a.h)
    assert shp.status_code == 200 and shp.headers["content-type"] == "application/zip"

    plan = client.post(f"/api/v1/fields/{fid}/sampling-plans", headers=a.h, json={"strategy": "zones", "zone_map_id": zm_id, "points_per_zone": 3, "buffer_m": 8})
    assert plan.status_code == 201, plan.text
    pts = plan.json()["points"]
    assert len(pts) == 6 and pts[0]["number"] == 1
    up = client.patch(f"/api/v1/sample-points/{pts[0]['id']}", headers=a.h, json={"results": {"ph": 5.5, "p": 12}, "collected_lon": 32.001, "collected_lat": 48.501})
    assert up.status_code == 200 and up.json()["status"] == "analyzed"
    detail = client.get(f"/api/v1/sampling-plans/{plan.json()['id']}", headers=a.h).json()
    assert any(r["topic"] == "liming" for r in detail["recommendations"])
    csv = client.get(f"/api/v1/sampling-plans/{plan.json()['id']}/export?format=csv", headers=a.h)
    assert csv.status_code == 200 and "number,zone,lon,lat" in csv.text
    grid = client.post(f"/api/v1/fields/{fid}/sampling-plans", headers=a.h, json={"strategy": "grid", "cell_size_ha": 3})
    assert grid.status_code == 201 and grid.json()["point_count"] >= 3


def test_trials_and_operations(client, make_account, owner):
    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "professional", "method": "manual"}).json()
    client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={})
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "T", "geometry": FIELD}).json()["id"]
    t = client.post("/api/v1/trials", headers=a.h, json={"field_id": fid, "name": "N rate trial"}).json()
    t = client.post(f"/api/v1/trials/{t['id']}/treatments", headers=a.h, json={"name": "Control", "is_control": True}).json()
    t = client.post(f"/api/v1/trials/{t['id']}/treatments", headers=a.h, json={"name": "N+30"}).json()
    ctrl, trt = t["treatments"][0]["id"], t["treatments"][1]["id"]
    plot = {"type": "Polygon", "coordinates": [[[32.001, 48.501], [32.002, 48.501], [32.002, 48.502], [32.001, 48.502], [32.001, 48.501]]]}
    t = client.post(f"/api/v1/trials/{t['id']}/plots", headers=a.h, json={"treatment_id": ctrl, "label": "P1", "geometry": plot}).json()
    t = client.post(f"/api/v1/trials/{t['id']}/plots", headers=a.h, json={"treatment_id": trt, "label": "P2", "geometry": plot}).json()
    p1, p2 = t["plots"][0]["id"], t["plots"][1]["id"]
    client.post(f"/api/v1/trials/{t['id']}/observations", headers=a.h, json={"plot_id": p1, "observed_on": "2026-08-01", "metric": "yield_t_ha", "value": 8.0})
    t = client.post(f"/api/v1/trials/{t['id']}/observations", headers=a.h, json={"plot_id": p2, "observed_on": "2026-08-01", "metric": "yield_t_ha", "value": 8.8}).json()
    res = {r["treatment_id"]: r for r in t["results"]}
    assert res[trt]["vs_control_pct"] == 10.0
    outside = {"type": "Polygon", "coordinates": [[[33, 49], [33.01, 49], [33.01, 49.01], [33, 49]]]}
    assert client.post(f"/api/v1/trials/{t['id']}/plots", headers=a.h, json={"treatment_id": trt, "label": "X", "geometry": outside}).status_code == 400

    op = client.post("/api/v1/operations", headers=a.h, json={"field_id": fid, "kind": "spraying", "planned_date": "2026-06-10",
                                                               "inputs": [{"product": "Fungicide", "rate": 1.2, "unit": "l/ha"}]})
    assert op.status_code == 201
    assert client.get(f"/api/v1/operations?field_id={fid}", headers=a.h).json()[0]["kind"] == "spraying"
    pdf = client.get(f"/api/v1/fields/{fid}/report.pdf", headers=a.h)
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    # field report in every format and language
    import io as _io

    from docx import Document as _Doc
    from openpyxl import load_workbook as _lwb
    for lang in ("en", "ar"):
        r = client.get(f"/api/v1/fields/{fid}/report", headers=a.h, params={"format": "pdf", "lang": lang})
        assert r.status_code == 200 and r.content[:4] == b"%PDF"
        dx = client.get(f"/api/v1/fields/{fid}/report", headers=a.h, params={"format": "docx", "lang": lang})
        cells = " ".join(c.text for t_ in _Doc(_io.BytesIO(dx.content)).tables for row in t_.rows for c in row.cells)
        assert ("Field report" if lang == "en" else "تقرير الحقل") in cells
        wb = _lwb(_io.BytesIO(client.get(f"/api/v1/fields/{fid}/report", headers=a.h, params={"format": "xlsx", "lang": lang}).content))
        assert wb.worksheets[0].sheet_view.rightToLeft == (lang == "ar") and ("Operations" if lang == "en" else "العمليات") in wb.sheetnames
    assert client.get(f"/api/v1/fields/{fid}/report", headers=a.h, params={"format": "odt"}).status_code == 422


def test_note_photo_upload(client, make_account):
    a = make_account()
    n = client.post("/api/v1/notes", headers=a.h, json={"lon": 32.003, "lat": 48.501, "category": "pest", "subcategory": "Stink bugs", "text": "Nymphs on leaf undersides"}).json()
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 64
    r = client.post(f"/api/v1/notes/{n['id']}/photos", headers=a.h, files={"file": ("p.png", png, "image/png")})
    assert r.status_code == 200 and len(r.json()["photos"]) == 1
    assert client.get(r.json()["photos"][0], headers=a.h).content == png
    assert client.post(f"/api/v1/notes/{n['id']}/photos", headers=a.h, files={"file": ("x.exe", b"MZ", "application/octet-stream")}).status_code == 400


def test_note_offline_idempotency_resolve_and_filters(client, make_account):
    import uuid as _uuid

    a = make_account()
    cid = str(_uuid.uuid4())
    body = {"lon": 32.003, "lat": 48.501, "category": "weed", "text": "Patch of nutsedge", "severity": 2, "client_id": cid}
    r1 = client.post("/api/v1/notes", headers=a.h, json=body)
    r2 = client.post("/api/v1/notes", headers=a.h, json=body)  # the phone retries after a lost response
    assert r1.status_code == 201 and r2.status_code == 200 and r1.json()["id"] == r2.json()["id"]
    n = r1.json()
    assert n["status"] == "open" and n["severity"] == 2 and n["author_name"]
    assert len(client.get("/api/v1/notes", headers=a.h).json()) == 1
    r = client.patch(f"/api/v1/notes/{n['id']}", headers=a.h, json={"status": "resolved"})
    assert r.status_code == 200 and r.json()["status"] == "resolved" and r.json()["resolved_at"] and r.json()["text"] == "Patch of nutsedge"
    assert client.get("/api/v1/notes?status=open", headers=a.h).json() == []
    assert len(client.get("/api/v1/notes?status=resolved", headers=a.h).json()) == 1
    r = client.patch(f"/api/v1/notes/{n['id']}", headers=a.h, json={"status": "open", "lon": 32.004, "lat": 48.502})
    assert r.json()["status"] == "open" and r.json()["resolved_at"] is None and abs(r.json()["lon"] - 32.004) < 1e-9
    other = make_account()
    assert client.post("/api/v1/notes", headers=other.h, json=body).status_code == 201  # client ids are per organisation


# ------------------------------------------------------------------ milestone 6/7: billing & owner admin
def test_admin_requires_superadmin(client, make_account):
    a = make_account()
    assert client.get("/api/v1/admin/overview", headers=a.h).status_code == 403
    assert client.get("/api/v1/admin/overview").status_code == 401


def test_admin_pricing_credits_refunds_and_audit(client, make_account, owner):
    a = make_account()
    plans = {p["code"]: p for p in client.get("/api/v1/admin/plans", headers=owner.h).json()}
    r = client.patch(f"/api/v1/admin/plans/{plans['basic']['id']}", headers=owner.h, json={"price_monthly_cents": 2500})
    assert r.status_code == 200
    assert next(p for p in client.get("/api/v1/plans").json() if p["code"] == "basic")["price_monthly_cents"] == 2500
    assert client.patch(f"/api/v1/admin/plans/{plans['free']['id']}", headers=owner.h, json={"is_active": False}).status_code == 409

    adj = client.post(f"/api/v1/admin/organizations/{a.org_id}/credits", headers=owner.h, json={"amount": 50, "note": "Goodwill"})
    assert adj.status_code == 200 and adj.json()["balance_after"] == 70

    pack = client.get("/api/v1/credit-packs").json()[0]
    buy = client.post(f"/api/v1/billing/credit-packs/{pack['id']}/buy", headers=a.h, json={"method": "manual"}).json()
    pay = client.post(f"/api/v1/admin/invoices/{buy['invoice']['id']}/mark-paid", headers=owner.h, json={"reference": "WIRE"}).json()
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 70 + pack["credits"]
    # paying twice is idempotent
    assert client.post(f"/api/v1/admin/invoices/{buy['invoice']['id']}/mark-paid", headers=owner.h, json={}).status_code == 200
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 70 + pack["credits"]
    ref = client.post(f"/api/v1/admin/payments/{pay['id']}/refund", headers=owner.h, json={"reason": "Customer request"})
    assert ref.status_code == 200, ref.text
    assert ref.json()["credits_reversed"] == pack["credits"]
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 70
    inv = client.get("/api/v1/billing/invoices", headers=a.h).json()[0]
    assert inv["status"] == "refunded"
    assert client.get(f"/api/v1/billing/invoices/{inv['id']}/pdf", headers=a.h).content[:4] == b"%PDF"

    audit = client.get("/api/v1/admin/audit?action=admin.", headers=owner.h).json()
    assert {"admin.plan_updated", "admin.credits_adjusted", "admin.invoice_marked_paid"} <= {x["action"] for x in audit["items"]}
    ov = client.get("/api/v1/admin/overview", headers=owner.h).json()
    assert ov["organizations"] >= 2
    us = client.get("/api/v1/admin/analytics/usage", headers=owner.h)
    assert us.status_code == 200
    orgs = client.get(f"/api/v1/admin/organizations?q={a.org_id[:0]}Green", headers=owner.h).json()
    assert orgs["total"] >= 1
    sus = client.patch(f"/api/v1/admin/organizations/{a.org_id}", headers=owner.h, json={"is_suspended": True})
    assert sus.status_code == 200
    assert client.get("/api/v1/fields", headers=a.h).status_code == 403


def test_renewals_free_paid_and_downgrade(client, make_account, owner, db):
    import uuid

    from app.models import Subscription
    from app.services import billing

    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "basic", "method": "manual"}).json()
    client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={})
    sub = db.query(Subscription).filter_by(org_id=uuid.UUID(a.org_id), status="active").one()
    sub.current_period_end = datetime.now(UTC) - timedelta(hours=1)
    db.commit()
    stats = billing.run_renewals(db)
    db.commit()
    assert stats["invoiced"] >= 1
    db.refresh(sub)
    assert sub.status == "past_due"
    # after the grace period, unpaid renewal downgrades to free
    stats = billing.run_renewals(db, at=datetime.now(UTC) + timedelta(days=billing.GRACE_DAYS + 1))
    db.commit()
    db.refresh(sub)
    assert client.get("/api/v1/billing", headers=a.h).json()["plan"]["code"] == "free"


def test_cancel_at_period_end(client, make_account, owner, db):
    import uuid

    from app.models import Subscription
    from app.services import billing

    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "basic"}).json()
    client.post(f"/api/v1/admin/invoices/{r['invoice']['id']}/mark-paid", headers=owner.h, json={})
    assert client.post("/api/v1/billing/cancel", headers=a.h).json()["cancel_at_period_end"] is True
    sub = db.query(Subscription).filter_by(org_id=uuid.UUID(a.org_id), status="active").one()
    sub.current_period_end = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    billing.run_renewals(db)
    db.commit()
    assert client.get("/api/v1/billing", headers=a.h).json()["plan"]["code"] == "free"


def test_stripe_webhook_rejects_unsigned(client):
    r = client.post("/api/v1/billing/stripe/webhook", content=b"{}", headers={"Stripe-Signature": "t=1,v1=bad"})
    assert r.status_code == 400


def test_platform_header_recorded(client, make_account, owner, monkeypatch):
    a = make_account()
    fid = client.post("/api/v1/fields", headers=a.h, json={"name": "N", "geometry": FIELD}).json()["id"]
    scene = _fake_analysis(monkeypatch)
    client.post(f"/api/v1/fields/{fid}/analysis", headers={**a.h, "X-Client-Platform": "android"}, json={"scene_id": scene["id"], "index": "ndvi"})
    plats = {p["platform"] for p in client.get("/api/v1/admin/analytics/usage", headers=owner.h).json()["by_platform"]}
    assert "android" in plats
