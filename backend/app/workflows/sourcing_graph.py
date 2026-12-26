"""
Stateful 4-node LangGraph sourcing workflow (`intake` -> `ingest` -> `compare` -> `clarify`)
with a mandatory Human-in-the-Loop (HITL) `interrupt` before any Hindi translation
or TTS voice synthesis is produced for a supplier.

Why LangGraph `MemorySaver` + `interrupt`:
- Keeps the workflow explicit and inspectable as 4 single-purpose nodes.
- Guarantees no outbound supplier message is ever translated or spoken without
  explicit buyer approval (`Command(resume={"approved": True, ...})`).
"""

from typing import Any, TypedDict
from uuid import UUID

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from app.db.models import AuditEvent, Project, Supplier
from app.db.session import SessionLocal
from app.sarvam import (
    explain_deviations_and_draft_clarification,
    synthesize_speech,
    translate_text,
)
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
    # Optional inputs when invoking intake or ingest inside the graph
    intake_payload: dict[str, Any] | None
    ingest_payload: dict[str, Any] | None
    # Outputs populated across nodes
    spec_version: int
    ingested_artifact_id: str | None
    comparison_reports: list[dict[str, Any]]
    explanation_summary: str
    draft_english: str
    # Populated after HITL resume
    approved: bool
    final_english: str
    hindi_text: str | None
    audio_base64: str | None
    audio_mime_type: str | None
    audio_storage_path: str | None
    status: str


def intake_node(state: SourcingGraphState) -> SourcingGraphState:
    """Node 1: Parse buyer requirements into a versioned ProductSpec if provided."""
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
    """Node 2: Ingest supplier artifact through Prism guardrail + Vision/Saaras/105B."""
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
        )
        db.commit()
        return {"ingested_artifact_id": str(artifact.id)}


def compare_node(state: SourcingGraphState) -> SourcingGraphState:
    """Node 3: Run deterministic compliance + contradiction checks & draft clarification."""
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
        )

        return {
            "spec_version": spec.version,
            "comparison_reports": serialized_reports,
            "explanation_summary": draft.explanation_summary,
            "draft_english": draft.english_clarification,
        }


def clarify_node(state: SourcingGraphState) -> SourcingGraphState:
    """
    Node 4 (HITL Pause): Interrupt for explicit buyer review/approval, then
    translate via `mayura:v1`, synthesize Hindi audio via `bulbul:v4-flash`,
    and write an immutable `AuditEvent`.
    """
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
    speaker = str(human_decision.get("speaker") or "shubh_hi_customer")

    project_uuid = UUID(state["project_id"])
    supplier_uuid = UUID(state["supplier_id"])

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
            "hindi_text": None,
            "audio_base64": None,
            "audio_mime_type": None,
            "audio_storage_path": None,
            "status": "rejected",
        }

    # Buyer approved -> translate English -> Hindi (`mayura:v1`) & synthesize (`bulbul:v4-flash`)
    translation = translate_text(
        final_english,
        source_language_code="en-IN",
        target_language_code="hi-IN",
        mode="modern-colloquial",
    )
    tts = synthesize_speech(
        translation.translated_text,
        language_code="hi-IN",
        speaker=speaker,
        output_audio_codec="wav",
    )

    import base64

    audio_bytes = base64.b64decode(tts.audio_base64)
    stored_path = save_project_file(
        project_uuid,
        f"clarification_{supplier_uuid.hex[:8]}.wav",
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
                    "Buyer approved clarification; translated to Hindi (mayura:v1) "
                    "and synthesized voice reply (bulbul:v4-flash)."
                ),
                payload={
                    "english_text": final_english,
                    "hindi_text": translation.translated_text,
                    "speaker": speaker,
                    "audio_storage_path": stored_path,
                    "audio_size_bytes": tts.size_bytes,
                },
            )
        )
        db.commit()

    return {
        "approved": True,
        "final_english": final_english,
        "hindi_text": translation.translated_text,
        "audio_base64": tts.audio_base64,
        "audio_mime_type": tts.mime_type,
        "audio_storage_path": stored_path,
        "status": "approved_and_synthesized",
    }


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


# Module-level compiled graph with in-memory checkpointing for HITL interrupts.
sourcing_graph = build_sourcing_graph()


def start_clarification_hitl(
    *,
    thread_id: str,
    project_id: str,
    supplier_id: str,
) -> dict[str, Any]:
    """Run `intake -> ingest -> compare -> clarify(interrupt)` up to the HITL pause."""
    config = {"configurable": {"thread_id": thread_id}}
    result = sourcing_graph.invoke(
        {
            "project_id": project_id,
            "supplier_id": supplier_id,
            "intake_payload": None,
            "ingest_payload": None,
        },
        config=config,
    )
    interrupts = result.get("__interrupt__", [])
    interrupt_value = interrupts[0].value if interrupts else {}
    return {
        "thread_id": thread_id,
        "status": "awaiting_buyer_approval",
        "explanation_summary": interrupt_value.get(
            "explanation_summary", result.get("explanation_summary", "")
        ),
        "draft_english": interrupt_value.get(
            "draft_english", result.get("draft_english", "")
        ),
        "comparison_reports": result.get("comparison_reports", []),
    }


def resume_clarification_hitl(
    *,
    thread_id: str,
    approved: bool,
    edited_english: str | None = None,
    speaker: str = "shubh_hi_customer",
) -> dict[str, Any]:
    """Resume the paused LangGraph thread with the buyer's explicit decision."""
    config = {"configurable": {"thread_id": thread_id}}
    result = sourcing_graph.invoke(
        Command(
            resume={
                "approved": approved,
                "edited_english": edited_english,
                "speaker": speaker,
            }
        ),
        config=config,
    )
    return {
        "thread_id": thread_id,
        "status": result.get("status", "completed"),
        "approved": bool(result.get("approved", False)),
        "final_english": result.get("final_english", ""),
        "hindi_text": result.get("hindi_text"),
        "audio_base64": result.get("audio_base64"),
        "audio_mime_type": result.get("audio_mime_type"),
    }
