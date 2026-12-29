"""
Project and versioned ProductSpec REST endpoints (`backend/app/api/projects.py`).
"""

from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.config import SarvamConfigurationError
from app.db.models import Project
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.schemas.sourcing import (
    ProductSpecCreate,
    ProductSpecData,
    ProductSpecRead,
    ProjectCreate,
    ProjectDetailRead,
    ProjectRead,
)
from app.services.project_service import (
    create_spec_version,
    process_buyer_intake,
    recompute_project_compliance,
    validate_uploaded_file,
)

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _load_project_or_404(db: Session, project_id: UUID) -> Project:
    stmt = (
        select(Project)
        .where(Project.id == project_id)
        .options(
            selectinload(Project.specs),
            selectinload(Project.artifacts),
            selectinload(Project.deviations),
            selectinload(Project.audit_events),
        )
    )
    project = db.scalar(stmt)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Project {project_id} not found",
        )
    return project


def _handle_service_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, SarvamServiceError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


@router.get("", response_model=list[ProjectRead])
def list_projects(db: Session = Depends(get_db)) -> list[Project]:
    """List sourcing projects ordered newest first."""
    return list(db.scalars(select(Project).order_by(Project.created_at.desc())).all())


@router.post("", response_model=ProjectDetailRead, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
) -> Project:
    """
    Create a new sourcing project. If `raw_intake_text` is provided, parses it
    via `sarvam-105b` into `ProductSpec v1` with explicit missing-field flags.
    """
    project = Project(
        title=payload.title,
        buyer_company=payload.buyer_company,
        destination_city=payload.destination_city,
        destination_country=payload.destination_country,
        raw_intake_text=payload.raw_intake_text,
        intake_modality=payload.intake_modality,
        active_spec_version=1,
        status="active",
    )
    db.add(project)
    db.flush()

    try:
        if payload.raw_intake_text and payload.raw_intake_text.strip():
            process_buyer_intake(
                db,
                project,
                raw_text=payload.raw_intake_text,
                modality=payload.intake_modality,
            )
        else:
            create_spec_version(
                db,
                project,
                spec_data=ProductSpecData(
                    destination=f"{payload.destination_city}, {payload.destination_country}"
                ),
                evidence={},
                created_by="buyer_intake",
                audit_summary="Initialized blank ProductSpec v1 awaiting buyer intake.",
            )
        db.commit()
    except Exception as exc:
        db.rollback()
        raise _handle_service_error(exc) from exc

    return _load_project_or_404(db, project.id)


@router.get("/{project_id}", response_model=ProjectDetailRead)
def get_project(project_id: UUID, db: Session = Depends(get_db)) -> Project:
    """Return full project workspace state (specs, artifacts, deviations, audit trail)."""
    return _load_project_or_404(db, project_id)


@router.post("/{project_id}/intake", response_model=ProductSpecRead)
async def submit_multimodal_intake(
    project_id: UUID,
    raw_text: str | None = Form(default=None),
    modality: str = Form(default="text"),
    source_language: str = Form(default="unknown"),
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> object:
    """
    Accept multimodal buyer intake (text, voice audio, image, or PDF) and
    generate a new versioned `ProductSpec`, then re-run deterministic compliance.
    """
    project = _load_project_or_404(db, project_id)
    file_bytes = await file.read() if file else None
    filename = file.filename if file else None

    try:
        if file_bytes is not None:
            validate_uploaded_file(filename or "upload.bin", file_bytes)
        spec = process_buyer_intake(
            db,
            project,
            raw_text=raw_text,
            file_bytes=file_bytes,
            filename=filename,
            modality=modality,
            source_language=source_language,
        )
        recompute_project_compliance(db, project)
        db.commit()
        db.refresh(spec)
        return spec
    except Exception as exc:
        db.rollback()
        raise _handle_service_error(exc) from exc


@router.put("/{project_id}/spec", response_model=ProductSpecRead)
def update_project_spec(
    project_id: UUID,
    payload: ProductSpecCreate,
    db: Session = Depends(get_db),
) -> object:
    """
    Save buyer edits as a new `ProductSpec` version (e.g. `v1 -> v2`) and
    immediately recompute deterministic deviations against the updated spec.
    """
    project = _load_project_or_404(db, project_id)
    evidence_dict = {k: v.model_dump() for k, v in payload.evidence.items()}

    spec = create_spec_version(
        db,
        project,
        spec_data=payload.spec_data,
        evidence=evidence_dict,
        created_by=payload.created_by,
        audit_summary="Buyer edited specification; created new version and re-evaluated suppliers.",
    )
    recompute_project_compliance(db, project)
    db.commit()
    db.refresh(spec)
    return spec
