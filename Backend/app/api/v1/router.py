from fastapi import APIRouter

from app.api.v1 import admin, alerts, auth, billing, farming, fields, imagery, irrigation, orgs, precision, yields

api_router = APIRouter()
for module in (auth, orgs, fields, imagery, precision, yields, irrigation, farming, alerts, billing, admin):
    api_router.include_router(module.router)
