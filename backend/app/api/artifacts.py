"""
Supplier, multimodal artifact upload, and deterministic multi-axis comparison routes.
"""

from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import Artifact, Project, Supplier
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.schemas.sourcing import ArtifactRead, SupplierRead
from app.services.project_service import (
    ingest_supplier_artifact,
    recompute_project_compliance,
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
def list_suppliers(db: Session = Depends(get_db)) -> list[Supplier]:
    """List curated Tiruppur demonstration suppliers with explicit demo disclaimers."""
    return list(db.scalars(select(Supplier).order_by(Supplier.name)).all())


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
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> Artifact:
    """
    Upload and ingest a supplier PDF, image, voice note, or text message:
    - Transcribes (`saaras:v4`) / Parses (`sarvam-vision-v1`)
    - Scans via `sarvam-prism` prompt-injection guardrail
    - Translates (`mayura:v1`) & extracts structured fields with citations
    - Re-runs deterministic compliance & cross-document contradiction checks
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
            "evidence_summary": r.evidence_summary,
            "contradictions_count": r.contradictions_count,
            "guardrail_flags_count": r.guardrail_flags_count,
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
