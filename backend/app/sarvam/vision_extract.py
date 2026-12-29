"""
Sarvam Document AI (`sarvam-vision-v1`) integration via `client.doc_ai`.

Provides two complementary Document AI pipelines:
1. `extract_quotation_from_document`: Structured schema extraction with field-level
   `annotations` (confidence + source pages/bounding boxes), normalizing any
   absent field explicitly to `"missing"`.
2. `parse_document_layout`: Full-page OCR/layout parsing returning page text and
   blocks so untrusted PDFs/images can be scanned by `sarvam-prism` for hidden
   prompt injections and indexed by `embeddinggemma-2` for RAG Q&A.
"""

import json
import mimetypes
import time
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.sarvam.client import SarvamServiceError, get_sarvam_client
from app.schemas.sourcing import (
    EvidenceReference,
    MISSING_VALUE,
    TechnicalSpecItem,
)

UNIVERSAL_QUOTATION_PROPERTIES: dict[str, Any] = {
    "supplier_name": {
        "type": "string",
        "description": "Supplier or company name printed on the quotation, or null if absent.",
    },
    "unit_price_usd": {
        "type": "number",
        "description": "Quoted unit price per piece in USD. Do not guess if missing or in another currency.",
    },
    "currency": {
        "type": "string",
        "description": "Quoted currency code (e.g., USD, INR, GBP).",
    },
    "moq": {
        "type": "integer",
        "description": "Minimum Order Quantity (units), or null if not stated.",
    },
    "lead_time_days": {
        "type": "integer",
        "description": "Production or delivery lead time in days, or null if not stated.",
    },
    "incoterm": {
        "type": "string",
        "description": "Shipping Incoterm (e.g., FOB, CIF, DDP, EXW), or null if absent.",
    },
    "payment_terms": {
        "type": "string",
        "description": "Payment terms (e.g., 30% advance, 70% against BL), or null if absent.",
    },
    "exclusions": {
        "type": "array",
        "items": {"type": "string"},
        "description": "Explicit exclusions or extra charges (e.g., 'labels billed extra', 'freight excluded').",
    },
}

DEFAULT_TECHNICAL_PROPERTIES: dict[str, Any] = {
    "gsm": {
        "type": "integer",
        "description": "Fabric weight in GSM stated in the quotation, or null if not stated.",
    },
    "cotton_pct": {
        "type": "number",
        "description": "Cotton composition percentage (0-100), or null if not stated.",
    },
    "custom_neck_labels_included": {
        "type": "boolean",
        "description": "True if custom neck labels are included in unit price, False if extra/excluded, null if not mentioned.",
    },
}


def build_quotation_schema(
    technical_specs: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """
    Build a dynamic Document AI extraction schema combining universal commercial
    properties with the active project's category-specific `technical_specs[]`.
    """
    props: dict[str, Any] = dict(UNIVERSAL_QUOTATION_PROPERTIES)
    tech_keys: list[str] = []

    if technical_specs:
        for raw_item in technical_specs:
            item = TechnicalSpecItem.model_validate(raw_item)
            tech_keys.append(item.key)
            if item.rule_type in {"numeric_min", "numeric_max", "numeric_tolerance"}:
                json_type = "number"
            elif item.rule_type == "boolean":
                json_type = "boolean"
            else:
                json_type = "string"
            unit_note = f" (unit: {item.unit})" if item.unit else ""
            props[item.key] = {
                "type": json_type,
                "description": (
                    f"{item.label}{unit_note} stated in the quotation, or null if not mentioned."
                ),
            }
    else:
        props.update(DEFAULT_TECHNICAL_PROPERTIES)
        tech_keys = list(DEFAULT_TECHNICAL_PROPERTIES.keys())

    return {"type": "object", "properties": props}, tech_keys


QUOTATION_EXTRACTION_SCHEMA: dict[str, Any] = build_quotation_schema()[0]

CERTIFICATE_EXTRACTION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "cert_type": {
            "type": "string",
            "description": "Certification or registration standard (e.g., ISO 9001:2015, GOTS, OEKO-TEX Standard 100, IEC, GST Registration, SA8000, WRAP, Sedex), or null if absent.",
        },
        "cert_number": {
            "type": "string",
            "description": "Certificate or license number printed on the certificate, or null if absent.",
        },
        "issuer": {
            "type": "string",
            "description": "Certifying body or issuing organization (e.g., Control Union, TUV SUD, SGS, Intertek, Hohenstein), or null if absent.",
        },
        "entity_name_on_cert": {
            "type": "string",
            "description": "Exact legal company or factory name printed as the certificate holder or licensee, or null if absent.",
        },
        "expiry_date": {
            "type": "string",
            "description": "Certificate expiration / valid-until date (YYYY-MM-DD preferred if full date is printed), or null if absent.",
        },
    },
}

