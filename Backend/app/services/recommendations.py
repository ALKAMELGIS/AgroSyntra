"""The agent's recommendations as records tied to a location, and its track record.

Each action the agent proposes for a field becomes an ``AgentRecommendation`` with what it was based on (facts, sources,
confidence). The person accepts or rejects it (with a reason); later the outcome is recorded and the field's satellite
index is measured before and after the decision. ``track_record`` sums this up per kind of advice and lists recent
rejections, and the agent reads it before it advises again — the "learning" is this evidence in the agent's context,
reviewed by people, never a model changing itself.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AgentRecommendation, Field, IndexObservation

KINDS = ("irrigation", "fertilizing", "spraying", "scouting", "harvest", "sampling", "zones", "inspect", "other")
OUTCOMES = ("improved", "no_change", "worse")
# how long after the decision the index is read for the "after" value
AFTER_DAYS = 5


def kind_of(act: dict) -> str:
    k = act.get("kind")
    if k == "task":
        op = act.get("op") or "other"
        return op if op in KINDS else "other"
    return {"irrigation": "irrigation", "zones": "zones", "sampling": "sampling", "map": "inspect", "field": "inspect"}.get(k or "", "other")


def record(db: Session, org_id: uuid.UUID, user_id: uuid.UUID | None, card: dict, question: str = "") -> None:
    """Store a recommendation for each of the answer's actions that is tied to one of this organization's fields, and put
    its id on the action (the card's Accept / Reject buttons use it)."""
    acts = card.get("actions") or []
    if not acts:
        return
    reason = " — ".join(x for x in (card.get("headline"), card.get("body")) if x)[:2000]
    conf = (card.get("confidence") or {}).get("level", "")
    evidence = {"facts": card.get("facts") or [], "sources": card.get("sources") or [], "confidence": card.get("confidence"), "missing": card.get("missing") or []}
    for act in acts:
        if not act.get("field_id") or act.get("kind") in ("none", "layer"):  # showing a map layer is not a recommendation
            continue
        f = db.get(Field, uuid.UUID(act["field_id"]))
        if f is None or f.org_id != org_id:
            continue
        r = AgentRecommendation(
            org_id=org_id, user_id=user_id, field_id=f.id, location_id=f.location_id or "", kind=kind_of(act), text=str(act.get("text") or "")[:300],
            reason=reason, question=(question or "")[:500], evidence=evidence, confidence=conf if conf in ("high", "medium", "low") else "",
        )
        db.add(r)
        db.flush()
        act["rec_id"] = str(r.id)
        act["location_id"] = f.location_id


def decide(db: Session, r: AgentRecommendation, user_id: uuid.UUID, status: str, feedback: str = "") -> AgentRecommendation:
    r.status = status
    r.feedback = (feedback or "").strip()[:2000]
    r.decided_by = user_id
    r.decided_at = datetime.now(UTC)
    return r


def _ndvi(db: Session, field_id: uuid.UUID, *, before: datetime | None = None, after: datetime | None = None) -> IndexObservation | None:
    q = select(IndexObservation).where(IndexObservation.field_id == field_id, IndexObservation.index == "ndvi", IndexObservation.mean.is_not(None))
    if before is not None:
        return db.scalar(q.where(IndexObservation.acquired_on <= before.date()).order_by(IndexObservation.acquired_on.desc()).limit(1))
    return db.scalar(q.where(IndexObservation.acquired_on >= after.date()).order_by(IndexObservation.acquired_on.desc()).limit(1))


def measure(db: Session, r: AgentRecommendation) -> dict:
    """NDVI of the field on the last clear image before the decision and the latest one at least AFTER_DAYS after it."""
    if r.field_id is None:
        return {}
    t0 = r.decided_at or r.created_at
    if t0.tzinfo is None:
        t0 = t0.replace(tzinfo=UTC)
    b = _ndvi(db, r.field_id, before=t0)
    a = _ndvi(db, r.field_id, after=t0 + timedelta(days=AFTER_DAYS))
    out: dict = {"index": "ndvi", "source": "Sentinel-2 L2A (field mean)"}
    if b:
        out["before"] = {"date": b.acquired_on.isoformat(), "mean": round(b.mean, 3)}
    if a:
        out["after"] = {"date": a.acquired_on.isoformat(), "mean": round(a.mean, 3)}
    if b and a:
        out["change"] = round(a.mean - b.mean, 3)
    return out


def set_outcome(db: Session, r: AgentRecommendation, result: str, note: str = "") -> AgentRecommendation:
    r.outcome = result
    r.outcome_note = (note or "").strip()[:2000]
    r.outcome_at = datetime.now(UTC)
    r.measured = measure(db, r)
    return r


def out(r: AgentRecommendation, names: dict | None = None) -> dict:
    return {
        "id": str(r.id), "field_id": str(r.field_id) if r.field_id else None, "location_id": r.location_id, "field": (names or {}).get(r.field_id),
        "kind": r.kind, "text": r.text, "reason": r.reason, "question": r.question, "confidence": r.confidence, "evidence": r.evidence,
        "status": r.status, "feedback": r.feedback, "decided_at": r.decided_at.isoformat() if r.decided_at else None,
        "outcome": r.outcome or None, "outcome_note": r.outcome_note, "outcome_at": r.outcome_at.isoformat() if r.outcome_at else None,
        "measured": r.measured or {}, "created_at": r.created_at.isoformat(),
    }


def stats(db: Session, org_id: uuid.UUID) -> dict:
    """Per kind of advice: how often it was accepted, and how it turned out where an outcome was recorded."""
    rows = db.scalars(select(AgentRecommendation).where(AgentRecommendation.org_id == org_id)).all()
    by: dict[str, dict] = {}
    for r in rows:
        s = by.setdefault(r.kind, {"kind": r.kind, "given": 0, "accepted": 0, "rejected": 0, "outcomes": 0, "improved": 0, "no_change": 0, "worse": 0})
        s["given"] += 1
        if r.status in ("accepted", "rejected"):
            s[r.status] += 1
        if r.outcome in OUTCOMES:
            s["outcomes"] += 1
            s[r.outcome] += 1
    for s in by.values():
        decided = s["accepted"] + s["rejected"]
        s["acceptance_rate"] = round(s["accepted"] / decided, 2) if decided else None
        s["success_rate"] = round(s["improved"] / s["outcomes"], 2) if s["outcomes"] else None
    total = {"given": len(rows), "decided": sum(1 for r in rows if r.status != "proposed"), "outcomes": sum(1 for r in rows if r.outcome)}
    return {"total": total, "by_kind": sorted(by.values(), key=lambda s: -s["given"])}


def track_record(db: Session, org_id: uuid.UUID, field_id: uuid.UUID | None = None) -> dict:
    """What the agent reads before advising: the per-kind record, recent rejections with their reasons, and for one
    location its own recommendations and how they turned out."""
    st = stats(db, org_id)
    rej = db.scalars(
        select(AgentRecommendation).where(AgentRecommendation.org_id == org_id, AgentRecommendation.status == "rejected", AgentRecommendation.feedback != "")
        .order_by(AgentRecommendation.decided_at.desc()).limit(5)
    ).all()
    res: dict = {
        "by_kind": [{k: s[k] for k in ("kind", "given", "acceptance_rate", "outcomes", "success_rate", "worse")} for s in st["by_kind"]],
        "recent_rejections": [{"location_id": r.location_id, "kind": r.kind, "advice": r.text, "why_rejected": r.feedback} for r in rej],
    }
    if field_id is not None:
        mine = db.scalars(select(AgentRecommendation).where(AgentRecommendation.org_id == org_id, AgentRecommendation.field_id == field_id).order_by(AgentRecommendation.created_at.desc()).limit(6)).all()
        res["this_location"] = [
            {
                "date": r.created_at.date().isoformat(), "kind": r.kind, "advice": r.text, "status": r.status,
                "feedback": r.feedback or None, "outcome": r.outcome or None, "ndvi_change": (r.measured or {}).get("change"),
            }
            for r in mine
        ]
    return res
