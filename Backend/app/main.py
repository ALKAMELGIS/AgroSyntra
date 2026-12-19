import asyncio
import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.db.session import engine
from app.services import error_reports

settings = get_settings()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.database_url.startswith("sqlite"):  # one file, created / brought up to date on start
        from app.db.session import engine as _eng
        from app.db.sqlite_support import ensure_schema

        ensure_schema(_eng)
        if settings.local_owner:
            try:
                from app.db.session import SessionLocal as _S
                from app.services.billing import ensure_local_owner

                with _S() as _db:
                    who = ensure_local_owner(_db)
                if who:
                    logging.getLogger("agrosyntra").info("installation owner: %s (admin, top plan)", who)
            except Exception:  # noqa: BLE001 - never block startup
                logging.getLogger("agrosyntra").exception("owner setup skipped")
        try:  # leftovers of fields deleted by older versions
            from app.db.session import SessionLocal as _S2
            from app.services.field_purge import purge_orphans

            with _S2() as _db:
                purge_orphans(_db)
        except Exception:  # noqa: BLE001 - never block startup
            logging.getLogger("agrosyntra").exception("orphan cleanup skipped")
        if settings.env != "test":
            from app.services import self_restart

            self_restart.watch()  # an update to the code restarts this server by itself
    try:  # fields made before Location IDs existed get theirs (the SQLite path adds the column without numbering it)
        from app.db.session import SessionLocal as _S3
        from app.models.agro import backfill_location_ids

        with _S3() as _db:
            n = backfill_location_ids(_db)
        if n:
            logging.getLogger("agrosyntra").info("gave Location IDs to %d field(s)", n)
    except Exception:  # noqa: BLE001 - never block startup (e.g. database not migrated yet)
        logging.getLogger("agrosyntra").exception("Location ID backfill skipped")
    try:
        from app.services.jobs import recover_interrupted

        n = recover_interrupted()
        if n:
            logging.getLogger("agrosyntra.jobs").warning("recovered %d interrupted job(s)", n)
    except Exception:  # noqa: BLE001 - never block startup (e.g. database not migrated yet)
        logging.getLogger("agrosyntra.jobs").exception("job recovery skipped")
    tasks = []
    if settings.monitoring_enabled and settings.env != "test":
        tasks.append(asyncio.create_task(_monitoring_loop()))
        tasks.append(asyncio.create_task(_fleet_loop()))
        tasks.append(asyncio.create_task(_reports_loop()))
        tasks.append(asyncio.create_task(_deere_loop()))
        tasks.append(asyncio.create_task(_sensors_loop()))
    if settings.env != "test":  # money and account emails run even where satellite monitoring is off
        tasks.append(asyncio.create_task(_billing_loop()))
    yield
    for t in tasks:
        t.cancel()


async def _fleet_loop() -> None:
    """Pull connectors (Traccar, John Deere, Trimble, REST) every `fleet_poll_seconds` (push sources arrive on their own), then check fleet alerts."""
    log = logging.getLogger("agrosyntra.fleet")
    await asyncio.sleep(20)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services.fleet.alerts import check_all
                from app.services.fleet.field_ops import import_all
                from app.services.fleet.service import sync_all
                from app.services.fleet.sessions import detect_all

                db = SessionLocal()
                try:
                    r = sync_all(db, settings.fleet_poll_seconds)
                    r["alerts"] = check_all(db)
                    r["sessions"] = detect_all(db)
                    r["field_ops"] = import_all(db)  # every 6 h per connection
                    return r
                finally:
                    db.close()

            await asyncio.to_thread(run)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("fleet sync failed")
        await asyncio.sleep(max(15, settings.fleet_poll_seconds))


async def _deere_loop() -> None:
    """John Deere Operations Center: every 5 minutes, sync the connected accounts whose automatic sync is due."""
    log = logging.getLogger("agrosyntra.deere")
    await asyncio.sleep(90)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services import locks
                from app.services.deere.sync import sync_due

                db = SessionLocal()
                lock = locks.acquire(db, 727311)
                if lock is None:
                    db.close()
                    return {"skipped": True}
                try:
                    return sync_due(db)
                finally:
                    locks.release(lock)
                    db.close()

            r = await asyncio.to_thread(run)
            if r.get("synced"):
                log.info("john deere: %s", r)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("john deere sync failed")
        await asyncio.sleep(300)


async def _sensors_loop() -> None:
    """Sensor networks (FieldClimate / METOS): refresh stations and their latest readings every 30 minutes."""
    log = logging.getLogger("agrosyntra.sensors")
    await asyncio.sleep(120)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services import locks
                from app.services.sensors.sync import sync_due

                db = SessionLocal()
                lock = locks.acquire(db, 727312)
                if lock is None:
                    db.close()
                    return {"skipped": True}
                try:
                    return sync_due(db)
                finally:
                    locks.release(lock)
                    db.close()

            r = await asyncio.to_thread(run)
            if r.get("synced"):
                log.info("sensors: %s", r)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("sensor sync failed")
        await asyncio.sleep(600)


