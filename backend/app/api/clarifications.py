"""
Durable HITL Clarification routes backed by LangGraph + PostgreSQL `clarification_drafts`.
"""

from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import ClarificationDraft, Project, Supplier
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.workflows.sourcing_graph import (
    resume_clarification_hitl,
    start_clarification_hitl,
)

router = APIRouter(prefix="/api/projects", tags=["clarifications"])


class ClarificationDraftRequest(BaseModel):
    supplier_id: UUID
    selected_issues: list[dict[str, Any]] = Field(default_factory=list)


class ClarificationApproveRequest(BaseModel):
    thread_id: str
    approved: bool
    edited_english: str | None = None
    speaker: str | None = None
    target_language_code: str | None = None


def _map_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, SarvamServiceError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/{project_id}/clarify/pending")
def get_pending_clarifications(
    project_id: UUID,
    db: Session = Depends(get_db),
):
    """Return any awaiting-buyer-approval clarification drafts stored in PostgreSQL."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    drafts = list(
        db.scalars(
            select(ClarificationDraft)
            .where(
                ClarificationDraft.project_id == project_id,
                ClarificationDraft.status == "awaiting_buyer_approval",
            )
            .order_by(ClarificationDraft.created_at.desc())
        ).all()
    )
    return [
        {
            "thread_id": d.thread_id,
            "supplier_id": str(d.supplier_id),
            "spec_version": d.spec_version,
            "status": d.status,
            "explanation_summary": d.explanation_summary,
            "draft_english": d.draft_english,
            "created_at": d.created_at.isoformat(),
        }
        for d in drafts
    ]


@router.post("/{project_id}/clarify/draft")
def draft_supplier_clarification(
    project_id: UUID,
    payload: ClarificationDraftRequest,
    db: Session = Depends(get_db),
):
    """
    Start the 4-node workflow up to the HITL pause and persist the pending draft
    in PostgreSQL so it survives server restarts.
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
            selected_issues=payload.selected_issues or None,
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
    Approve or reject a pending HITL clarification draft (recovering durably from
    PostgreSQL if the server restarted since `/draft`).
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    try:
        return resume_clarification_hitl(
            thread_id=payload.thread_id,
            project_id=str(project_id),
            approved=payload.approved,
            edited_english=payload.edited_english,
            speaker=payload.speaker,
            target_language_code=payload.target_language_code,
        )
    except Exception as exc:
        raise _map_error(exc) from exc
