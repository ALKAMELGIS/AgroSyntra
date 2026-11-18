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

from sqlalchemy import Float, ForeignKey, Integer, String, Text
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
