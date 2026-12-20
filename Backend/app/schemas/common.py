import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth / identity
class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(default="", max_length=200)
    # the farm is named in the first step after sign-up; until then it takes the person's name
    org_name: str | None = Field(default=None, min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)


class LoginIn(BaseModel):
    email: EmailStr
    password: str
    otp: str | None = Field(default=None, max_length=10)  # the 6-digit code, for accounts with two-step sign-in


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
    plan: str | None = None
    features: list[str] = []  # what the organisation's plan includes ("*": everything — platform staff)


class UserOut(ORM):
    id: uuid.UUID
    email: str
    full_name: str
    locale: str
    is_superadmin: bool
    created_at: datetime
    email_verified_at: datetime | None = None
    platform_role: str | None = None
    two_factor: bool = False


class MeOut(BaseModel):
    user: UserOut
    memberships: list[MembershipOut]


class MeUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=200)
    locale: str | None = Field(default=None, max_length=10)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=10, max_length=128)


class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str
    new_password: str = Field(min_length=10, max_length=128)


class VerifyEmailIn(BaseModel):
    token: str


class OrgIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    billing_email: EmailStr | None = None


class OrgUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    billing_email: EmailStr | None = None
    timezone: str | None = Field(default=None, max_length=64)
    work_start_h: float | None = Field(default=None, ge=0, lt=24)
    work_end_h: float | None = Field(default=None, gt=0, le=24)
    crops: list[str] | None = Field(default=None, max_length=30)
    onboarded: bool | None = None  # true when the first-minutes steps are done (or skipped)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return None
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as e:
            raise ValueError("Unknown time zone") from e
        return v


class OrgOut(ORM):
    id: uuid.UUID
    name: str
    country: str | None
    timezone: str | None = None
    work_start_h: float = 5.0
    work_end_h: float = 20.0
    billing_email: str | None
    is_suspended: bool
    crops: list[str] | None = None
    onboarded_at: datetime | None = None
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
    excluded_fields: list[str] = []


FIELD_STATUS = "^(active|fallow|archived)$"


class FieldIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    group_id: uuid.UUID | None = None
    geometry: dict[str, Any]
    notes: str = ""
    status: str = Field(default="active", pattern=FIELD_STATUS)
    irrigation: str = Field(default="", max_length=40)
    soil_type: str = Field(default="", max_length=60)


class FieldDisplay(BaseModel):
    """Map style of one field. Empty values fall back to the default look (fill by vegetation, white outline)."""

    color: str | None = Field(default=None, pattern="^#[0-9A-Fa-f]{6}$")
    opacity: float | None = Field(default=None, ge=0, le=1)
    outline: str | None = Field(default=None, pattern="^#[0-9A-Fa-f]{6}$")
    width: float | None = Field(default=None, ge=0.5, le=8)


class FieldUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    farm_id: uuid.UUID | None = None
    group_id: uuid.UUID | None = None
    geometry: dict[str, Any] | None = None
    notes: str | None = None
    status: str | None = Field(default=None, pattern=FIELD_STATUS)
    irrigation: str | None = Field(default=None, max_length=40)
    soil_type: str | None = Field(default=None, max_length=60)
    display: FieldDisplay | None = None


class FieldSplitIn(BaseModel):
    """A LineString (WGS84) that crosses the field; every resulting part beyond the largest becomes a new field."""

    line: dict[str, Any]
    names: list[str] = []


class FieldMergeIn(BaseModel):
    field_ids: list[uuid.UUID] = Field(min_length=2, max_length=50)
    name: str | None = Field(default=None, min_length=1, max_length=200)


class FieldGroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str = Field(default="#16B364", pattern="^#[0-9A-Fa-f]{6}$")


class FieldGroupOut(ORM):
    id: uuid.UUID
    name: str
    color: str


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
    extra: list[dict] = []


class FieldOut(BaseModel):
    id: uuid.UUID
    location_id: str | None = None
    name: str
    farm_id: uuid.UUID | None
    area_ha: float
    notes: str
    geometry: dict[str, Any]
    centroid: list[float]
    bbox: list[float]
    crops: list[CropOut]
    latest_ndvi: float | None = None
    latest_ndvi_date: date | None = None
    created_at: datetime
    group_id: uuid.UUID | None = None
    status: str = "active"
    irrigation: str = ""
    soil_type: str = ""
    is_favorite: bool = False
    geom_updated_at: datetime | None = None
    display: dict[str, Any] = {}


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
    subcategory: str = Field(default="", max_length=120)
    text: str = Field(default="", max_length=5000)
    observed_at: datetime | None = None
    severity: int | None = Field(default=None, ge=1, le=3)
    status: str = Field(default="open", pattern="^(open|resolved)$")
    client_id: uuid.UUID | None = None