BUSINESS_CARD_EXTRACTION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "name": {
            "type": "string",
            "description": "Company, mill, or factory name printed on the business card, or null if absent.",
        },
        "city": {
            "type": "string",
            "description": "City or industrial cluster name (e.g., Tiruppur, Surat, Pune, Moradabad), or null if absent.",
        },
        "state": {
            "type": "string",
            "description": "Indian state name (e.g., Tamil Nadu, Gujarat, Maharashtra), or null if absent.",
        },
        "website_or_email": {
            "type": "string",
            "description": "Company website URL or business email address printed on the card, or null if absent.",
        },
        "claimed_capabilities": {
            "type": "string",
            "description": "Short summary of products, fabrics, or manufacturing capabilities listed on the card, or null if absent.",
        },
        "gstin": {
            "type": "string",
            "description": "15-character Indian GSTIN if printed on the card, or null if absent.",
        },
    },
}

TERMINAL_SUCCESS_STATUSES = {"completed", "partially_completed"}
TERMINAL_FAILURE_STATUSES = {"failed", "rejected"}


class ParsedPageBlock(BaseModel):
    page: int
    text: str
    layout_tag: str | None = None
    bbox: list[float] | None = None


class DocumentParseResult(BaseModel):
    model: str = "sarvam-vision-v1"
    job_id: str
    document_name: str
    status: str
    full_text: str
    pages: list[ParsedPageBlock] = Field(default_factory=list)


class DocumentExtractionResult(BaseModel):
    model: str = "sarvam-vision-v1"
    job_id: str
    document_name: str
    status: str
    extracted_fields: dict[str, Any]
    evidence_refs: dict[str, EvidenceReference] = Field(default_factory=dict)
    raw_annotations: dict[str, Any] = Field(default_factory=dict)


def _guess_mime_type(filename: str) -> str:
    guessed, _ = mimetypes.guess_type(filename)
    return guessed or "application/pdf"


def _poll_doc_ai_job(
    job_id: str,
    *,
    poll_interval_s: float = 1.5,
    timeout_s: float = 120.0,
) -> str:
    client = get_sarvam_client()
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        status_resp = client.doc_ai.get_status(job_id)
        job_status = str(getattr(status_resp, "status", "")).lower()
        if job_status in TERMINAL_SUCCESS_STATUSES:
            return job_status
        if job_status in TERMINAL_FAILURE_STATUSES:
            raise SarvamServiceError(
                f"Sarvam Document AI job {job_id} ended with status '{job_status}'."
            )
        time.sleep(poll_interval_s)
    raise SarvamServiceError(
        f"Sarvam Document AI job {job_id} timed out after {timeout_s}s."
    )


def _normalize_bbox(
    raw_box: Any,
    *,
    page_width: float | None = None,
    page_height: float | None = None,
) -> list[float] | None:
    coords: list[float] | None = None
    if isinstance(raw_box, list) and len(raw_box) == 4:
        try:
            coords = [float(v) for v in raw_box]
        except (TypeError, ValueError):
            return None
    elif isinstance(raw_box, dict):
        if all(k in raw_box for k in ("x1", "y1", "x2", "y2")):
            coords = [float(raw_box[k]) for k in ("x1", "y1", "x2", "y2")]
        elif all(k in raw_box for k in ("left", "top", "right", "bottom")):
            coords = [float(raw_box[k]) for k in ("left", "top", "right", "bottom")]
        elif all(k in raw_box for k in ("x", "y", "width", "height")):
            x = float(raw_box["x"])
            y = float(raw_box["y"])
            coords = [x, y, x + float(raw_box["width"]), y + float(raw_box["height"])]

    if coords is None:
        return None

    if max(abs(v) for v in coords) > 1.05 and page_width and page_height:
        if page_width > 0 and page_height > 0:
            coords = [
                round(coords[0] / page_width, 4),
                round(coords[1] / page_height, 4),
                round(coords[2] / page_width, 4),
                round(coords[3] / page_height, 4),
            ]
    return coords


