"""
Stateful 4-node LangGraph sourcing workflow (`intake` -> `ingest` -> `compare` -> `clarify`)
with durable PostgreSQL-backed HITL clarification persistence.

Why both LangGraph `interrupt` AND `ClarificationDraft` in PostgreSQL:
- `interrupt()` enforces the Human-in-the-Loop pause inside the graph state machine.
- Persisting `ClarificationDraft` in PostgreSQL guarantees pending buyer drafts
  survive server restarts (`MemorySaver` loss) and page reloads.
"""

import base64
from typing import Any, TypedDict
from uuid import UUID

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from sqlalchemy import select

from app.db.models import AuditEvent, ClarificationDraft, Project, Supplier
from app.db.session import SessionLocal
from app.sarvam import (
    explain_deviations_and_draft_clarification,
    synthesize_speech,
    translate_text,
)
from app.sarvam.bulbul import resolve_tts_speaker
from app.schemas.sourcing import normalize_language_code
from app.services.project_service import (
    get_active_spec,
    ingest_supplier_artifact,
    process_buyer_intake,
    recompute_project_compliance,
    save_project_file,
)


class SourcingGraphState(TypedDict, total=False):
    project_id: str
    supplier_id: str
    intake_payload: dict[str, Any] | None
    ingest_payload: dict[str, Any] | None
    spec_version: int
    ingested_artifact_id: str | None
    selected_issues: list[dict[str, Any]] | None
    comparison_reports: list[dict[str, Any]]
    explanation_summary: str
    draft_english: str
    approved: bool
    final_english: str
    target_language_code: str
    hindi_text: str | None
    translated_text: str | None
    audio_base64: str | None
    audio_mime_type: str | None
    audio_storage_path: str | None
    status: str


def _execute_clarification_decision(
    *,
    project_id: str,
    supplier_id: str,
    approved: bool,
    final_english: str,
    speaker: str | None = None,
    target_language_code: str | None = None,
) -> dict[str, Any]:
    """
    Shared deterministic execution for buyer approval/rejection (used by both
    LangGraph `clarify_node` resume and PostgreSQL restart-recovery fallback).
    """
    project_uuid = UUID(project_id)
    supplier_uuid = UUID(supplier_id)

    if not approved or not final_english:
        with SessionLocal() as db:
            db.add(
                AuditEvent(
                    project_id=project_uuid,
                    supplier_id=supplier_uuid,
                    event_type="clarification_rejected",
                    actor="buyer",
                    summary="Buyer declined or cancelled sending the clarification draft.",
                    payload={"final_english": final_english},
                )
            )
            db.commit()
        return {
            "approved": False,
            "final_english": final_english,
            "target_language_code": target_language_code or "hi-IN",
            "translated_text": None,
            "hindi_text": None,
            "audio_base64": None,
            "audio_mime_type": None,
            "audio_storage_path": None,
            "status": "rejected",
        }

    # Resolve target language from request override or supplier preferred_language
    resolved_lang = target_language_code
    if not resolved_lang:
        with SessionLocal() as db:
            sup = db.get(Supplier, supplier_uuid)
            if sup is not None:
                meta = sup.profile_metadata or {}
                raw_lang = (
                    meta.get("preferred_language")
                    or meta.get("primary_contact_language")
                    or (sup.languages[0] if sup.languages else None)
                )
                resolved_lang = normalize_language_code(
                    str(raw_lang) if raw_lang else None
                )
    resolved_lang = normalize_language_code(resolved_lang)
    resolved_speaker = resolve_tts_speaker(resolved_lang, speaker)

    if resolved_lang == "en-IN":
        localized_text = final_english
    else:
        translation = translate_text(
            final_english,
            source_language_code="en-IN",
            target_language_code=resolved_lang,
            mode="modern-colloquial",
        )
        localized_text = translation.translated_text

    tts = synthesize_speech(
        localized_text,
        language_code=resolved_lang,
        speaker=resolved_speaker,
        output_audio_codec="wav",
    )

    audio_bytes = base64.b64decode(tts.audio_base64)
    stored_path = save_project_file(
        project_uuid,
        f"clarification_{supplier_uuid.hex[:8]}_{resolved_lang}.wav",
        audio_bytes,
    )

    with SessionLocal() as db:
        db.add(
            AuditEvent(
                project_id=project_uuid,
                supplier_id=supplier_uuid,
                event_type="clarification_approved_and_synthesized",
                actor="buyer",
                summary=(
                    f"Buyer approved clarification; routed to {resolved_lang} and "
                    "synthesized spoken voice reply."
                ),
                payload={
                    "english_text": final_english,
                    "translated_text": localized_text,
                    "target_language_code": resolved_lang,
                    "hindi_text": localized_text if resolved_lang == "hi-IN" else None,
                    "speaker": resolved_speaker,
                    "audio_storage_path": stored_path,
                    "audio_size_bytes": tts.size_bytes,
                },
            )
        )
        db.commit()

    return {
        "approved": True,
        "final_english": final_english,
        "target_language_code": resolved_lang,
        "translated_text": localized_text,
        "hindi_text": localized_text,
        "audio_base64": tts.audio_base64,
        "audio_mime_type": tts.mime_type,
        "audio_storage_path": stored_path,
        "status": "approved_and_synthesized",
    }


