"""
SourceRelay FastAPI entrypoint.

Phase 0 established the `/health` diagnostic shell and CORS boundary.
Phase 1 adds database connectivity checks and read-only inspection endpoints
for seeded Tiruppur suppliers and sourcing projects.
"""

from datetime import datetime, timezone
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.sarvam_verify import router as sarvam_verify_router
from app.core.config import get_settings
from app.db.models import Project, Supplier
from app.db.session import check_db_connection, get_db
from app.schemas.sourcing import ProjectDetailRead, ProjectRead, SupplierRead

settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "AI-powered multimodal sourcing intelligence backend connecting "
        "international buyers with Indian manufacturers via Sarvam AI."
    ),
)

# Allow only configured frontend origins to call FastAPI directly;
# Sarvam credentials remain strictly on this server.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sarvam_verify_router)


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    sarvam_api_key_configured: bool
    database_url_configured: bool
    database_connected: bool
    timestamp_utc: str


@app.get("/health", response_model=HealthResponse, tags=["system"])
def health_check() -> HealthResponse:
    """
    Lightweight readiness check reporting boolean configuration and DB state.
    Never exposes secret values.
    """
    current_settings = get_settings()
    return HealthResponse(
        status="ok",
        service=current_settings.app_name,
        version=current_settings.app_version,
        environment=current_settings.environment,
        sarvam_api_key_configured=current_settings.is_sarvam_configured,
        database_url_configured=bool(current_settings.database_url.strip()),
        database_connected=check_db_connection(),
        timestamp_utc=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/api/suppliers", response_model=list[SupplierRead], tags=["suppliers"])
def list_suppliers(db: Session = Depends(get_db)) -> list[Supplier]:
    """List curated Tiruppur demonstration suppliers with explicit demo disclaimers."""
    return list(db.scalars(select(Supplier).order_by(Supplier.name)).all())


@app.get("/api/projects", response_model=list[ProjectRead], tags=["projects"])
def list_projects(db: Session = Depends(get_db)) -> list[Project]:
    """List sourcing projects ordered newest first."""
    return list(db.scalars(select(Project).order_by(Project.created_at.desc())).all())


@app.get(
    "/api/projects/{project_id}",
    response_model=ProjectDetailRead,
    tags=["projects"],
)
def get_project(project_id: UUID, db: Session = Depends(get_db)) -> Project:
    """Fetch a sourcing project with its versioned specs, artifacts, deviations, and audit log."""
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
