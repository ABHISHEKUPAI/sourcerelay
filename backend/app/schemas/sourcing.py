"""
Pydantic v2 schemas enforcing strict evidence traceability and explicit `"missing"`
semantics across category-agnostic specs, supplier profiles, artifacts,
deviations, and audit logs.
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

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


SupplierDiscoveryType = Literal[
    "Direct Manufacturer",
    "Exporter",
    "Trading Company",
    "Unverified",
]


class VerificationBadge(BaseModel):
    """
    Verification / provenance badge.
    Demo suppliers carry `is_demo_data=True`; live web-discovered suppliers carry
    `is_demo_data=False` with honest evidence statuses (`public_listing`, `unverified`, `pending`).
    """

    label: str
    status: Literal[
        "verified_demo",
        "pending_demo",
        "unverified_demo",
        "public_listing",
        "unverified",
        "pending",
        "verified",
    ]
    is_demo_data: bool = False
    note: str = ""


class SupplierCandidate(BaseModel):
    """Structured supplier candidate extracted in one batch from web search snippets."""

    name: str = Field(min_length=1, max_length=200)
    city: str | None = None
    state: str | None = None
    supplier_type: SupplierDiscoveryType = "Unverified"
    claimed_capabilities: str = ""
    source_url: str
    source_domain: str
    estimated_moq: int | None = None


VerificationTier = Literal["public_source", "demo_preset", "supplier_declared"]


class CredibilityLegalIdentity(BaseModel):
    gstin: str | None = None
    gstin_valid_checksum: bool = False
    iec_status: str = "unverified"
    entity_type: str = "unverified"


class CredibilityExpoCouncil(BaseModel):
    name: str
    year_or_status: str
    source_url: str | None = None
    verification_tier: VerificationTier = "public_source"


class CredibilityCertification(BaseModel):
    cert_type: str
    cert_number: str | None = None
    issuer: str | None = None
    entity_name_on_cert: str | None = None
    expiry_date: str | None = None
    is_expired: bool = False
    entity_name_matches_supplier: bool | None = None
    source_artifact_id: str | None = None
    filename: str | None = None
    verification_tier: str = "uploaded_artifact"
    status: str | None = None


class CredibilityPhysicalVerification(BaseModel):
    factory_audit_status: str = "pending_third_party"
    recommended_agencies: list[str] = Field(
        default_factory=lambda: ["SGS", "Intertek", "QIMA"]
    )


class CredibilityProfile(BaseModel):
    legal_identity: CredibilityLegalIdentity = Field(
        default_factory=CredibilityLegalIdentity
    )
    expos_and_councils: list[CredibilityExpoCouncil] = Field(default_factory=list)
    certifications: list[CredibilityCertification] = Field(default_factory=list)
    physical_verification: CredibilityPhysicalVerification = Field(
        default_factory=CredibilityPhysicalVerification
    )
    public_check_cached_at: str | None = None
    public_check_provider: str | None = None
    public_check_query: str | None = None
    public_check_notes: str | None = None


class SupplierCredibilityCheckRequest(BaseModel):
    force_refresh: bool = False


class SupplierDiscoverRequest(BaseModel):
    force_refresh: bool = False


SupportedLanguageCode = Literal["hi-IN", "ta-IN", "gu-IN", "ml-IN", "en-IN"]

_LANG_SHORT_TO_BCP47: dict[str, SupportedLanguageCode] = {
    "hi": "hi-IN",
    "hi-in": "hi-IN",
    "ta": "ta-IN",
    "ta-in": "ta-IN",
    "gu": "gu-IN",
    "gu-in": "gu-IN",
    "ml": "ml-IN",
    "ml-in": "ml-IN",
    "en": "en-IN",
    "en-in": "en-IN",
}


def normalize_language_code(raw: str | None, default: str = "hi-IN") -> str:
    if not raw:
        return default
    cleaned = raw.strip()
    lowered = cleaned.lower()
    if lowered in _LANG_SHORT_TO_BCP47:
        return _LANG_SHORT_TO_BCP47[lowered]
    if len(cleaned) == 5 and cleaned[2] == "-" and cleaned[:2].isalpha() and cleaned[3:].isalpha():
        return f"{cleaned[:2].lower()}-{cleaned[3:].upper()}"
    return default


DiscoveryChannel = Literal[
    "IndiaMART",
    "Alibaba",
    "Global Sources",
    "Trade Expo",
    "WhatsApp / Direct",
    "Live Discovery",
    "Demo Preset",
]


class SupplierCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    cluster: str = Field(min_length=2, max_length=120)
    supplier_type: Literal["direct_manufacturer", "trading_company"] = (
        "direct_manufacturer"
    )
    preferred_language: Literal[
        "hi-IN", "ta-IN", "gu-IN", "ml-IN", "en-IN", "hi", "ta", "gu", "ml", "en"
    ] = "hi-IN"
    stated_moq: int | None = Field(default=500, ge=1)
    project_id: UUID | None = None
    specialties: list[str] = Field(default_factory=list)
    gstin: str | None = Field(default=None, max_length=20)
    discovery_channel: DiscoveryChannel = "WhatsApp / Direct"
    source_url: str | None = Field(default=None, max_length=500)


class BusinessCardParseResponse(BaseModel):
    name: str | None = None
    city: str | None = None
    state: str | None = None
    website_or_email: str | None = None
    claimed_capabilities: str | None = None
    preferred_language: str = "hi-IN"
    gstin: str | None = None
    raw_text: str | None = None


class SupplierLanguageUpdate(BaseModel):
    preferred_language: SupportedLanguageCode


class SupplierRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID | None = None
    slug: str
    name: str
    cluster: str
    supplier_type: str
    languages: list[str]
    specialties: list[str]
    stated_moq: int | None = None
    demo_disclaimer: str
    verification_badges: list[VerificationBadge]
    profile_metadata: dict[str, Any]
    credibility_profile: dict[str, Any] = Field(default_factory=dict)
    source_type: str | None = None
    discovery_channel: str | None = None
    discovered_at: str | None = None
    source_url: str | None = None
    source_domain: str | None = None
    preferred_language: str | None = None
    claimed_capabilities: str | None = None
    created_at: datetime

    @model_validator(mode="after")
    def populate_discovery_fields(self) -> "SupplierRead":
        meta = self.profile_metadata or {}
        if self.source_type is None:
            self.source_type = meta.get("source_type")
        if self.discovery_channel is None:
            self.discovery_channel = meta.get("discovery_channel")
        if self.discovery_channel is None:
            if self.project_id is None or meta.get("is_demo_data") is True:
                self.discovery_channel = "Demo Preset"
            elif self.source_type == "live_web_discovery":
                self.discovery_channel = "Live Discovery"
            else:
                self.discovery_channel = "WhatsApp / Direct"
        if self.discovered_at is None:
            self.discovered_at = meta.get("discovered_at")
        if self.source_url is None:
            self.source_url = meta.get("source_url")
        if self.source_domain is None:
            self.source_domain = meta.get("source_domain")
        if self.preferred_language is None:
            raw_lang = (
                meta.get("preferred_language")
                or meta.get("primary_contact_language")
                or (self.languages[0] if self.languages else None)
            )
            self.preferred_language = normalize_language_code(
                str(raw_lang) if raw_lang else None
            )
        else:
            self.preferred_language = normalize_language_code(self.preferred_language)
        if self.claimed_capabilities is None:
            self.claimed_capabilities = meta.get("claimed_capabilities")

        raw_cred = dict(self.credibility_profile or {})
        raw_legal = dict(raw_cred.get("legal_identity") or {})
        if not raw_legal:
            gstin_val = meta.get("gstin")
            has_valid_gstin_badge = any(
                (b.label if isinstance(b, VerificationBadge) else b.get("label"))
                == "GST Format Valid"
                for b in (self.verification_badges or [])
            )
            raw_legal = {
                "gstin": gstin_val,
                "gstin_valid_checksum": bool(gstin_val and has_valid_gstin_badge),
                "iec_status": "unverified",
                "entity_type": self.supplier_type,
            }
        else:
            raw_legal.setdefault("gstin", meta.get("gstin"))
            raw_legal.setdefault("gstin_valid_checksum", False)
            raw_legal.setdefault("iec_status", "unverified")
            raw_legal.setdefault("entity_type", self.supplier_type)

        raw_phys = dict(raw_cred.get("physical_verification") or {})
        raw_phys.setdefault("factory_audit_status", "pending_third_party")
        raw_phys.setdefault("recommended_agencies", ["SGS", "Intertek", "QIMA"])

        self.credibility_profile = {
            "legal_identity": raw_legal,
            "expos_and_councils": list(raw_cred.get("expos_and_councils") or []),
            "certifications": list(raw_cred.get("certifications") or []),
            "physical_verification": raw_phys,
            "public_check_cached_at": raw_cred.get("public_check_cached_at"),
            "public_check_provider": raw_cred.get("public_check_provider"),
            "public_check_query": raw_cred.get("public_check_query"),
            "public_check_notes": raw_cred.get("public_check_notes"),
        }
        return self


class SupplierCredibilityCheckResponse(BaseModel):
    supplier_id: UUID
    cached: bool
    search_provider: str | None = None
    search_query: str | None = None
    credibility_profile: dict[str, Any]
    supplier: SupplierRead


class SupplierDiscoverResponse(BaseModel):
    project_id: UUID
    cached: bool
    search_provider: str | None = None
    search_query: str | None = None
    discovered_count: int
    suppliers: list[SupplierRead]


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
        "credibility",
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


ExpoCategory = Literal["all", "apparel", "packaging", "engineering", "handicrafts"]


class TradeExpoRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    category: str
    name: str
    dates_text: str
    city: str
    organizer: str
    summary: str
    source_url: str
    is_fallback: bool
    fetched_at: datetime


class TradeExpoListResponse(BaseModel):
    category: str
    cached: bool
    is_fallback: bool
    fetched_at: datetime | None = None
    expos: list[TradeExpoRead] = Field(default_factory=list)
