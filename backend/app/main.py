"""
SourceRelay FastAPI entrypoint.

Mounts modular API routers for projects/specs, suppliers/artifacts/comparison,
HITL LangGraph clarifications, and Sarvam diagnostic verification.
"""

from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.api.artifacts import router as artifacts_router
from app.api.assistant import router as assistant_router
from app.api.clarifications import router as clarifications_router
from app.api.expos import router as expos_router
from app.api.projects import router as projects_router
from app.api.sarvam_verify import router as sarvam_verify_router
from app.core.config import get_settings
from app.db.session import check_db_connection, init_db

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Ensure newly added tables (e.g. artifact_chunks) exist when DB is reachable.
    if check_db_connection():
        init_db()
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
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

app.include_router(projects_router)
app.include_router(artifacts_router)
app.include_router(clarifications_router)
app.include_router(assistant_router)
app.include_router(expos_router)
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
