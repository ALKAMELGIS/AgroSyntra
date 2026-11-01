from fastapi import APIRouter

from app.api.v1 import admin, auth, billing, farming, fields, imagery, orgs, precision

api_router = APIRouter()
for module in (auth, orgs, fields, imagery, precision, farming, billing, admin):
    api_router.include_router(module.router)
