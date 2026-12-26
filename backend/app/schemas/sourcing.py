"""
Pydantic v2 schemas enforcing strict evidence traceability and explicit `"missing"`
semantics across category-agnostic specs, supplier profiles, artifacts,
deviations, and audit logs.
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

MISSING_VALUE: Literal["missing"] = "missing"

RuleType = Literal[
    "numeric_min",
    "numeric_max",
    "numeric_tolerance",
    "exact",
    "boolean",
]


class EvidenceReference(BaseModel):
    """
    Traceable citation back to the exact source document or audio segment.

    Every extracted field in SourceRelay must carry an EvidenceReference so
    buyers can inspect raw evidence instead of trusting opaque AI claims.
    """

    document_name: str
    page: int | None = Field(default=None, ge=1)
    audio_timestamp: str | None = Field(
        default=None, description="Timestamp range like '00:12-00:24' for voice notes"
    )
    bbox: list[float] | None = Field(
        default=None,
        description="Optional normalized bounding box [x1, y1, x2, y2]",
    )
    raw_snippet: str
    confidence: float = Field(ge=0.0, le=1.0)


class TechnicalSpecItem(BaseModel):
    """
    Category-agnostic technical requirement evaluated deterministically by `rule_type`.
    Examples:
    - Apparel: `gsm` (220 GSM, `numeric_tolerance`), `cotton_pct` (100%, `numeric_min`)
    - Packaging: `ect_strength` (32 ECT, `numeric_min`), `flute_type` ("3-ply E-flute", `exact`)
    - Precision Manufacturing: `bore_diameter` (12.5 mm, `numeric_tolerance`, tol=0.05)
    """

    key: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=120)
    value: str | float | int | bool | None = None
    unit: str | None = None
    rule_type: RuleType = "exact"
    tolerance: float | None = None
    source_citation: str | None = None

    @field_validator("key", mode="before")
    @classmethod
    def normalize_key(cls, v: Any) -> str:
        raw = str(v or "").strip().lower().replace(" ", "_").replace("-", "_")
        return raw or "custom_spec"

    @field_validator("value", mode="before")
    @classmethod
    def normalize_missing_value(cls, v: Any) -> Any:
        if isinstance(v, str) and v.strip().lower() in {"", "missing", "null", "none"}:
            return None
        return v


class ProductSpecData(BaseModel):
    """
    Category-agnostic sourcing specification split into:
    1. Universal commercial/logistics fields (all industries)
    2. Dynamic `technical_specs[]` evaluated deterministically by rule_type
    """

    product_name: str = MISSING_VALUE
    category: str = "General Manufacturing"
    quantity: int | Literal["missing"] = MISSING_VALUE
    destination: str = MISSING_VALUE
    target_unit_price_usd: float | Literal["missing"] = MISSING_VALUE
    max_lead_time_days: int | Literal["missing"] = MISSING_VALUE
    incoterm: str = MISSING_VALUE
    notes: str = ""
    technical_specs: list[TechnicalSpecItem] = Field(default_factory=list)

    @field_validator("product_name", "incoterm", "destination", mode="before")
    @classmethod
    def coerce_empty_to_missing(cls, value: Any) -> Any:
        if value is None or (isinstance(value, str) and not value.strip()):
            return MISSING_VALUE
        return value

    @field_validator("category", mode="before")
    @classmethod
    def default_category(cls, value: Any) -> str:
        if value is None or not str(value).strip():
            return "General Manufacturing"
        return str(value).strip()


class ProductSpecCreate(BaseModel):
    spec_data: ProductSpecData
    missing_fields: list[str] = Field(default_factory=list)
    evidence: dict[str, EvidenceReference] = Field(default_factory=dict)
    created_by: str = "buyer_edit"


class ProductSpecRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    version: int
    is_active: bool
    spec_data: dict[str, Any]
    missing_fields: list[str]
    evidence: dict[str, Any]
    created_by: str
    created_at: datetime


class VerificationBadge(BaseModel):
    """
    Explicitly marked demonstration verification badge.
    `is_demo_data` is locked to True so demo data is never presented as a live audit.
    """

    label: str
    status: Literal["verified_demo", "pending_demo", "unverified_demo"]
    is_demo_data: Literal[True] = True
    note: str


class SupplierCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    cluster: str = Field(min_length=2, max_length=120)
    supplier_type: Literal["direct_manufacturer", "trading_company"] = (
        "direct_manufacturer"
    )
    preferred_language: Literal["hi", "ta", "gu", "en"] = "hi"
    stated_moq: int = Field(default=500, ge=1)
    project_id: UUID | None = None
    specialties: list[str] = Field(default_factory=list)


class SupplierRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID | None = None
    slug: str
    name: str
    cluster: str
    supplier_type: Literal["direct_manufacturer", "trading_company"]
    languages: list[str]
    specialties: list[str]
    stated_moq: int
    demo_disclaimer: str
    verification_badges: list[VerificationBadge]
    profile_metadata: dict[str, Any]
    created_at: datetime


class ExtractedQuoteFields(BaseModel):
    """
    Normalized supplier quotation / voice commitment schema supporting both
    universal commercial fields and dynamic category-specific technical values.
    """

    model_config = ConfigDict(extra="allow")

    unit_price_usd: float | Literal["missing"] = MISSING_VALUE
    moq: int | Literal["missing"] = MISSING_VALUE
    lead_time_days: int | Literal["missing"] = MISSING_VALUE
    incoterm: str = MISSING_VALUE
    payment_terms: str = MISSING_VALUE
    exclusions: list[str] = Field(default_factory=list)
    technical_values: dict[str, Any] = Field(default_factory=dict)


class ArtifactRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    supplier_id: UUID | None
    artifact_type: str
    filename: str
    storage_path: str | None
    mime_type: str | None
    source_language: str | None
    raw_text: str | None
    translated_text: str | None
    extracted_fields: dict[str, Any]
    evidence_refs: dict[str, Any]
    guardrail_status: str
    guardrail_details: dict[str, Any]
    spec_version: int = 1
    is_revision: bool = False
    superseded_by_id: UUID | None = None
    created_at: datetime


class DeviationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    supplier_id: UUID | None
    spec_version: int
    axis: Literal[
        "technical",
        "commercial",
        "evidence_missing",
        "contradiction",
        "security_guardrail",
    ]
    field_name: str
    severity: Literal["critical", "warning", "info"]
    expected_value: str
    observed_value: str
    rule_code: str
    explanation: str
    evidence: list[dict[str, Any]]
    resolved: bool
    created_at: datetime


class AuditEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    supplier_id: UUID | None
    event_type: str
    actor: str
    summary: str
    payload: dict[str, Any]
    created_at: datetime


class ProjectCreate(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    buyer_company: str | None = Field(default=None, max_length=200)
    destination_city: str = Field(default="London", max_length=120)
    destination_country: str = Field(default="United Kingdom", max_length=120)
    raw_intake_text: str | None = None
    intake_modality: str = "text"


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    buyer_company: str | None
    destination_city: str
    destination_country: str
    raw_intake_text: str | None
    intake_modality: str
    active_spec_version: int
    status: str
    created_at: datetime
    updated_at: datetime


class ProjectDetailRead(ProjectRead):
    specs: list[ProductSpecRead] = Field(default_factory=list)
    artifacts: list[ArtifactRead] = Field(default_factory=list)
    deviations: list[DeviationRead] = Field(default_factory=list)
    audit_events: list[AuditEventRead] = Field(default_factory=list)