class NotePatch(BaseModel):
    """Partial update — e.g. resolve from the list without resending the note."""

    field_id: uuid.UUID | None = None
    lon: float | None = None
    lat: float | None = None
    color: str | None = Field(default=None, pattern="^#[0-9A-Fa-f]{6}$")
    category: str | None = Field(default=None, pattern="^(pest|disease|weed|water|nutrient|damage|other)$")
    subcategory: str | None = Field(default=None, max_length=120)
    text: str | None = Field(default=None, max_length=5000)
    severity: int | None = Field(default=None, ge=1, le=3)
    status: str | None = Field(default=None, pattern="^(open|resolved)$")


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
    status: str = "open"
    resolved_at: datetime | None = None
    severity: int | None = None
    client_id: uuid.UUID | None = None
    author_name: str = ""
    field_name: str = ""


# ---------- analysis
_ANALYSIS_LAYERS = (
    "^("
    "ndvi|ndmi|ndwi|savi|msavi|evi|vari|gndvi|ndre|reci|cigreen|cire|psri|lswi|mndwi|ndii|nbr|msi|bsi|ndti|si|cmr|osavi|evi2|dvi|rvi|ipvi|gli|rgbvi|grvi|"
    "nirv|wdrvi|gemi|ndre2|ndre3|mtci|mcari|tcari|sipi|ari|ari2|srre|msrre|rendvi|nd710|cire2|nbi|nmdi|gvmi|aweinsh|aweish|wi2015|nddi|dbsi|bi|sirn|sssi|"
    "srsi|ri|cri|ndsis|bi2|srr|bssr|si2|si4|s1|s3|s5|s6|ndsal|salsev|truecolor|falsecolor"
    ")$"
)


class AnalysisIn(BaseModel):
    scene_id: str
    index: str = Field(default="ndvi", pattern=_ANALYSIS_LAYERS)
    stretch: str = Field(default="absolute", pattern="^(absolute|relative)$")


class TimeseriesIn(BaseModel):
    start: date
    end: date
    indices: list[str] = Field(default=["ndvi"], min_length=1, max_length=40)
    max_cloud: float = Field(default=50, ge=0, le=100)
    max_scenes: int = Field(default=24, ge=1, le=80)
    # store map / timeline-card images for every requested index (NDVI always gets them)
    images: bool | None = None  # None: NDVI thumbnails only; False: statistics only (charts)


class ZoneMapIn(BaseModel):
    """Multi-season productivity zones. Every field is stored with the result so the analysis is reproducible."""

    name: str = "Productivity zones"
    n_zones: int = Field(default=3, ge=2, le=7)
    method: str = Field(default="quantile", pattern="^(quantile|kmeans|jenks|equal_interval|custom)$")
    index: str = Field(default="ndvi", pattern="^(ndvi|ndre|evi|msavi|savi|gndvi|reci|cigreen|cire)$")
    years: int = Field(default=4, ge=1, le=8)
    per_year: int = Field(default=2, ge=1, le=6)
    max_cloud: float = Field(default=10, ge=0, le=60)
    min_obs_fraction: float = Field(default=0.5, ge=0.1, le=1)
    weighting: str = Field(default="season", pattern="^(season|scene)$")
    months: list[int] | None = Field(default=None, min_length=2, max_length=2)
    use_crop_seasons: bool = True
    custom_breaks: list[float] | None = Field(default=None, max_length=6)
    scene_ids: list[str] | None = Field(default=None, max_length=40)
    class_names: list[str] | None = Field(default=None, max_length=7)

    @model_validator(mode="after")
    def _check(self):
        if self.months and not all(1 <= m <= 12 for m in self.months):
            raise ValueError("months must be two month numbers 1..12")
        if self.method == "custom" and (not self.custom_breaks or len(self.custom_breaks) != self.n_zones - 1):
            raise ValueError(f"custom method needs exactly n_zones-1 = {self.n_zones - 1} thresholds")
        if self.class_names and len(self.class_names) != self.n_zones:
            raise ValueError("class_names must have one name per zone")
        return self


