import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth / identity
class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(default="", max_length=200)
    org_name: str = Field(min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class RefreshIn(BaseModel):
    refresh_token: str


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class MembershipOut(BaseModel):
    org_id: uuid.UUID
    org_name: str
    role: str
    permissions: list[str]


class UserOut(ORM):
    id: uuid.UUID
    email: str
    full_name: str
    locale: str
    is_superadmin: bool
    created_at: datetime


class MeOut(BaseModel):
    user: UserOut
    memberships: list[MembershipOut]


class MeUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=200)
    locale: str | None = Field(default=None, max_length=10)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=10, max_length=128)


class OrgIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    billing_email: EmailStr | None = None


class OrgUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    billing_email: EmailStr | None = None


class OrgOut(ORM):
    id: uuid.UUID
    name: str
    country: str | None
    billing_email: str | None
    is_suspended: bool
    created_at: datetime


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    full_name: str
    role: str
    joined_at: datetime


class InviteIn(BaseModel):
    email: EmailStr
    role: str


class InviteOut(BaseModel):
    id: uuid.UUID
    email: str
    role: str
    expires_at: datetime
    token: str | None = None  # returned once on creation


class AcceptInviteIn(BaseModel):
    token: str


class RoleUpdate(BaseModel):
    role: str


# ---------- farms / fields
class FarmIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class FarmOut(ORM):
    id: uuid.UUID
    name: str
    description: str
    created_at: datetime


class SeasonIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    start_date: date
    end_date: date


class SeasonOut(ORM):
    id: uuid.UUID
    name: str
    start_date: date
    end_date: date


class FieldIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    geometry: dict[str, Any]
    notes: str = ""


class FieldUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    geometry: dict[str, Any] | None = None
    notes: str | None = None


class CropIn(BaseModel):
    season_id: uuid.UUID
    crop: str = Field(min_length=1, max_length=80)
    variety: str = ""
    sowing_date: date | None = None
    harvest_date: date | None = None
    expected_yield_t_ha: float | None = Field(default=None, ge=0)
    actual_yield_t_ha: float | None = Field(default=None, ge=0)


class CropOut(ORM):
    id: uuid.UUID
    season_id: uuid.UUID
    crop: str
    variety: str
    sowing_date: date | None
    harvest_date: date | None
    expected_yield_t_ha: float | None
    actual_yield_t_ha: float | None


class FieldOut(BaseModel):
    id: uuid.UUID
    name: str
    farm_id: uuid.UUID | None
    area_ha: float
    notes: str
    geometry: dict[str, Any]
    centroid: list[float]
    bbox: list[float]
    crops: list[CropOut]
    latest_ndvi: float | None = None
    created_at: datetime


# ---------- operations / notes
class OperationIn(BaseModel):
    field_id: uuid.UUID
    season_id: uuid.UUID | None = None
    prescription_id: uuid.UUID | None = None
    kind: str = Field(pattern="^(tillage|planting|fertilizing|spraying|irrigation|harvest|scouting|other)$")
    status: str = Field(default="planned", pattern="^(planned|in_progress|done|cancelled)$")
    planned_date: date | None = None
    completed_date: date | None = None
    area_ha: float | None = Field(default=None, ge=0)
    inputs: list[dict[str, Any]] = []
    cost: float | None = Field(default=None, ge=0)
    currency: str = "USD"
    assignee_id: uuid.UUID | None = None
    notes: str = ""


class OperationOut(OperationIn, ORM):
    id: uuid.UUID
    created_at: datetime


class NoteIn(BaseModel):
    field_id: uuid.UUID | None = None
    lon: float
    lat: float
    color: str = Field(default="#E5484D", pattern="^#[0-9A-Fa-f]{6}$")
    category: str = Field(default="other", pattern="^(pest|disease|weed|water|nutrient|damage|other)$")
    subcategory: str = ""
    text: str = ""
    observed_at: datetime | None = None


class NoteOut(BaseModel):
    id: uuid.UUID
    field_id: uuid.UUID | None
    author_id: uuid.UUID | None
    lon: float
    lat: float
    color: str
    category: str
    subcategory: str
    text: str
    photos: list[str]
    observed_at: datetime | None
    created_at: datetime


# ---------- analysis
class AnalysisIn(BaseModel):
    scene_id: str
    index: str = Field(default="ndvi", pattern="^(ndvi|ndmi|ndwi|savi|msavi|evi|gndvi|ndre|reci|ndii|nbr|truecolor|falsecolor)$")
    stretch: str = Field(default="absolute", pattern="^(absolute|relative)$")


class TimeseriesIn(BaseModel):
    start: date
    end: date
    indices: list[str] = ["ndvi"]
    max_cloud: float = Field(default=50, ge=0, le=100)
    max_scenes: int = Field(default=24, ge=1, le=60)


class ZoneMapIn(BaseModel):
    name: str = "Productivity zones"
    n_zones: int = Field(default=3, ge=2, le=7)
    method: str = Field(default="quantile", pattern="^(quantile|kmeans)$")
    years: int = Field(default=4, ge=1, le=8)
    per_year: int = Field(default=2, ge=1, le=4)
    max_cloud: float = Field(default=10, ge=0, le=60)