def _build_evidence_from_annotation(
    field_name: str,
    value: Any,
    annotation: Any,
    document_name: str,
) -> EvidenceReference:
    page: int | None = None
    bbox: list[float] | None = None
    confidence = 0.85
    snippet = f"{field_name}: {value}"

    if isinstance(annotation, dict):
        if annotation.get("confidence") is not None:
            try:
                confidence = max(0.0, min(1.0, float(annotation["confidence"])))
            except (TypeError, ValueError):
                pass
        sources = annotation.get("sources") or annotation.get("source") or []
        if isinstance(sources, dict):
            sources = [sources]
        if isinstance(sources, list) and sources:
            first = sources[0]
            if isinstance(first, dict):
                raw_page = (
                    first.get("page_num")
                    or first.get("page")
                    or first.get("page_number")
                )
                if raw_page is not None:
                    try:
                        page = max(1, int(raw_page))
                    except (TypeError, ValueError):
                        page = None
                pw = first.get("page_width") or first.get("width")
                ph = first.get("page_height") or first.get("height")
                bbox = _normalize_bbox(
                    first.get("bbox_norm")
                    or first.get("region_norm")
                    or first.get("bbox")
                    or first.get("bounding_box"),
                    page_width=float(pw) if pw else None,
                    page_height=float(ph) if ph else None,
                )
                raw_text = first.get("text") or first.get("snippet") or first.get("value")
                if raw_text:
                    snippet = str(raw_text).strip()

    return EvidenceReference(
        document_name=document_name,
        page=page,
        audio_timestamp=None,
        bbox=bbox,
        raw_snippet=snippet,
        confidence=confidence,
    )


def extract_quotation_from_document(
    file_bytes: bytes,
    filename: str,
    *,
    language: str = "en-IN",
    mode: Literal["basic", "advanced"] = "basic",
    schema: dict[str, Any] | None = None,
    technical_specs: list[dict[str, Any]] | None = None,
    instructions: str | None = None,
    timeout_s: float = 120.0,
) -> DocumentExtractionResult:
    """
    Run Sarvam `doc_ai.extract` (`sarvam-vision-v1`) on a PDF or image quotation
    using either an explicit schema or one dynamically generated from `technical_specs`.

    Never fills unprinted fields: any `None`/blank value becomes `"missing"`.
    """
    if not file_bytes:
        raise ValueError("Cannot extract fields from an empty document.")

    client = get_sarvam_client()
    mime_type = _guess_mime_type(filename)
    if schema is not None:
        target_schema = schema
        tech_keys: list[str] = []
    else:
        target_schema, tech_keys = build_quotation_schema(technical_specs)

    try:
        start_resp = client.doc_ai.extract(
            file=[(filename, file_bytes, mime_type)],
            schema=json.dumps(target_schema),
            language=language,
            output_format="json",
            model="sarvam-vision-v1",
            mode=mode,
            instructions=instructions
            or (
                "Extract only explicitly stated quotation fields. "
                "Return null for any field not explicitly printed; never guess."
            ),
            auto_orient=True,
        )
        final_status = _poll_doc_ai_job(start_resp.job_id, timeout_s=timeout_s)
        results = client.doc_ai.get_results(start_resp.job_id)
    except SarvamServiceError:
        raise
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam Document AI extract failed: {exc}") from exc

    raw_result: dict[str, Any] = dict(getattr(results, "result", {}) or {})
    annotations: dict[str, Any] = dict(getattr(results, "annotations", {}) or {})

    normalized_fields: dict[str, Any] = {}
    technical_values: dict[str, Any] = {}
    evidence_refs: dict[str, EvidenceReference] = {}

    for field_name in target_schema.get("properties", {}).keys():
        val = raw_result.get(field_name)
        if field_name == "exclusions":
            normalized_fields[field_name] = val if isinstance(val, list) else []
        elif val is None or (isinstance(val, str) and not val.strip()):
            normalized_fields[field_name] = MISSING_VALUE
            if field_name in tech_keys:
                technical_values[field_name] = MISSING_VALUE
        else:
            normalized_fields[field_name] = val
            if field_name in tech_keys:
                technical_values[field_name] = val
            evidence_refs[field_name] = _build_evidence_from_annotation(
                field_name=field_name,
                value=val,
                annotation=annotations.get(field_name),
                document_name=filename,
            )

    if tech_keys:
        normalized_fields["technical_values"] = technical_values

    return DocumentExtractionResult(
        job_id=start_resp.job_id,
        document_name=filename,
        status=final_status,
        extracted_fields=normalized_fields,
        evidence_refs=evidence_refs,
        raw_annotations=annotations,
    )


