"""Assistant attachments and plant detections.

AssistantFile: a document a user attached to the assistant (Excel, Word, PDF, CSV, text). The original is kept in object
storage; ``extract`` holds what was read from it (text excerpt, tables) and ``analysis`` the agronomic reading of it, so a
conversation can come back to the file without parsing it again.

PlantDetection: one photo analysed by the on-device plant models (MobileNetV3 classification, YOLOX-Nano detection —
no cloud inference). The device sends the result; the server keeps the photo, the result, the advice given and, when
the photo belongs to a field, a scouting note on that field so the finding appears with the field's other records.
"""

import uuid
from datetime import datetime

from sqlalchemy import Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TenantMixin, TimestampMixin
from app.db.types import JSONB, UUID, DateTime


class AssistantFile(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "assistant_files"

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # xlsx | csv | docx | pdf | text | image
    size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    storage_key: Mapped[str] = mapped_column(String(300), nullable=False)
    extract: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    analysis: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)


class PlantDetection(IdMixin, TimestampMixin, TenantMixin, Base):
    __tablename__ = "plant_detections"

    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="SET NULL"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    note_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("notes.id", ondelete="SET NULL"))
    image_key: Mapped[str | None] = mapped_column(String(300))
    taken_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)
    model: Mapped[str] = mapped_column(String(80), nullable=False, default="")  # model id + version that produced it
    runtime: Mapped[str] = mapped_column(String(40), nullable=False, default="")  # onnxruntime-web | litert | onnxruntime
    label: Mapped[str] = mapped_column(String(120), nullable=False)  # top class, e.g. "Tomato___Early_blight"
    crop: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    condition: Mapped[str] = mapped_column(String(120), nullable=False, default="")  # "healthy" or the disease
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0)
    top: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)  # [{label, p}]
    boxes: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]", nullable=False)  # [{label, p, x, y, w, h}] (0..1)
    advice: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="auto")  # auto | confirmed | rejected
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")


class FarmFact(IdMixin, TimestampMixin, TenantMixin, Base):
    """Something the farm told the Advisor to remember ("a bale of alfalfa sells at 45 AED", "our water quota is
    1.5 million m³", "no spraying on Fridays"). The Advisor reads every fact of the organisation with each question."""

    __tablename__ = "farm_facts"
    __table_args__ = (UniqueConstraint("org_id", "key", name="uq_farm_facts_org_key"),)

    key: Mapped[str] = mapped_column(String(80), nullable=False)  # normalised subject, one fact per key
    text: Mapped[str] = mapped_column(String(500), nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))


class AgentAction(IdMixin, TimestampMixin, TenantMixin, Base):
    """One thing the Advisor prepared (a record, a planned job, a crop for a season, a report to send, a note…) and what
    became of it: proposed → confirmed | cancelled | failed. The log of who asked, who confirmed and what was saved."""

    __tablename__ = "agent_actions"

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(16), nullable=False)  # log | plan | done | postpone | set_crop | note | send_report
    kind: Mapped[str] = mapped_column(String(24), nullable=False, default="")
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"))
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    source: Mapped[str] = mapped_column(String(12), nullable=False, default="chat")  # chat | today
    dedupe: Mapped[str | None] = mapped_column(String(120))  # today's suggestions: one per subject per day
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="proposed")
    result: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AgentRecommendation(IdMixin, TimestampMixin, TenantMixin, Base):
    """One recommendation the agent gave about a location, and what became of it: proposed → accepted | rejected (with
    the person's reason), then the outcome seen in the field (improved / no change / worse, with the satellite index
    measured before and after). The agent reads this track record before it advises again; nothing changes a model by
    itself."""

    __tablename__ = "agent_recommendations"

    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    field_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("fields.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[str] = mapped_column(String(16), nullable=False, default="")  # as it was when given (LOC-0042)
    kind: Mapped[str] = mapped_column(String(24), nullable=False, default="other")  # irrigation fertilizing spraying scouting harvest sampling zones inspect other
    text: Mapped[str] = mapped_column(String(300), nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)  # the answer's headline and explanation
    question: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    evidence: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)  # facts, sources, confidence
    confidence: Mapped[str] = mapped_column(String(8), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(10), default="proposed", nullable=False)  # proposed accepted rejected
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    feedback: Mapped[str] = mapped_column(Text, default="", nullable=False)
    outcome: Mapped[str] = mapped_column(String(12), default="", nullable=False)  # improved no_change worse
    outcome_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    outcome_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    measured: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}", nullable=False)  # index before / after
