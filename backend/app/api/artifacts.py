"""
Supplier, multimodal artifact upload, and deterministic multi-axis comparison routes.
"""

from pathlib import Path
import re
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import Artifact, Project, Supplier
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.schemas.sourcing import ArtifactRead, SupplierCreate, SupplierRead
from app.services.project_service import (
    get_active_spec,
    ingest_supplier_artifact,
    recompute_project_compliance,
    validate_uploaded_file,
)

router = APIRouter(prefix="/api", tags=["suppliers-and-artifacts"])


def _map_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, SarvamServiceError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


@router.get("/suppliers", response_model=list[SupplierRead])
def list_suppliers(
    project_id: UUID | None = Query(default=None),
    include_demo: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[Supplier]:
    """
    List suppliers for a project:
    - If `project_id` is omitted, returns curated global demo suppliers + custom ones.
    - If `project_id` is provided, returns buyer-added suppliers for that project,
      plus the 3 Tiruppur demo suppliers when the project category is Apparel
      (or `include_demo=true`).
    """
    if project_id is None:
        return list(db.scalars(select(Supplier).order_by(Supplier.name)).all())

    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    is_apparel_project = False
    try:
        spec = get_active_spec(db, project)
        category = str((spec.spec_data or {}).get("category") or "").strip().lower()
        is_apparel_project = category in {"apparel", "textiles", ""}
    except ValueError:
        is_apparel_project = True

    if include_demo or is_apparel_project:
        stmt = (
            select(Supplier)
            .where(or_(Supplier.project_id == project_id, Supplier.project_id.is_(None)))
            .order_by(Supplier.name)
        )
    else:
        stmt = (
            select(Supplier)
            .where(Supplier.project_id == project_id)
            .order_by(Supplier.name)
        )
    return list(db.scalars(stmt).all())


@router.post("/suppliers", response_model=SupplierRead, status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
    db: Session = Depends(get_db),
) -> Supplier:
    """Create a custom supplier for any manufacturing category and project."""
    if payload.project_id is not None and db.get(Project, payload.project_id) is None:
        raise HTTPException(status_code=404, detail=f"Project {payload.project_id} not found")

    slug_base = re.sub(r"[^a-z0-9]+", "-", payload.name.lower()).strip("-") or "supplier"
    slug = f"{slug_base[:60]}-{uuid4().hex[:6]}"
    supplier = Supplier(
        project_id=payload.project_id,
        slug=slug,
        name=payload.name.strip(),
        cluster=payload.cluster.strip(),
        supplier_type=payload.supplier_type,
        languages=[payload.preferred_language, "en"],
        specialties=payload.specialties or ["Custom Manufacturing"],
        stated_moq=payload.stated_moq,
        demo_disclaimer=(
            "Buyer-added supplier profile for this sourcing project — verify GST "
            "and factory credentials independently before placing purchase orders."
        ),
        verification_badges=[
            {
                "label": "Buyer Added",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Added directly by buyer inside SourceRelay.",
            }
        ],
        profile_metadata={
            "is_demo_data": False,
            "primary_contact_language": payload.preferred_language,
        },
    )
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    return supplier


@router.post(
    "/projects/{project_id}/artifacts/upload",
    response_model=ArtifactRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_supplier_artifact(
    project_id: UUID,
    supplier_id: UUID = Form(...),
    artifact_type: str = Form(...),
    source_language: str = Form(default="unknown"),
    text_body: str | None = Form(default=None),
    filename: str | None = Form(default=None),
    is_revision: bool = Form(default=False),
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> Artifact:
    """
    Upload and ingest a supplier PDF, image, voice note, or text message.
    Validates file size/type/headers first, then runs Sarvam AI + compliance.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")

    file_bytes = await file.read() if file else None
    resolved_filename = (
        (file.filename if file and file.filename else None)
        or filename
        or f"{artifact_type}.txt"
    )
    mime_type = file.content_type if file else "text/plain"

    try:
        if file_bytes is not None:
            validate_uploaded_file(resolved_filename, file_bytes)
        artifact = ingest_supplier_artifact(
            db,
            project,
            supplier=supplier,
            artifact_type=artifact_type,
            filename=resolved_filename,
            file_bytes=file_bytes,
            text_body=text_body,
            mime_type=mime_type,
            source_language=source_language,
            is_revision=is_revision,
        )
        recompute_project_compliance(db, project)
        db.commit()
        db.refresh(artifact)
        return artifact
    except Exception as exc:
        db.rollback()
        raise _map_error(exc) from exc


@router.get("/projects/{project_id}/artifacts/{artifact_id}/file")
def download_artifact_file(
    project_id: UUID,
    artifact_id: UUID,
    db: Session = Depends(get_db),
):
    """Serve the original uploaded PDF, image, or audio file for evidence inspection."""
    artifact = db.get(Artifact, artifact_id)
    if artifact is None or artifact.project_id != project_id:
        raise HTTPException(status_code=404, detail="Artifact not found")
    if not artifact.storage_path or not Path(artifact.storage_path).is_file():
        raise HTTPException(status_code=404, detail="Stored binary file not found")
    return FileResponse(
        path=artifact.storage_path,
        media_type=artifact.mime_type or "application/octet-stream",
        filename=artifact.filename,
    )


def _serialize_reports(reports) -> list[dict]:
    return [
        {
            "supplier_id": r.supplier_id,
            "supplier_name": r.supplier_name,
            "supplier_type": r.supplier_type,
            "spec_version": r.spec_version,
            "technical_status": r.technical_status,
            "commercial_summary": r.commercial_summary,
            "technical_values": r.technical_values,
            "evidence_summary": r.evidence_summary,
            "contradictions_count": r.contradictions_count,
            "guardrail_flags_count": r.guardrail_flags_count,
            "quoted_spec_versions": r.quoted_spec_versions,
            "is_stale_spec": r.is_stale_spec,
            "critical_count": r.critical_count,
            "deviations": [
                {
                    "axis": d.axis,
                    "field_name": d.field_name,
                    "severity": d.severity,
                    "expected_value": d.expected_value,
                    "observed_value": d.observed_value,
                    "rule_code": d.rule_code,
                    "explanation": d.explanation,
                    "evidence": d.evidence,
                }
                for d in r.deviations
            ],
        }
        for r in reports
    ]


@router.post("/projects/{project_id}/compare")
def run_project_comparison(project_id: UUID, db: Session = Depends(get_db)):
    """Explicitly recompute deterministic compliance & contradictions for a project."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    reports = recompute_project_compliance(db, project)
    db.commit()
    return {"project_id": str(project_id), "suppliers": _serialize_reports(reports)}


@router.get("/projects/{project_id}/comparison")
def get_project_comparison(project_id: UUID, db: Session = Depends(get_db)):
    """
    Return the transparent multi-axis comparison matrix (Technical, Commercial,
    Evidence/Missing, Contradictions, Guardrail flags) — no opaque single AI score.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    reports = recompute_project_compliance(db, project)
    db.commit()
    return {"project_id": str(project_id), "suppliers": _serialize_reports(reports)}
