"""End-to-end smoke test against the running Docker Compose stack.

    docker compose up -d --build --wait
    Backend/.venv/Scripts/python Platform/scripts/smoke_stack.py          # bin/python on macOS/Linux

Talks to the stack exactly like real clients: web app + /api through nginx (:5173), the API directly (:8000),
the marketing site (:5174) and CORS from the marketing origin. Creates a throwaway account and owner, so run it
against a development stack only.
"""
import json
import subprocess
import sys
import time
import uuid

import httpx

import os

# 127.0.0.1, not "localhost": another local dev server bound to ::1 would otherwise shadow Docker's port mapping.
WEB = f"http://127.0.0.1:{os.environ.get('WEB_PORT', '5173')}"
API = f"http://127.0.0.1:{os.environ.get('API_PORT', '8000')}"
HOME = f"http://127.0.0.1:{os.environ.get('HOMEPAGE_PORT', '5174')}"
HOME_ORIGIN = os.environ.get("HOMEPAGE_ORIGIN", "http://localhost:5174")  # must be listed in CORS_ORIGINS
FIELD = {"type": "Polygon", "coordinates": [[[32.000, 48.500], [32.0068, 48.500], [32.0068, 48.5027], [32.000, 48.5027], [32.000, 48.500]]]}
results: list[tuple[str, bool, str]] = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(f"{'PASS' if cond else 'FAIL'}  {name}{('  — ' + detail) if detail else ''}")
    return cond


def compose(*args, input_=None):
    return subprocess.run(["docker", "compose", *args], capture_output=True, text=True, input=input_, timeout=180)


