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
    TechnicalSpecItem,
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
    Convert unstructured buyer requirements (any manufacturing category) into
    universal fields + dynamic `technical_specs[]` with explicit `"missing"` flags.
    """
    system_prompt = (
        "You are a precision manufacturing sourcing specification parser across ALL "
        "industries (Apparel, Packaging, Precision Manufacturing, Leather, Electronics, etc.). "
        "Extract ONLY explicitly stated buyer requirements into JSON. "
        "NEVER guess or invent missing numbers; set unspecified universal fields to \"missing\" "
        "and set unspecified technical_specs values to null.\n"
        "Return JSON with keys: `spec_data` and `evidence_snippets`.\n"
        "`spec_data` keys:\n"
        "- product_name (string or \"missing\")\n"
        "- category (e.g., \"Apparel\", \"Packaging\", \"Precision Manufacturing\", \"Leather\", \"Electronics\")\n"
        "- quantity (int or \"missing\")\n"
        "- destination (string or \"missing\")\n"
        "- target_unit_price_usd (number or \"missing\")\n"
        "- max_lead_time_days (int or \"missing\")\n"
        "- incoterm (string or \"missing\")\n"
        "- notes (string)\n"
        "- technical_specs: array of objects, each with:\n"
        "  {key (snake_case), label (Human Title), value (number|bool|string|null), "
        "unit (string|null), rule_type (\"numeric_min\"|\"numeric_max\"|\"numeric_tolerance\"|\"exact\"|\"boolean\"), "
        "tolerance (number|null), source_citation (verbatim substring or null)}\n"
        "Include both stated technical specs AND 2-3 critical category-relevant missing specs with value=null "
        "(e.g. for Packaging: dimensions, moisture_resistance; for Apparel: gsm_tolerance/size_distribution; "
        "for CNC/Hardware: surface_finish, material_grade).\n"
        "`evidence_snippets` must map populated universal field names to verbatim substrings."
    )
    payload = _chat_json(system_prompt, f"Buyer intake:\n{raw_text}")

    raw_spec = payload.get("spec_data") or {}
    spec_data = ProductSpecData.model_validate(raw_spec)

    # Compute missing_fields deterministically across universal + dynamic technical_specs[]
    spec_dict = spec_data.model_dump()
    missing_fields = [
        key
        for key, value in spec_dict.items()
        if key not in {"notes", "technical_specs", "category"} and value == MISSING_VALUE
    ]
    for item in spec_data.technical_specs:
        if item.value is None or item.value == MISSING_VALUE:
            missing_fields.append(item.key)

    snippets = payload.get("evidence_snippets") or {}
    evidence: dict[str, EvidenceReference] = {}
    for field_name, value in spec_dict.items():
        if field_name in {"notes", "technical_specs", "category"} or value == MISSING_VALUE:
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

    for item in spec_data.technical_specs:
        if item.value is not None and item.value != MISSING_VALUE:
            snippet = (
                item.source_citation
                or str(snippets.get(item.key) or f"{item.label}: {item.value}")
            ).strip()
            evidence[item.key] = EvidenceReference(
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
    technical_specs: list[dict[str, Any]] | None = None,
) -> ExtractedTextTermsResult:
    """
    Extract universal commercial terms AND dynamic category-specific technical
    values from a translated supplier voice note or message.
    """
    spec_items = [TechnicalSpecItem.model_validate(s) for s in (technical_specs or [])]
    dynamic_desc = "\n".join(
        f"- {s.key} ({s.label}{f', unit: {s.unit}' if s.unit else ''}, type: {s.rule_type})"
        for s in spec_items
    )
    dynamic_keys_hint = (
        f"Also extract `technical_values` as an object mapping these exact keys to "
        f"stated values (or \"missing\" if not mentioned):\n{dynamic_desc}"
        if spec_items
        else "Also extract `technical_values` as an object of any stated technical attributes."
    )

    system_prompt = (
        "You extract structured manufacturing quotation commitments from a "
        "supplier message or voice transcript. NEVER guess unstated terms; "
        "use the exact string \"missing\" for any absent field.\n"
        "Return JSON with keys `extracted_fields` and `evidence_snippets`.\n"
        "`extracted_fields` keys: unit_price_usd (number or \"missing\"), "
        "moq (int or \"missing\"), lead_time_days (int or \"missing\"), "
        "incoterm (string or \"missing\"), payment_terms (string or \"missing\"), "
        "exclusions (array of strings), technical_values (object).\n"
        f"{dynamic_keys_hint}\n"
        "`evidence_snippets` maps each non-missing field/technical key to a verbatim quote."
    )
    payload = _chat_json(system_prompt, f"Supplier text:\n{text}")

    raw_extracted = dict(payload.get("extracted_fields") or {})
    raw_tech = dict(raw_extracted.get("technical_values") or {})
    for s in spec_items:
        if s.key not in raw_tech and s.key in raw_extracted:
            raw_tech[s.key] = raw_extracted[s.key]
        if s.key not in raw_tech or raw_tech[s.key] is None:
            raw_tech[s.key] = MISSING_VALUE
    raw_extracted["technical_values"] = raw_tech

    extracted = ExtractedQuoteFields.model_validate(raw_extracted)
    snippets = payload.get("evidence_snippets") or {}

    evidence_refs: dict[str, EvidenceReference] = {}
    for field_name, value in extracted.model_dump().items():
        if field_name == "technical_values":
            continue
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

    for tech_key, tech_val in extracted.technical_values.items():
        if tech_val is None or tech_val == MISSING_VALUE:
            continue
        snippet = str(snippets.get(tech_key) or f"{tech_key}: {tech_val}").strip()
        evidence_refs[tech_key] = EvidenceReference(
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
