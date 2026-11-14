"""Errors seen in users' browsers, sent by the web app so the owner learns about them without waiting for a complaint."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.api.deps import client_ip
from app.core.ratelimit import limiter
from app.services import error_reports

router = APIRouter(tags=["telemetry"])


class ClientError(BaseModel):
    kind: str = Field(default="Error", max_length=120)
    message: str = Field(max_length=2000)
    stack: str | None = Field(default=None, max_length=8000)
    url: str | None = Field(default=None, max_length=500)
    release: str | None = Field(default=None, max_length=40)


@router.post("/client-errors", status_code=204)
def client_error(body: ClientError, request: Request) -> None:
    """No sign-in needed (an error can happen before it); 20 a minute per address. No personal data is stored: the page
    address is kept without its query string."""
    if not limiter.allow(f"client-error:{client_ip(request)}", 20):
        return None
    error_reports.record("browser", body.kind, body.message, detail=body.stack, where=(body.url or "").split("?")[0].split("#")[0] or None,
                         release=body.release, user_agent=request.headers.get("user-agent"))
    return None
