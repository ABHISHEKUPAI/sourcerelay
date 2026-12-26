"""
Project-scoped RAG indexing and retrieval service (`embeddinggemma-2` + `sarvam-105b`).

Security boundary:
Only `guardrail_status == 'safe'` artifacts are indexed into `artifact_chunks`.
Quarantined prompt-injection artifacts are never embedded or surfaced as RAG context.
"""

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Artifact, ArtifactChunk, AuditEvent, Project, Supplier
from app.sarvam import (
    answer_project_rag,
    cosine_similarity,
    embed_documents,
    embed_query,
)

MAX_CHUNK_CHARS = 700
MIN_RAG_SIMILARITY = 0.35
NO_EVIDENCE_ANSWER = "No uploaded project evidence covers this question yet."


def _split_into_chunks(text: str, *, limit: int = MAX_CHUNK_CHARS) -> list[str]:
    cleaned = text.strip()
    if not cleaned:
        return []
    if len(cleaned) <= limit:
        return [cleaned]

    chunks: list[str] = []
    paragraphs = [p.strip() for p in cleaned.split("\n\n") if p.strip()]
    buffer = ""
    for para in paragraphs:
        if len(buffer) + len(para) + 2 <= limit:
            buffer = f"{buffer}\n\n{para}".strip()
        else:
            if buffer:
                chunks.append(buffer)
            if len(para) <= limit:
                buffer = para
            else:
                for idx in range(0, len(para), limit):
                    chunks.append(para[idx : idx + limit].strip())
                buffer = ""
    if buffer:
        chunks.append(buffer)
    return chunks


def index_artifact_chunks(
    db: Session,
    artifact: Artifact,
    *,
    supplier_name: str | None = None,
) -> list[ArtifactChunk]:
    """
    Generate `embeddinggemma-2` 768-dim vectors for a safe artifact and persist
    `ArtifactChunk` rows scoped to `artifact.project_id`.
    """
    if artifact.guardrail_status != "safe":
        return []

    existing = db.scalar(
        select(ArtifactChunk.id).where(ArtifactChunk.artifact_id == artifact.id)
    )
    if existing is not None:
        return []

    base_text = (artifact.translated_text or artifact.raw_text or "").strip()
    if not base_text:
        return []

    prefix = f"[Supplier: {supplier_name}] " if supplier_name else ""
    raw_chunks = _split_into_chunks(base_text)
    if not raw_chunks:
        return []

    # Include extracted structured fields as one compact summary chunk so exact
    # numeric facts (e.g. "custom_neck_labels_included: False") are always retrievable.
    if artifact.extracted_fields:
        facts = ", ".join(
            f"{k}={v}"
            for k, v in artifact.extracted_fields.items()
            if v != [] and v is not None
        )
        if facts:
            raw_chunks.append(f"Structured extraction summary: {facts}")

    chunk_texts = [f"{prefix}{c}" for c in raw_chunks]
    titles = [artifact.filename for _ in chunk_texts]
    vectors = embed_documents(chunk_texts, titles=titles)

    created: list[ArtifactChunk] = []
    for idx, (text, vec) in enumerate(zip(chunk_texts, vectors), start=1):
        location = (
            "00:00-00:30"
            if artifact.artifact_type in {"voice_note", "buyer_voice"}
            else f"chunk-{idx}"
        )
        row = ArtifactChunk(
            project_id=artifact.project_id,
            artifact_id=artifact.id,
            supplier_id=artifact.supplier_id,
            document_name=artifact.filename,
            location=location,
            chunk_text=text,
            embedding=vec,
        )
        db.add(row)
        created.append(row)

    db.flush()
    return created


def ensure_project_indexed(db: Session, project: Project) -> int:
    """Backfill embeddings for any safe artifacts in the project not yet indexed."""
    suppliers = {
        s.id: s.name for s in db.scalars(select(Supplier)).all()
    }
    safe_artifacts = list(
        db.scalars(
            select(Artifact).where(
                Artifact.project_id == project.id,
                Artifact.guardrail_status == "safe",
            )
        ).all()
    )
    added = 0
    for art in safe_artifacts:
        sup_name = suppliers.get(art.supplier_id) if art.supplier_id else None
        created = index_artifact_chunks(db, art, supplier_name=sup_name)
        added += len(created)
    if added > 0:
        db.flush()
    return added


def ask_project_assistant(
    db: Session,
    project: Project,
    *,
    question: str,
    top_k: int = 5,
) -> dict[str, Any]:
    """
    Retrieve top-k project chunks via `embeddinggemma-2` cosine similarity and
    synthesize an evidence-cited answer via `sarvam-105b`.
    """
    ensure_project_indexed(db, project)

    # Query only chunks belonging to active (non-superseded) safe artifacts
    chunks = list(
        db.scalars(
            select(ArtifactChunk)
            .join(Artifact, ArtifactChunk.artifact_id == Artifact.id)
            .where(
                ArtifactChunk.project_id == project.id,
                Artifact.guardrail_status == "safe",
                Artifact.superseded_by_id.is_(None),
            )
        ).all()
    )
    if not chunks:
        return {
            "answer": NO_EVIDENCE_ANSWER,
            "cited_documents": [],
            "chunks": [],
        }

    query_vec = embed_query(question)
    scored = sorted(
        [
            (cosine_similarity(query_vec, chunk.embedding), chunk)
            for chunk in chunks
        ],
        key=lambda pair: pair[0],
        reverse=True,
    )
    relevant = [
        (score, chunk) for score, chunk in scored if score >= MIN_RAG_SIMILARITY
    ][:top_k]

    if not relevant:
        return {
            "answer": NO_EVIDENCE_ANSWER,
            "cited_documents": [],
            "chunks": [],
        }

    context_payload = [
        {
            "artifact_id": str(chunk.artifact_id),
            "document_name": chunk.document_name,
            "location": chunk.location,
            "text": chunk.chunk_text,
            "similarity": round(score, 4),
        }
        for score, chunk in relevant
    ]

    rag_res = answer_project_rag(question, context_payload)

    db.add(
        AuditEvent(
            project_id=project.id,
            event_type="rag_question_answered",
            actor="sarvam_ai",
            summary=f"Project assistant answered: {question[:140]}",
            payload={
                "question": question,
                "cited_documents": rag_res.cited_documents,
                "top_chunk_count": len(context_payload),
            },
        )
    )
    db.flush()

    return {
        "answer": rag_res.answer,
        "cited_documents": rag_res.cited_documents,
        "chunks": context_payload,
    }