def extract_certificate_from_document(
    file_bytes: bytes,
    filename: str,
    *,
    language: str = "en-IN",
    mode: Literal["basic", "advanced"] = "basic",
    timeout_s: float = 120.0,
) -> DocumentExtractionResult:
    """
    Run Sarvam `doc_ai.extract` (`sarvam-vision-v1`) on a compliance certificate
    PDF or image to extract `cert_type`, `cert_number`, `issuer`,
    `entity_name_on_cert`, and `expiry_date`.
    """
    return extract_quotation_from_document(
        file_bytes,
        filename,
        language=language,
        mode=mode,
        schema=CERTIFICATE_EXTRACTION_SCHEMA,
        instructions=(
            "Extract only explicitly printed compliance certificate fields "
            "(cert_type, cert_number, issuer, entity_name_on_cert, expiry_date). "
            "Return null for any absent field; never guess. Normalize expiry_date "
            "to YYYY-MM-DD when full day/month/year is printed."
        ),
        timeout_s=timeout_s,
    )


def extract_business_card_from_image(
    file_bytes: bytes,
    filename: str,
    *,
    language: str = "en-IN",
    mode: Literal["basic", "advanced"] = "basic",
    timeout_s: float = 120.0,
) -> DocumentExtractionResult:
    """
    Run Sarvam `doc_ai.extract` (`sarvam-vision-v1`) on a trade-expo business card
    image to pre-fill supplier import fields (`name`, `city`, `state`,
    `website_or_email`, `claimed_capabilities`, `gstin`).
    """
    return extract_quotation_from_document(
        file_bytes,
        filename,
        language=language,
        mode=mode,
        schema=BUSINESS_CARD_EXTRACTION_SCHEMA,
        instructions=(
            "Extract only explicitly printed contact and factory details from this "
            "supplier business card (name, city, state, website_or_email, "
            "claimed_capabilities, gstin). Return null for any absent field; never guess."
        ),
        timeout_s=timeout_s,
    )


def parse_document_layout(
    file_bytes: bytes,
    filename: str,
    *,
    language: str = "en-IN",
    timeout_s: float = 120.0,
) -> DocumentParseResult:
    """
    Parse full document layout (`sarvam-vision-v1` Parse) into page-level blocks.
    Used for prompt-injection inspection (`sarvam-prism`) and RAG indexing.
    """
    if not file_bytes:
        raise ValueError("Cannot parse an empty document.")

    client = get_sarvam_client()
    mime_type = _guess_mime_type(filename)

    try:
        start_resp = client.doc_ai.parse(
            file=[(filename, file_bytes, mime_type)],
            language=language,
            output_format="json",
            model="sarvam-vision-v1",
            auto_orient=True,
        )
        final_status = _poll_doc_ai_job(start_resp.job_id, timeout_s=timeout_s)
        results = client.doc_ai.get_results(start_resp.job_id)
    except SarvamServiceError:
        raise
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam Document AI parse failed: {exc}") from exc

    pages_out: list[ParsedPageBlock] = []
    text_parts: list[str] = []

    documents = getattr(results, "documents", None) or []
    for doc in documents:
        doc_pages = getattr(doc, "pages", None) or []
        for page_idx, page_obj in enumerate(doc_pages, start=1):
            page_num = int(
                getattr(page_obj, "page_num", None)
                or getattr(page_obj, "page_number", None)
                or page_idx
            )
            blocks = getattr(page_obj, "blocks", None) or []
            if blocks:
                for block in blocks:
                    block_text = str(getattr(block, "text", "") or "").strip()
                    if not block_text:
                        continue
                    layout_tag = getattr(block, "layout_tag", None)
                    bbox = _normalize_bbox(
                        getattr(block, "bbox_norm", None)
                        or getattr(block, "bbox", None)
                    )
                    pages_out.append(
                        ParsedPageBlock(
                            page=page_num,
                            text=block_text,
                            layout_tag=layout_tag,
                            bbox=bbox,
                        )
                    )
                    text_parts.append(block_text)
            else:
                # Fallback if page carries plain markdown/text without block list
                page_text = str(
                    getattr(page_obj, "text", None)
                    or getattr(page_obj, "markdown", None)
                    or ""
                ).strip()
                if page_text:
                    pages_out.append(ParsedPageBlock(page=page_num, text=page_text))
                    text_parts.append(page_text)

    return DocumentParseResult(
        job_id=start_resp.job_id,
        document_name=filename,
        status=final_status,
        full_text="\n\n".join(text_parts).strip(),
        pages=pages_out,
    )