class SamplingZonesIn(BaseModel):
    """Adaptive, productivity-aware soil-sampling zones sized to a target hectare count (not fixed squares)."""
    name: str = "Soil sampling map"
    zone_size_ha: float = Field(default=5, ge=0.5, le=50)
    complexity: str = Field(default="medium", pattern="^(low|medium|high)$")
    match_vra: bool = False
    source_zone_map_id: uuid.UUID | None = None


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    unit: str = Field(min_length=1, max_length=20)
    standard_rate: float = Field(ge=0)
    rates: dict[str, float]


class PrescriptionIn(BaseModel):
    zone_map_id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    kind: str = Field(pattern="^(planting|fertilizer|crop_protection|multiple)$")
    products: list[ProductIn] = Field(min_length=1, max_length=8)
    application_date: date | None = None


class SamplingPlanIn(BaseModel):
    name: str = "Soil sampling"
    strategy: str = Field(pattern="^(grid|zones)$")
    zone_map_id: uuid.UUID | None = None
    cell_size_ha: float = Field(default=3, ge=0.25, le=100)
    points_per_zone: int = Field(default=3, ge=1, le=50)
    buffer_m: float = Field(default=8, ge=0, le=200)
    start_number: int = Field(default=1, ge=0, le=100000)


class SamplePointUpdate(BaseModel):
    status: str | None = Field(default=None, pattern="^(pending|collected|analyzed)$")
    collected_lon: float | None = None
    collected_lat: float | None = None
    depth_cm: int | None = Field(default=None, ge=0, le=300)
    results: dict[str, float | str | None] | None = None


class TrialIn(BaseModel):
    field_id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    objective: str = ""
    status: str = Field(default="draft", pattern="^(draft|active|completed)$")
    start_date: date | None = None


class TreatmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    is_control: bool = False


class PlotIn(BaseModel):
    treatment_id: uuid.UUID
    label: str = Field(min_length=1, max_length=60)
    geometry: dict[str, Any]


class TrialObservationIn(BaseModel):
    plot_id: uuid.UUID
    observed_on: date
    metric: str = Field(min_length=1, max_length=60)
    value: float
    notes: str = ""


# ---------- billing
class PlanOut(ORM):
    id: uuid.UUID
    code: str
    name: str
    description: str
    currency: str
    price_monthly_cents: int
    price_yearly_cents: int
    monthly_credits: int
    limits: dict
    features: list
    is_public: bool
    is_active: bool
    sort_order: int


class PlanIn(BaseModel):
    code: str = Field(pattern="^[a-z0-9_-]{2,40}$")
    name: str
    description: str = ""
    currency: str = Field(default="USD", min_length=3, max_length=3)
    price_monthly_cents: int = Field(ge=0)
    price_yearly_cents: int = Field(ge=0)
    monthly_credits: int = Field(ge=0)
    limits: dict = {}
    features: list[str] = []
    is_public: bool = True
    is_active: bool = True
    sort_order: int = 0


class PlanUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    price_monthly_cents: int | None = Field(default=None, ge=0)
    price_yearly_cents: int | None = Field(default=None, ge=0)
    monthly_credits: int | None = Field(default=None, ge=0)
    limits: dict | None = None
    features: list[str] | None = None
    is_public: bool | None = None
    is_active: bool | None = None
    sort_order: int | None = None


class CreditPackOut(ORM):
    id: uuid.UUID
    name: str
    credits: int
    price_cents: int
    currency: str
    is_active: bool


class CreditPackIn(BaseModel):
    name: str
    credits: int = Field(gt=0)
    price_cents: int = Field(ge=0)
    currency: str = "USD"
    is_active: bool = True


class SubscriptionOut(ORM):
    id: uuid.UUID
    plan_id: uuid.UUID
    status: str
    interval: str
    current_period_start: datetime
    current_period_end: datetime
    auto_renew: bool
    cancel_at_period_end: bool
    pending_plan_id: uuid.UUID | None
    payment_method: str


class ChangePlanIn(BaseModel):
    plan_code: str
    interval: str = Field(default="month", pattern="^(month|year)$")
    method: str = Field(default="manual", pattern="^(stripe|manual)$")


class BuyPackIn(BaseModel):
    method: str = Field(default="manual", pattern="^(stripe|manual)$")


class InvoiceOut(ORM):
    id: uuid.UUID
    org_id: uuid.UUID
    number: str
    status: str
    kind: str
    currency: str
    subtotal_cents: int
    tax_cents: int
    total_cents: int
    lines: list
    meta: dict
    due_at: datetime | None
    paid_at: datetime | None
    created_at: datetime


class CreditTxnOut(ORM):
    id: uuid.UUID
    kind: str
    amount: int
    balance_after: int
    action: str | None
    reference: str | None
    note: str
    created_at: datetime


class PaymentOut(ORM):
    id: uuid.UUID
    org_id: uuid.UUID
    invoice_id: uuid.UUID
    provider: str
    provider_ref: str | None
    status: str
    amount_cents: int
    refunded_cents: int
    currency: str
    failure_reason: str | None
    created_at: datetime


class RefundIn(BaseModel):
    amount_cents: int | None = Field(default=None, gt=0)
    reason: str = Field(min_length=3, max_length=500)


class CreditAdjustIn(BaseModel):
    amount: int
    note: str = Field(min_length=3, max_length=500)


class JobOut(ORM):
    id: uuid.UUID
    kind: str
    status: str
    progress: float
    params: dict
    result: dict | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None