async def _reports_loop() -> None:
    """Every 5 minutes: scheduled report e-mails, new alerts to WhatsApp, and the daily weather brief at each person's hour."""
    log = logging.getLogger("agrosyntra.reports")
    await asyncio.sleep(60)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services.notify import dispatch_alerts, send_briefs
                from app.services.report_delivery import run_due

                db = SessionLocal()
                try:
                    out = {"reports": run_due(db)}
                    for name, fn in (("whatsapp", dispatch_alerts), ("weather_brief", send_briefs)):
                        try:
                            out[name] = fn(db)
                        except Exception:  # noqa: BLE001 - one channel failing never stops the others
                            db.rollback()
                            log.exception("%s failed", name)
                    return out
                finally:
                    db.close()

            r = await asyncio.to_thread(run)
            if any(isinstance(v, dict) and (v.get("sent") or v.get("failed")) for v in r.values()):
                log.info("deliveries: %s", r)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("scheduled reports failed")
        await asyncio.sleep(300)


async def _billing_loop() -> None:
    """Renewals, trial ends and reminders, failed-payment notices, deletions after their grace (services.lifecycle), hourly."""
    log = logging.getLogger("agrosyntra.lifecycle")
    await asyncio.sleep(90)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services import lifecycle

                db = SessionLocal()
                try:
                    r = lifecycle.run(db)
                    db.commit()
                    return r
                finally:
                    db.close()

            r = await asyncio.to_thread(run)
            if any(r.values()):
                log.info("lifecycle: %s", r)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("lifecycle run failed")
        await asyncio.sleep(3600)


async def _monitoring_loop() -> None:
    """New Sentinel-2 images + weather → alerts, every `monitoring_interval_hours` (first run 2 minutes after start)."""
    log = logging.getLogger("agrosyntra.monitoring")
    await asyncio.sleep(120)
    while True:
        try:

            def run() -> dict:
                from app.db.session import SessionLocal
                from app.services.monitoring import scan_all

                db = SessionLocal()
                try:
                    return scan_all(db)
                finally:
                    db.close()

            log.info("monitoring run: %s", await asyncio.to_thread(run))
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("monitoring run failed")
        await asyncio.sleep(max(0.25, settings.monitoring_interval_hours) * 3600)


app = FastAPI(
    lifespan=lifespan,
    title=settings.app_name,
    version="1.0.0",
    description="AgroSyntra precision-agriculture platform API. Authenticate with `Authorization: Bearer <token>` and select a tenant with `X-Org-Id`.",
    openapi_url=f"{settings.api_prefix}/openapi.json",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    expose_headers=["X-Corners"],
    allow_headers=["Authorization", "Content-Type", "X-Org-Id", "X-Client-Platform"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - start) * 1000:.1f}"
    if settings.env == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": {"code": "validation_error", "message": "Invalid request", "errors": [{"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()]}})


_errlog = logging.getLogger("agrosyntra.errors")


def _error_log_handler() -> None:
    """Every unexpected error goes to storage/logs/api-errors.log with its full traceback and a short reference, so a
    "something went wrong" on screen can always be traced (the same reference is shown to the user)."""
    import os
    from logging.handlers import RotatingFileHandler

    try:
        d = os.path.join(settings.storage_dir, "logs")
        os.makedirs(d, exist_ok=True)
        h = RotatingFileHandler(os.path.join(d, "api-errors.log"), maxBytes=2_000_000, backupCount=3, encoding="utf-8")
        h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        _errlog.addHandler(h)
        _errlog.setLevel(logging.ERROR)
    except OSError:  # read-only storage: console logging still works
        pass


_error_log_handler()
error_reports.init_sentry()


@app.exception_handler(Exception)
async def unexpected_handler(request: Request, exc: Exception):
    import errno
    import traceback
    import uuid as _uuid

    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:  # the disk the data lives on is full: say so plainly
        _errlog.error("disk full: %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=507,
            content={"detail": {"code": "disk_full", "message": "The computer's disk is full, so new images can't be saved. Free some space on the drive that holds AgroSyntra, then try again."}},
        )
    ref = _uuid.uuid4().hex[:8]
    tb = "".join(traceback.format_exception(exc))
    _errlog.error("ref=%s %s %s\n%s", ref, request.method, request.url.path, tb)
    error_reports.record(
        "server", type(exc).__name__, str(exc) or type(exc).__name__, detail=tb, where=f"{request.method} {request.url.path}", ref=ref, release=settings.release, user_agent=request.headers.get("user-agent")
    )
    return JSONResponse(
        status_code=500,
        content={"detail": {"code": "internal_error", "ref": ref, "message": f"Something went wrong on our side (reference {ref}). Please try again; if it keeps happening, send us this reference."}},
    )


@app.get("/health", tags=["system"])
def health():
    with engine.connect() as c:
        c.execute(text("SELECT 1"))
    return {"status": "ok"}


app.include_router(api_router, prefix=settings.api_prefix)
