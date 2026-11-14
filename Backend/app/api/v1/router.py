from fastapi import APIRouter

from app.api.v1 import (
    admin,
    alerts,
    assistant,
    auth,
    billing,
    farming,
    field_layers,
    fields,
    fleet,
    gis,
    imagery,
    integrations,
    irrigation,
    openlandmap,
    orgs,
    precision,
    reports,
    rotation,
    sensors,
    spectral,
    telemetry,
    yields,
)

api_router = APIRouter()
for module in (auth, orgs, fields, imagery, precision, yields, irrigation, farming, alerts, fleet, reports, billing, admin, assistant, spectral, field_layers, gis, integrations, rotation, sensors, openlandmap, telemetry):
    api_router.include_router(module.router)
