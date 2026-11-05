from fastapi import APIRouter

from app.api.v1 import admin, alerts, assistant, auth, billing, farming, fields, fleet, imagery, irrigation, orgs, precision, reports, spectral, yields

api_router = APIRouter()
for module in (auth, orgs, fields, imagery, precision, yields, irrigation, farming, alerts, fleet, reports, billing, admin, assistant, spectral):
    api_router.include_router(module.router)
