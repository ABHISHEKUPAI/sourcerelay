"""
PostgreSQL + JSONB ORM models for SourceRelay.

Design principles:
1. Relational foreign keys (`Project`, `ProductSpec`, `Supplier`, `Artifact`,
   `Deviation`, `AuditEvent`) enforce strict project scoping and cascade rules.
2. `JSONB` columns store evolving multimodal extraction payloads, field-level
   evidence references (`document_name`, `page`/`audio_timestamp`, `raw_snippet`,
   `confidence`), and versioned product specs without brittle wide tables.
3. Missing fields are explicitly persisted as `"missing"` inside JSONB rather
   than silently dropped as `None`, making evidence gaps auditable.
"""

from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    buyer_company: Mapped[str | None] = mapped_column(String(200), nullable=True)
    destination_city: Mapped[str] = mapped_column(
        String(120), nullable=False, default="London"
    )
    destination_country: Mapped[str] = mapped_column(
        String(120), nullable=False, default="United Kingdom"
    )
    raw_intake_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    intake_modality: Mapped[str] = mapped_column(
        String(32), nullable=False, default="text"
    )
    active_spec_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="draft"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    specs: Mapped[list["ProductSpec"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProductSpec.version",
    )
    artifacts: Mapped[list["Artifact"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="Artifact.created_at",
    )
    deviations: Mapped[list["Deviation"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="Deviation.created_at",
    )
    audit_events: Mapped[list["AuditEvent"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="AuditEvent.created_at",
    )
    chunks: Mapped[list["ArtifactChunk"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ArtifactChunk.created_at",
    )


class ProductSpec(Base):
    __tablename__ = "product_specs"
    __table_args__ = (
        UniqueConstraint("project_id", "version", name="uq_project_spec_version"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Structured spec fields (GSM, cotton %, quantity, labels, Incoterm, etc.)
    spec_data: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Explicit list of missing/ambiguous fields flagged during intake or edit
    missing_fields: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    # Field-level evidence references linking back to buyer text/voice/PDF
    evidence: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="buyer_intake"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    project: Mapped["Project"] = relationship(back_populates="specs")


class Supplier(Base):
    __tablename__ = "suppliers"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Null for curated global demo suppliers; set to a Project UUID for buyer-added suppliers
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    cluster: Mapped[str] = mapped_column(
        String(120), nullable=False, default="Tiruppur, Tamil Nadu"
    )
    # Explicit distinction: "direct_manufacturer" vs "trading_company"
    supplier_type: Mapped[str] = mapped_column(String(40), nullable=False)
    discovery_channel: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    languages: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    specialties: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    stated_moq: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    # Mandatory transparency label so curated demo profiles are never mistaken for live audits
    demo_disclaimer: Mapped[str] = mapped_column(
        String(300),
        nullable=False,
        default=(
            "Demonstration dataset profile — badges reflect curated demo states, "
            "not live government or on-site factory audits."
        ),
    )
    verification_badges: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list
    )
    profile_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    credibility_profile: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    artifacts: Mapped[list["Artifact"]] = relationship(back_populates="supplier")
    deviations: Mapped[list["Deviation"]] = relationship(back_populates="supplier")


class Artifact(Base):
    __tablename__ = "artifacts"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("suppliers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    artifact_type: Mapped[str] = mapped_column(String(40), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    mime_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    translated_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Extracted commercial/technical terms; absent values must be explicitly "missing"
    extracted_fields: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Keyed by field name -> EvidenceReference dict (page/timestamp/bbox/snippet/confidence)
    evidence_refs: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Populated by sarvam-prism guardrail before downstream reasoning/comparison
    guardrail_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending"
    )
    guardrail_details: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # Spec version active when this quote was uploaded + revision superseding tracking
    spec_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    is_revision: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    superseded_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    project: Mapped["Project"] = relationship(back_populates="artifacts")
    supplier: Mapped["Supplier | None"] = relationship(back_populates="artifacts")


class Deviation(Base):
    __tablename__ = "deviations"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("suppliers.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    spec_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # Multi-axis classification: technical | commercial | evidence_missing | contradiction | security_guardrail | credibility
    axis: Mapped[str] = mapped_column(String(32), nullable=False)
    field_name: Mapped[str] = mapped_column(String(80), nullable=False)
    severity: Mapped[str] = mapped_column(String(24), nullable=False)
    expected_value: Mapped[str] = mapped_column(String(255), nullable=False)
    observed_value: Mapped[str] = mapped_column(String(255), nullable=False)
    rule_code: Mapped[str] = mapped_column(String(80), nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    # Array of EvidenceReference objects pointing to the source page/audio timestamp
    evidence: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    resolved: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    project: Mapped["Project"] = relationship(back_populates="deviations")
    supplier: Mapped["Supplier | None"] = relationship(back_populates="deviations")


class AuditEvent(Base):
    """
    Append-only audit log recording intake, extractions, guardrail triggers,
    deterministic comparisons, HITL approvals, and Hindi TTS replies.
    """

    __tablename__ = "audit_events"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("suppliers.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    actor: Mapped[str] = mapped_column(String(64), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    project: Mapped["Project"] = relationship(back_populates="audit_events")


class ArtifactChunk(Base):
    """
    Indexed text chunk + 768-dim `embeddinggemma-2` vector scoped to a Project.

    Security invariant: Only Prism-verified (`guardrail_status == 'safe'`)
    artifacts and buyer intake artifacts are indexed here so prompt-injection
    payloads never contaminate project RAG retrieval.
    """

    __tablename__ = "artifact_chunks"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    artifact_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("artifacts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("suppliers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    document_name: Mapped[str] = mapped_column(String(255), nullable=False)
    location: Mapped[str] = mapped_column(String(80), nullable=False, default="p.1")
    chunk_text: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    project: Mapped["Project"] = relationship(back_populates="chunks")


class ClarificationDraft(Base):
    """
    Durable HITL clarification state persisted in PostgreSQL so pending buyer
    approvals survive FastAPI restarts instead of living only in MemorySaver.
    """

    __tablename__ = "clarification_drafts"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    thread_id: Mapped[str] = mapped_column(
        String(160), unique=True, nullable=False, index=True
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    supplier_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("suppliers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    spec_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    explanation_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    draft_english: Mapped[str] = mapped_column(Text, nullable=False, default="")
    final_english: Mapped[str | None] = mapped_column(Text, nullable=True)
    hindi_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    speaker: Mapped[str | None] = mapped_column(String(64), nullable=True)
    audio_storage_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="awaiting_buyer_approval"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class TradeExpo(Base):
    """
    Daily-cached Indian trade expos & buyer-seller meets scoped by category
    (`all`, `apparel`, `packaging`, `engineering`, `handicrafts`).
    """

    __tablename__ = "trade_expos"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    dates_text: Mapped[str] = mapped_column(
        String(120), nullable=False, default="Check official site"
    )
    city: Mapped[str] = mapped_column(String(120), nullable=False, default="India")
    organizer: Mapped[str] = mapped_column(
        String(160), nullable=False, default="Trade Organizer"
    )
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_url: Mapped[str] = mapped_column(String(500), nullable=False)
    is_fallback: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, index=True
    )
