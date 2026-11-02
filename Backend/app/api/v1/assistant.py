"""AgroSyntra Assistant: questions about the farm, answered from the organization's own data."""
import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pydantic import Field as PField

from app.api.deps import OrgContext, require
from app.core.errors import NotFound
from app.core.permissions import Perm
from app.models import Field
from app.services import assistant

router = APIRouter(tags=["assistant"])


class Turn(BaseModel):
    role: str = PField(pattern="^(user|assistant)$")
    content: str = PField(max_length=6000)


class AskIn(BaseModel):
    message: str = PField(min_length=1, max_length=2000)
    history: list[Turn] = PField(default_factory=list, max_length=20)
    field_id: uuid.UUID | None = None
    lang: str = "en"


@router.post("/assistant/chat")
def chat(body: AskIn, ctx: OrgContext = Depends(require(Perm.fields_read))):
    if body.field_id is not None:
        f = ctx.db.get(Field, body.field_id)
        if f is None or f.org_id != ctx.org.id:
            raise NotFound("Field not found")
    return assistant.answer(ctx.db, ctx.org.id, body.message.strip(), [t.model_dump() for t in body.history], body.field_id, body.lang)


@router.get("/assistant/status")
def status(ctx: OrgContext = Depends(require(Perm.fields_read))):
    return {"ai": assistant.configured(ctx.db)}