class VegetationZonesIn(BaseModel):
    """Zones from one clear acquisition (current crop status) — labelled as vegetation, never as productivity."""

    name: str = "Vegetation zones"
    scene_id: str
    index: str = Field(default="ndvi", pattern="^(ndvi|ndre|evi|msavi|gndvi|savi|vari|ndmi|lswi|reci|cigreen|cire)$")
    n_zones: int = Field(default=3, ge=2, le=7)
    method: str = Field(default="quantile", pattern="^(quantile|kmeans|jenks|equal_interval|custom)$")
    custom_breaks: list[float] | None = Field(default=None, max_length=6)
    class_names: list[str] | None = Field(default=None, max_length=7)


class ZoneEditIn(BaseModel):
    """One manual edit; it produces a NEW version of the zone map (the original stays untouched)."""

    op: str = Field(pattern="^(merge|split|reclassify|replace|rename)$")
    zone_ids: list[uuid.UUID] = []
    zone_class: int | None = Field(default=None, ge=1, le=300)
    line: dict[str, Any] | None = None
    features: list[dict[str, Any]] | None = None
    name: str | None = Field(default=None, max_length=200)
    class_names: list[str] | None = Field(default=None, max_length=7)


class SamplingZonesIn(BaseModel):
    """Adaptive, productivity-aware soil-sampling zones sized to a target hectare count (not fixed squares)."""

    name: str = "Soil sampling map"
    zone_size_ha: float = Field(default=5, ge=0.5, le=50)
    complexity: str = Field(default="medium", pattern="^(low|medium|high)$")
    shape: str = Field(default="natural", pattern="^(natural|compact)$")
    match_vra: bool = False
    source_zone_map_id: uuid.UUID | None = None


RATE_UNITS = ("seeds/ha", "kg/ha", "t/ha", "l/ha", "ml/ha", "g/ha", "units/ha", "plants/ha", "mm", "m3/ha")


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    unit: str = Field(min_length=1, max_length=20)
    standard_rate: float = Field(ge=0)
    rates: dict[str, float]
    min_rate: float | None = Field(default=None, ge=0)
    max_rate: float | None = Field(default=None, ge=0)
    price_per_unit: float | None = Field(default=None, ge=0)  # per quantity unit (kg, l, seed, m3, ...)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    notes: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _check(self):
        if self.unit not in RATE_UNITS:
            raise ValueError(f"unit must be one of {', '.join(RATE_UNITS)}")
        lo = self.min_rate if self.min_rate is not None else 0.0
        hi = self.max_rate if self.max_rate is not None else float("inf")
        if lo > hi:
            raise ValueError("min_rate cannot exceed max_rate")
        for k, v in {"standard": self.standard_rate, **self.rates}.items():
            if v is None or v != v or v < 0:
                raise ValueError(f"rate for zone {k} must be a number ≥ 0")
            if not lo <= v <= hi:
                raise ValueError(f"rate {v:g} for zone {k} is outside the allowed range {lo:g}–{hi:g} {self.unit}")
        return self


class TrialConfigIn(BaseModel):
    """On-farm strip-trial design overlaid on a prescription: alternating control (flat-rate) and
    treatment (the computed variable rate) strips, generated server-side from the field boundary."""

    enabled: bool = False
    direction_deg: float = Field(default=0, ge=0, lt=360)
    orientation: str = Field(default="parallel", pattern="^(parallel|perpendicular)$")
    n_strips: int = Field(default=4, ge=2, le=12)
    control_width_m: float = Field(default=100, ge=5, le=500)


class PrescriptionIn(BaseModel):
    zone_map_id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    kind: str = Field(pattern="^(planting|fertilizer|crop_protection|irrigation|multiple)$")
    products: list[ProductIn] = Field(min_length=1, max_length=8)
    application_date: date | None = None
    trial: TrialConfigIn | None = None
    zone_notes: dict[str, str] = {}
    notes: str = Field(default="", max_length=2000)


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
    status: str  # queued, running, succeeded, failed, cancelled
    progress: float
    cancel_requested: bool = False
    params: dict
    result: dict | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None
