"""Season report for owners and farmers — the same content as PDF (print / share), Word (edit and add comments) or Excel (all the numbers)."""
import re
import uuid

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.api.deps import OrgContext, require
from app.core.permissions import Perm

router = APIRouter(tags=["reports"])
MEDIA = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
         "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


def _prices(s: str) -> dict[str, float]:
    out = {}
    for part in s.split(","):
        k, _, v = part.partition(":")
        try:
            if k.strip() and float(v) > 0:
                out[k.strip().lower()] = float(v)
        except ValueError:
            continue
    return out


@router.get("/reports/season")
def season_report(ctx: OrgContext = Depends(require(Perm.fields_read)), season_id: uuid.UUID | None = None,
                  format: str = Query(default="pdf", pattern="^(pdf|docx|xlsx)$"), lang: str = Query(default="en", pattern="^(en|ar)$"),  # noqa: A002
                  prices: str = Query(default="", max_length=2000)):
    from app.services.season_report import data, docx, pdf, xlsx

    d = data.collect(ctx, season_id, _prices(prices))
    body = {"pdf": pdf.render, "docx": docx.render, "xlsx": xlsx.render}[format](d, lang)
    season = d["season"]["name"] if d["season"] else "all-seasons"
    name = re.sub(r"[^A-Za-z0-9_-]+", "-", f"AgroSyntra-season-report-{d['org']}-{season}").strip("-")[:90]
    return Response(body, media_type=MEDIA[format], headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})
