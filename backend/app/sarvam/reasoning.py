"""
Sarvam Reasoning LLM (`sarvam-105b`) integration.

Design boundary:
`sarvam-105b` is used strictly for language-heavy tasks:
1. Parsing unstructured buyer intake into `ProductSpecData` + `missing_fields`.
2. Extracting structured terms + verbatim evidence snippets from translated voice
   notes or text messages.
3. Explaining deterministic deviations in plain language and drafting clarifications.
4. Grounded project-scoped RAG Q&A over retrieved document/transcript chunks.

Arithmetic, threshold checks, and contradiction detection are NEVER delegated to
the LLM — those run deterministically in Python (Phase 3).
"""

import json
import re
from typing import Any

from pydantic import BaseModel, Field

from app.sarvam.client import SarvamServiceError, get_sarvam_client
from app.schemas.sourcing import (
    EvidenceReference,
    ExtractedQuoteFields,
    MISSING_VALUE,
    ProductSpecData,
)

MODEL_ID = "sarvam-105b"


class ParsedBuyerSpecResult(BaseModel):
    model: str = MODEL_ID
    spec_data: ProductSpecData
    missing_fields: list[str] = Field(default_factory=list)
    evidence: dict[str, EvidenceReference] = Field(default_factory=dict)


class ExtractedTextTermsResult(BaseModel):
    model: str = MODEL_ID
    extracted_fields: ExtractedQuoteFields
    evidence_refs: dict[str, EvidenceReference] = Field(default_factory=dict)


class ClarificationDraftResult(BaseModel):
    model: str = MODEL_ID
    explanation_summary: str
    english_clarification: str


class RagAnswerResult(BaseModel):
    model: str = MODEL_ID
    answer: str
    cited_documents: list[str] = Field(default_factory=list)


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        return cleaned[first_brace : last_brace + 1]
    return cleaned


def _chat_json(system_prompt: str, user_prompt: str) -> dict[str, Any]:
    client = get_sarvam_client()
    try:
        # Use `reasoning_effort="none"` on sarvam-105b for fast, reliable JSON
        # formatting without exhausting max_tokens in internal reasoning traces.
        response = client.chat.completions_v2(
            model=MODEL_ID,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.1,
            reasoning_effort="none",
            max_tokens=2500,
        )
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam sarvam-105b request failed: {exc}") from exc

    content = ""
    if getattr(response, "choices", None):
        content = (response.choices[0].message.content or "").strip()
    if not content:
        raise SarvamServiceError("Sarvam sarvam-105b returned an empty response.")

    try:
        parsed = json.loads(_strip_json_fences(content))
    except json.JSONDecodeError as exc:
        raise SarvamServiceError(
            f"Sarvam sarvam-105b returned non-JSON content: {content[:250]}"
        ) from exc

    if not isinstance(parsed, dict):
        raise SarvamServiceError("Sarvam sarvam-105b JSON payload must be an object.")
    return parsed


def _chat_text(system_prompt: str, user_prompt: str) -> str:
    client = get_sarvam_client()
    try:
        response = client.chat.completions_v2(
            model=MODEL_ID,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.2,
            reasoning_effort="low",
            max_tokens=2500,
        )
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam sarvam-105b request failed: {exc}") from exc

    content = ""
    if getattr(response, "choices", None):
        content = (response.choices[0].message.content or "").strip()
    if not content:
        raise SarvamServiceError("Sarvam sarvam-105b returned an empty text response.")
    return content


def parse_buyer_intake(
    raw_text: str,
    *,
    document_name: str = "buyer_intake",
    audio_timestamp: str | None = None,
) -> ParsedBuyerSpecResult:
    """
    Convert unstructured buyer requirements into a structured `ProductSpecData`
    with explicit `"missing"` values and verbatim evidence snippets.
    """
    system_prompt = (
        "You are a precision garment-sourcing specification parser. "
        "Extract ONLY explicitly stated buyer requirements into JSON. "
        "NEVER guess, infer, or invent missing numbers or terms; set any "
        "unspecified field to the exact string \"missing\". "
        "Return JSON with keys: `spec_data` and `evidence_snippets`. "
        "`spec_data` keys: product_name, quantity (int or \"missing\"), "
        "target_gsm (int or \"missing\"), gsm_tolerance (string or \"missing\"), "
        "cotton_pct (number or \"missing\"), fabric_finish (string or \"missing\"), "
        "fit_style (string or \"missing\"), custom_neck_labels_included (bool or \"missing\"), "
        "size_distribution (object or \"missing\"), incoterm (string or \"missing\"), "
        "destination (string or \"missing\"), target_unit_price_usd (number or \"missing\"), "
        "max_lead_time_days (int or \"missing\"), notes (string). "
        "`evidence_snippets` must map each populated field name to the exact verbatim "
        "substring from the buyer text."
    )
    payload = _chat_json(system_prompt, f"Buyer intake:\n{raw_text}")

    raw_spec = payload.get("spec_data") or {}
    spec_data = ProductSpecData.model_validate(raw_spec)

    # Compute missing_fields deterministically in Python from the validated schema
    # instead of trusting the LLM to list its own omissions.
    spec_dict = spec_data.model_dump()
    missing_fields = [
        key
        for key, value in spec_dict.items()
        if key != "notes" and value == MISSING_VALUE
    ]

    snippets = payload.get("evidence_snippets") or {}
    evidence: dict[str, EvidenceReference] = {}
    for field_name, value in spec_dict.items():
        if field_name == "notes" or value == MISSING_VALUE:
            continue
        snippet = str(snippets.get(field_name) or f"{field_name}: {value}").strip()
        evidence[field_name] = EvidenceReference(
            document_name=document_name,
            page=None,
            audio_timestamp=audio_timestamp,
            bbox=None,
            raw_snippet=snippet,
            confidence=0.9,
        )

    return ParsedBuyerSpecResult(
        spec_data=spec_data,
        missing_fields=missing_fields,
        evidence=evidence,
    )