def intake_node(state: SourcingGraphState) -> SourcingGraphState:
    project_uuid = UUID(state["project_id"])
    payload = state.get("intake_payload")

    with SessionLocal() as db:
        project = db.get(Project, project_uuid)
        if project is None:
            raise ValueError(f"Project {project_uuid} not found.")
        if payload:
            spec = process_buyer_intake(
                db,
                project,
                raw_text=payload.get("raw_text"),
                file_bytes=payload.get("file_bytes"),
                filename=payload.get("filename"),
                modality=payload.get("modality", "text"),
            )
            db.commit()
            return {"spec_version": spec.version}
        spec = get_active_spec(db, project)
        return {"spec_version": spec.version}


def ingest_node(state: SourcingGraphState) -> SourcingGraphState:
    payload = state.get("ingest_payload")
    if not payload:
        return {"ingested_artifact_id": None}

    project_uuid = UUID(state["project_id"])
    supplier_uuid = UUID(state["supplier_id"])
    with SessionLocal() as db:
        project = db.get(Project, project_uuid)
        supplier = db.get(Supplier, supplier_uuid)
        if project is None or supplier is None:
            raise ValueError("Project or Supplier not found during ingest.")
        artifact = ingest_supplier_artifact(
            db,
            project,
            supplier=supplier,
            artifact_type=payload["artifact_type"],
            filename=payload["filename"],
            file_bytes=payload.get("file_bytes"),
            text_body=payload.get("text_body"),
            mime_type=payload.get("mime_type"),
            source_language=payload.get("source_language", "unknown"),
            is_revision=bool(payload.get("is_revision", False)),
        )
        db.commit()
        return {"ingested_artifact_id": str(artifact.id)}


