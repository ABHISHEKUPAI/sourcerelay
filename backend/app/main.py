"""
SourceRelay FastAPI entrypoint.

Phase 0 exposes the core application shell, CORS boundary for the Next.js
frontend, and `/health` diagnostics endpoint.
"""

from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.core.config import get_settings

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


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    sarvam_api_key_configured: bool
    database_url_configured: bool
    timestamp_utc: str


@app.get("/health", response_model=HealthResponse, tags=["system"])
def health_check() -> HealthResponse:
    """
    Lightweight readiness check for Phase 0 and local dev orchestration.

    Reports boolean configuration state only — never exposes secret values.
    """
    current_settings = get_settings()
    return HealthResponse(
        status="ok",
        service=current_settings.app_name,
        version=current_settings.app_version,
        environment=current_settings.environment,
        sarvam_api_key_configured=current_settings.is_sarvam_configured,
        database_url_configured=bool(current_settings.database_url.strip()),
        timestamp_utc=datetime.now(timezone.utc).isoformat(),
    )