def extract_terms_from_text(
    text: str,
    *,
    document_name: str,
    audio_timestamp: str | None = None,
) -> ExtractedTextTermsResult:
    """
    Extract structured supplier quote/voice commitments from translated text
    while keeping any unmentioned field explicitly as `"missing"`.
    """
    system_prompt = (
        "You extract structured manufacturing quotation commitments from a "
        "supplier message or voice transcript. NEVER guess unstated terms; "
        "use the exact string \"missing\" for any absent field. "
        "Return JSON with keys `extracted_fields` and `evidence_snippets`. "
        "`extracted_fields` keys: unit_price_usd (number or \"missing\"), "
        "gsm (int or \"missing\"), cotton_pct (number or \"missing\"), "
        "moq (int or \"missing\"), lead_time_days (int or \"missing\"), "
        "incoterm (string or \"missing\"), payment_terms (string or \"missing\"), "
        "custom_neck_labels_included (bool or \"missing\"), exclusions (array of strings). "
        "`evidence_snippets` maps each non-missing field to a verbatim quote."
    )
    payload = _chat_json(system_prompt, f"Supplier text:\n{text}")

    extracted = ExtractedQuoteFields.model_validate(payload.get("extracted_fields") or {})
    snippets = payload.get("evidence_snippets") or {}

    evidence_refs: dict[str, EvidenceReference] = {}
    for field_name, value in extracted.model_dump().items():
        if value == MISSING_VALUE or (field_name == "exclusions" and not value):
            continue
        snippet = str(snippets.get(field_name) or f"{field_name}: {value}").strip()
        evidence_refs[field_name] = EvidenceReference(
            document_name=document_name,
            page=None,
            audio_timestamp=audio_timestamp,
            bbox=None,
            raw_snippet=snippet,
            confidence=0.88,
        )

    return ExtractedTextTermsResult(
        extracted_fields=extracted,
        evidence_refs=evidence_refs,
    )


def explain_deviations_and_draft_clarification(
    spec_data: dict[str, Any],
    supplier_name: str,
    deviations: list[dict[str, Any]],
) -> ClarificationDraftResult:
    """
    Explain already-computed deterministic deviations and draft a clear, polite
    buyer clarification message in English for human review before Hindi translation.
    """
    system_prompt = (
        "You are a sourcing operations advisor. Do NOT invent new numbers, "
        "recalculate differences, or echo the input JSON. Summarize ONLY the "
        "deterministic deviations provided and draft a concise, polite clarification "
        "message (3-5 sentences) from the buyer to the Indian supplier asking them "
        "to confirm or revise those exact points. "
        "Return ONLY a JSON object with exactly two string keys: "
        "`explanation_summary` and `english_clarification`."
    )
    compact_deviations = [
        {
            "axis": d.get("axis"),
            "field": d.get("field_name"),
            "severity": d.get("severity"),
            "expected": d.get("expected_value"),
            "observed": d.get("observed_value"),
            "reason": d.get("explanation"),
        }
        for d in deviations
    ]
    user_prompt = json.dumps(
        {
            "supplier_name": supplier_name,
            "target_quantity": spec_data.get("quantity"),
            "target_gsm": spec_data.get("target_gsm"),
            "cotton_pct": spec_data.get("cotton_pct"),
            "custom_neck_labels_included": spec_data.get("custom_neck_labels_included"),
            "destination": spec_data.get("destination"),
            "deviations": compact_deviations,
        },
        ensure_ascii=False,
    )
    payload = _chat_json(system_prompt, user_prompt)
    return ClarificationDraftResult(
        explanation_summary=str(payload.get("explanation_summary", "")).strip(),
        english_clarification=str(payload.get("english_clarification", "")).strip(),
    )


def answer_project_rag(
    question: str,
    context_chunks: list[dict[str, Any]],
) -> RagAnswerResult:
    """
    Answer a buyer question grounded strictly in retrieved project chunks.
    """
    if not context_chunks:
        return RagAnswerResult(
            answer=(
                "No project documents or transcripts have been indexed yet. "
                "Upload supplier quotes or voice notes before asking questions."
            ),
            cited_documents=[],
        )

    system_prompt = (
        "You are SourceRelay's evidence-grounded sourcing analyst. "
        "Answer ONLY using the provided context snippets. "
        "Cite source document names and pages/timestamps inline (e.g. [quote.pdf, p.1]). "
        "If the context does not confirm something, explicitly say it is missing/unconfirmed."
    )
    formatted_context = "\n\n".join(
        f"[{c.get('document_name', 'unknown')} | {c.get('location', 'n/a')}] "
        f"{c.get('text', '')}"
        for c in context_chunks
    )
    answer = _chat_text(
        system_prompt,
        f"Context:\n{formatted_context}\n\nBuyer Question: {question}",
    )
    cited = sorted(
        {
            str(c["document_name"])
            for c in context_chunks
            if c.get("document_name") and c["document_name"] in answer
        }
    )
    return RagAnswerResult(answer=answer, cited_documents=cited)