def main() -> int:
    c = httpx.Client(timeout=60)

    # --- services up
    r = c.get(f"{API}/health")
    check("api /health", r.status_code == 200 and r.json()["status"] == "ok", r.text[:80])
    spec = c.get(f"{API}/api/v1/openapi.json").json()
    check("OpenAPI served", len(spec["paths"]) >= 90, f"{len(spec['paths'])} paths")
    r = c.get(WEB)
    check("web app index (nginx)", r.status_code == 200 and '<div id="root">' in r.text)
    r = c.get(f"{WEB}/fields/some-deep-link")
    check("web SPA deep-link fallback", r.status_code == 200 and '<div id="root">' in r.text)
    check("web security headers", r.headers.get("x-frame-options") == "DENY" and r.headers.get("x-content-type-options") == "nosniff")
    r = c.get(HOME)
    check("homepage index (production build)", r.status_code == 200 and "<title>AgroSyntra" in r.text and "@vite/client" not in r.text,
          "" if "<title>AgroSyntra" in r.text else f"port serves something else: {r.text[:80]!r}")

    # --- public pricing through the proxy + CORS for the marketing site
    plans = c.get(f"{WEB}/api/v1/plans").json()
    check("plans via nginx /api proxy", [p["code"] for p in plans] == ["free", "basic", "professional", "enterprise"])
    r = c.options(f"{API}/api/v1/plans", headers={"Origin": HOME_ORIGIN, "Access-Control-Request-Method": "GET"})
    check("CORS preflight from homepage origin", r.headers.get("access-control-allow-origin") == HOME_ORIGIN, r.headers.get("access-control-allow-origin", "none"))
    r = c.options(f"{API}/api/v1/plans", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    check("CORS rejects unknown origin", "access-control-allow-origin" not in r.headers)

    # --- account lifecycle through the web origin (same path the browser uses)
    email = f"smoke-{uuid.uuid4().hex[:8]}@example.com"
    r = c.post(f"{WEB}/api/v1/auth/register", json={"email": email, "password": "smoke-password-123", "full_name": "Smoke", "org_name": "Smoke Farm"},
               headers={"X-Client-Platform": "web"})
    check("register", r.status_code == 201, r.text[:120])
    tok = r.json()["access_token"]
    me = c.get(f"{WEB}/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()
    org = me["memberships"][0]["org_id"]
    h = {"Authorization": f"Bearer {tok}", "X-Org-Id": org, "X-Client-Platform": "android"}
    r = c.post(f"{WEB}/api/v1/fields", headers=h, json={"name": "Smoke field", "geometry": FIELD})
    check("create field (PostGIS)", r.status_code == 201 and 14 < r.json()["area_ha"] < 16, r.text[:120])
    fid = r.json()["id"]
    b = c.get(f"{WEB}/api/v1/billing", headers=h).json()
    check("free plan + 20 credits provisioned", b["plan"]["code"] == "free" and b["wallet"]["balance"] == 20)

    # --- live Sentinel-2 through the containerized API (rasterio/GDAL inside the image)
    scenes = c.get(f"{WEB}/api/v1/fields/{fid}/scenes?start=2026-07-01&end=2026-08-31&max_cloud=10", headers=h)
    ok = check("Sentinel-2 scene search", scenes.status_code == 200 and len(scenes.json()) > 0, f"{len(scenes.json()) if scenes.status_code == 200 else scenes.text[:100]} scenes")
    if ok:
        r = c.post(f"{WEB}/api/v1/fields/{fid}/analysis", headers=h, json={"scene_id": scenes.json()[0]["id"], "index": "ndvi"}, timeout=180)
        check("NDVI analysis in container", r.status_code == 200 and r.json()["mean"] is not None and 0 < r.json()["mean"] < 1, r.text[:160])
        if r.status_code == 200:
            img = c.get(f"{WEB}{r.json()['image_url']}", headers=h)
            check("index PNG from storage volume", img.status_code == 200 and img.content[:4] == b"\x89PNG")
            check("credit deducted", c.get(f"{WEB}/api/v1/billing", headers=h).json()["wallet"]["balance"] == 19)

    # --- weather (provider from .env)
    r = c.get(f"{WEB}/api/v1/fields/{fid}/weather", headers=h)
    if r.status_code == 200:
        w = r.json()
        check(f"weather ({w['provider']})", w["current"] is not None and len(w["daily"]["time"]) >= 5, f"{w['provider']}, {w['step_hours']}h steps")
    else:
        check("weather", False, f"{r.status_code} {r.text[:160]}")

    # --- owner CLI inside the api container + owner-only admin API
    owner = f"owner-{uuid.uuid4().hex[:6]}@example.com"
    p = compose("exec", "-T", "-e", "AGS_OWNER_PASSWORD=owner-password-123", "api", "python", "-m", "app.cli", "create-owner", owner)
    check("create-owner CLI in container", p.returncode == 0 and "owner ready" in p.stdout, (p.stdout + p.stderr).strip()[-160:])
    ot = c.post(f"{API}/api/v1/auth/login", json={"email": owner, "password": "owner-password-123"}).json().get("access_token")
    oh = {"Authorization": f"Bearer {ot}"}
    ov = c.get(f"{API}/api/v1/admin/overview", headers=oh)
    check("admin overview (owner)", ov.status_code == 200 and ov.json()["organizations"] >= 2, ov.text[:120])
    check("admin forbidden for tenant user", c.get(f"{API}/api/v1/admin/overview", headers=h).status_code == 403)
    usage = c.get(f"{API}/api/v1/admin/analytics/usage", headers=oh).json()
    check("usage tagged by platform", any(x["platform"] == "android" for x in usage["by_platform"]) or not ok, json.dumps(usage["by_platform"]))

    # --- renewals worker container
    logs = compose("logs", "renewals", "--no-log-prefix")
    check("renewals worker ran", "'renewed'" in logs.stdout and "database ready" in logs.stdout, logs.stdout.strip().splitlines()[-1] if logs.stdout.strip() else logs.stderr[-120:])
    p = compose("exec", "-T", "api", "alembic", "current")
    check("alembic at head", "0003_zone_homogeneity (head)" in p.stdout, p.stdout.strip())

    failed = [n for n, ok_, _ in results if not ok_]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed" + (f"; failed: {failed}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    t = time.time()
    code = main()
    print(f"{time.time() - t:.0f}s")
    sys.exit(code)
