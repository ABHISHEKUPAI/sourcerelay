"""
Phase 2 Sarvam AI verification endpoints.

Exposes server-side diagnostic routes to exercise each of the 7 Sarvam AI
integrations with real inputs and clear failure reporting if `SARVAM_API_KEY`
is missing (`503`) or upstream calls fail (`502`).
"""

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel, Field

from app.core.config import SarvamConfigurationError
from app.sarvam import (
    SarvamServiceError,
    cosine_similarity,
    embed_documents,
    embed_query,
    extract_quotation_from_document,
    inspect_untrusted_text,
    parse_buyer_intake,
    synthesize_speech,
    transcribe_audio,
    translate_text,
)

router = APIRouter(prefix="/api/sarvam", tags=["sarvam-verification"])


class TranslateVerifyRequest(BaseModel):
    text: str
    source_language_code: str = "auto"
    target_language_code: str = "en-IN"


class TtsVerifyRequest(BaseModel):
    text: str
    language_code: str = "hi-IN"
    speaker: str = "shubh_hi_customer"


class ReasoningVerifyRequest(BaseModel):
    raw_intake_text: str


class EmbeddingsVerifyRequest(BaseModel):
    documents: list[str] = Field(min_length=1)
    query: str


class PrismVerifyRequest(BaseModel):
    text: str
    source_label: str = "supplier_document"


def _map_sarvam_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    if isinstance(exc, SarvamServiceError):
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        )
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=str(exc),
    )


@router.post("/transcribe")
async def verify_saaras_stt(
    file: UploadFile = File(...),
    mode: str = Form("codemix"),
    language_code: str = Form("unknown"),
):
    """Verify `saaras:v4` Speech-to-Text."""
    try:
        raw = await file.read()
        return transcribe_audio(
            raw,
            file.filename or "audio.wav",
            mode=mode,  # type: ignore[arg-type]
            language_code=language_code,
        )
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/translate")
def verify_mayura_translate(payload: TranslateVerifyRequest):
    """Verify `mayura:v1` translation."""
    try:
        return translate_text(
            payload.text,
            source_language_code=payload.source_language_code,
            target_language_code=payload.target_language_code,
        )
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/tts")
def verify_bulbul_tts(payload: TtsVerifyRequest):
    """Verify `bulbul:v4-flash` Text-to-Speech."""
    try:
        return synthesize_speech(
            payload.text,
            language_code=payload.language_code,
            speaker=payload.speaker,
        )
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/vision-extract")
async def verify_vision_extract(
    file: UploadFile = File(...),
    language: str = Form("en-IN"),
):
    """Verify `sarvam-vision-v1` Document AI extraction."""
    try:
        raw = await file.read()
        return extract_quotation_from_document(
            raw,
            file.filename or "quote.pdf",
            language=language,
        )
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/parse-intake")
def verify_sarvam_105b(payload: ReasoningVerifyRequest):
    """Verify `sarvam-105b` buyer intake parsing."""
    try:
        return parse_buyer_intake(payload.raw_intake_text)
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/embeddings")
def verify_embeddinggemma(payload: EmbeddingsVerifyRequest):
    """Verify `embeddinggemma-2` via `/v2/embeddings` and return ranked cosine scores."""
    try:
        doc_vecs = embed_documents(payload.documents)
        query_vec = embed_query(payload.query)
        ranked = sorted(
            [
                {
                    "document": doc,
                    "cosine_similarity": round(cosine_similarity(query_vec, vec), 4),
                    "dimensions": len(vec),
                }
                for doc, vec in zip(payload.documents, doc_vecs)
            ],
            key=lambda item: item["cosine_similarity"],
            reverse=True,
        )
        return {"model": "embeddinggemma-2", "results": ranked}
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc


@router.post("/guardrail")
def verify_sarvam_prism(payload: PrismVerifyRequest):
    """Verify `sarvam-prism` prompt-injection and risk guardrail."""
    try:
        return inspect_untrusted_text(
            payload.text,
            source_label=payload.source_label,
        )
    except Exception as exc:
        raise _map_sarvam_error(exc) from exc
