"""
Project-scoped RAG Assistant (`embeddinggemma-2` + `sarvam-105b`) and
historical HITL Hindi voice playback routes.
"""

from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import AuditEvent, Project
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.services.rag import ask_project_assistant

router = APIRouter(prefix="/api/projects", tags=["assistant-and-audio"])


class ProjectAskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    top_k: int = Field(default=5, ge=1, le=10)


@router.post("/{project_id}/ask")
def ask_project_rag(
    project_id: UUID,
    payload: ProjectAskRequest,
    db: Session = Depends(get_db),
):
    """
    Answer a buyer question scoped strictly to this project's safe artifacts
    using `embeddinggemma-2` retrieval and `sarvam-105b` cited synthesis.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    try:
        result = ask_project_assistant(
            db,
            project,
            question=payload.question,
            top_k=payload.top_k,
        )
        db.commit()
        return result
    except SarvamConfigurationError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc
    except SarvamServiceError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)
        ) from exc
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc


@router.get("/{project_id}/audit-audio/{event_id}")
def get_audit_event_audio(
    project_id: UUID,
    event_id: UUID,
    db: Session = Depends(get_db),
):
    """
    Serve the synthesized Hindi WAV file linked to a `clarification_approved_and_synthesized`
    AuditEvent so buyers can replay approved replies from the immutable trace.
    """
    event = db.get(AuditEvent, event_id)
    if event is None or event.project_id != project_id:
        raise HTTPException(status_code=404, detail="Audit event not found")
    audio_path = (event.payload or {}).get("audio_storage_path")
    if not audio_path or not Path(str(audio_path)).is_file():
        raise HTTPException(status_code=404, detail="Synthesized audio file not found")
    return FileResponse(
        path=str(audio_path),
        media_type="audio/wav",
        filename=Path(str(audio_path)).name,
    )