def compare_node(state: SourcingGraphState) -> SourcingGraphState:
    project_uuid = UUID(state["project_id"])
    supplier_id = state["supplier_id"]

    with SessionLocal() as db:
        project = db.get(Project, project_uuid)
        if project is None:
            raise ValueError(f"Project {project_uuid} not found.")
        spec = get_active_spec(db, project)
        reports = recompute_project_compliance(db, project)
        db.commit()

        serialized_reports = [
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

        target_report = next(
            (r for r in serialized_reports if r["supplier_id"] == supplier_id),
            None,
        )
        supplier = db.get(Supplier, UUID(supplier_id))
        supplier_name = supplier.name if supplier else "Supplier"

        deviations_for_draft = target_report["deviations"] if target_report else []
        draft = explain_deviations_and_draft_clarification(
            spec_data=spec.spec_data,
            supplier_name=supplier_name,
            deviations=deviations_for_draft,
            selected_issues=state.get("selected_issues"),
        )

        return {
            "spec_version": spec.version,
            "comparison_reports": serialized_reports,
            "explanation_summary": draft.explanation_summary,
            "draft_english": draft.english_clarification,
        }


def clarify_node(state: SourcingGraphState) -> SourcingGraphState:
    human_decision = interrupt(
        {
            "project_id": state["project_id"],
            "supplier_id": state["supplier_id"],
            "explanation_summary": state.get("explanation_summary", ""),
            "draft_english": state.get("draft_english", ""),
        }
    )

    approved = bool(human_decision.get("approved", False))
    final_english = str(
        human_decision.get("edited_english") or state.get("draft_english") or ""
    ).strip()
    speaker = human_decision.get("speaker")
    target_language_code = human_decision.get("target_language_code")

    return _execute_clarification_decision(
        project_id=state["project_id"],
        supplier_id=state["supplier_id"],
        approved=approved,
        final_english=final_english,
        speaker=speaker,
        target_language_code=target_language_code,
    )


def build_sourcing_graph():
    builder = StateGraph(SourcingGraphState)
    builder.add_node("intake", intake_node)
    builder.add_node("ingest", ingest_node)
    builder.add_node("compare", compare_node)
    builder.add_node("clarify", clarify_node)

    builder.add_edge(START, "intake")
    builder.add_edge("intake", "ingest")
    builder.add_edge("ingest", "compare")
    builder.add_edge("compare", "clarify")
    builder.add_edge("clarify", END)

    return builder.compile(checkpointer=MemorySaver())


sourcing_graph = build_sourcing_graph()


def start_clarification_hitl(
    *,
    thread_id: str,
    project_id: str,
    supplier_id: str,
    selected_issues: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run `intake -> ingest -> compare -> clarify(interrupt)` and persist draft in DB."""
    config = {"configurable": {"thread_id": thread_id}}
    result = sourcing_graph.invoke(
        {
            "project_id": project_id,
            "supplier_id": supplier_id,
            "intake_payload": None,
            "ingest_payload": None,
            "selected_issues": selected_issues,
        },
        config=config,
    )
    interrupts = result.get("__interrupt__", [])
    interrupt_value = interrupts[0].value if interrupts else {}
    explanation_summary = interrupt_value.get(
        "explanation_summary", result.get("explanation_summary", "")
    )
    draft_english = interrupt_value.get(
        "draft_english", result.get("draft_english", "")
    )

    with SessionLocal() as db:
        db.add(
            ClarificationDraft(
                thread_id=thread_id,
                project_id=UUID(project_id),
                supplier_id=UUID(supplier_id),
                spec_version=int(result.get("spec_version") or 1),
                explanation_summary=explanation_summary,
                draft_english=draft_english,
                status="awaiting_buyer_approval",
            )
        )
        db.commit()

    return {
        "thread_id": thread_id,
        "supplier_id": supplier_id,
        "status": "awaiting_buyer_approval",
        "explanation_summary": explanation_summary,
        "draft_english": draft_english,
        "comparison_reports": result.get("comparison_reports", []),
    }


def resume_clarification_hitl(
    *,
    thread_id: str,
    project_id: str | None = None,
    approved: bool,
    edited_english: str | None = None,
    speaker: str | None = None,
    target_language_code: str | None = None,
) -> dict[str, Any]:
    """
    Resume a paused HITL clarification via LangGraph MemorySaver OR recover
    durably from PostgreSQL `clarification_drafts` if the server restarted.
    """
    config = {"configurable": {"thread_id": thread_id}}
    state_snapshot = sourcing_graph.get_state(config)
    has_live_interrupt = bool(getattr(state_snapshot, "next", None))

    if has_live_interrupt:
        result = sourcing_graph.invoke(
            Command(
                resume={
                    "approved": approved,
                    "edited_english": edited_english,
                    "speaker": speaker,
                    "target_language_code": target_language_code,
                }
            ),
            config=config,
        )
    else:
        # Server restarted or thread no longer in MemorySaver -> recover from Postgres
        with SessionLocal() as db:
            draft = db.scalar(
                select(ClarificationDraft).where(
                    ClarificationDraft.thread_id == thread_id
                )
            )
            if draft is None:
                raise ValueError(
                    f"Clarification draft `{thread_id}` not found."
                )
            if project_id and str(draft.project_id) != project_id:
                raise ValueError("Clarification draft does not belong to this project.")
            if draft.status != "awaiting_buyer_approval":
                raise ValueError(
                    f"Clarification draft `{thread_id}` was already {draft.status}."
                )

            final_text = str(edited_english or draft.draft_english or "").strip()
            result = _execute_clarification_decision(
                project_id=str(draft.project_id),
                supplier_id=str(draft.supplier_id),
                approved=approved,
                final_english=final_text,
                speaker=speaker,
                target_language_code=target_language_code,
            )

    # Sync final outcome to durable PostgreSQL ClarificationDraft row
    with SessionLocal() as db:
        draft = db.scalar(
            select(ClarificationDraft).where(ClarificationDraft.thread_id == thread_id)
        )
        if draft is not None:
            draft.status = result.get("status", "completed")
            draft.final_english = result.get("final_english")
            draft.hindi_text = result.get("translated_text") or result.get("hindi_text")
            draft.speaker = speaker or result.get("speaker")
            draft.audio_storage_path = result.get("audio_storage_path")
            db.commit()

    return {
        "thread_id": thread_id,
        "status": result.get("status", "completed"),
        "approved": bool(result.get("approved", False)),
        "final_english": result.get("final_english", ""),
        "target_language_code": result.get("target_language_code", "hi-IN"),
        "translated_text": result.get("translated_text") or result.get("hindi_text"),
        "hindi_text": result.get("hindi_text"),
        "audio_base64": result.get("audio_base64"),
        "audio_mime_type": result.get("audio_mime_type"),
    }
