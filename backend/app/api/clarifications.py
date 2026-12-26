"""
HITL Clarification routes backed by the 4-node LangGraph workflow (`sourcing_graph.py`).
"""

from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import Project, Supplier
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.workflows.sourcing_graph import (
    resume_clarification_hitl,
    start_clarification_hitl,
)

router = APIRouter(prefix="/api/projects", tags=["clarifications"])


class ClarificationDraftRequest(BaseModel):
    supplier_id: UUID


class ClarificationApproveRequest(BaseModel):
    thread_id: str
    approved: bool
    edited_english: str | None = None
    speaker: str = "shubh_hi_customer"


def _map_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, SarvamServiceError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/{project_id}/clarify/draft")
def draft_supplier_clarification(
    project_id: UUID,
    payload: ClarificationDraftRequest,
    db: Session = Depends(get_db),
):
    """
    Start the 4-node LangGraph workflow up to the HITL pause, returning an
    editable English clarification draft based strictly on deterministic deviations.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    supplier = db.get(Supplier, payload.supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {payload.supplier_id} not found")

    thread_id = f"clarify-{project_id}-{payload.supplier_id}-{uuid4().hex[:8]}"
    try:
        return start_clarification_hitl(
            thread_id=thread_id,
            project_id=str(project_id),
            supplier_id=str(payload.supplier_id),
        )
    except Exception as exc:
        raise _map_error(exc) from exc


@router.post("/{project_id}/clarify/approve")
def approve_supplier_clarification(
    project_id: UUID,
    payload: ClarificationApproveRequest,
    db: Session = Depends(get_db),
):
    """
    Resume the paused LangGraph HITL thread with the buyer's explicit decision.
    When approved, translates via `mayura:v1`, synthesizes Hindi audio via
    `bulbul:v4-flash`, and logs an immutable `AuditEvent`.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    try:
        return resume_clarification_hitl(
            thread_id=payload.thread_id,
            approved=payload.approved,
            edited_english=payload.edited_english,
            speaker=payload.speaker,
        )
    except Exception as exc:
        raise _map_error(exc) from exc
