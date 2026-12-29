"""
Isolated Sarvam AI integration layer (all 7 required services).

Modules:
- `saaras.py`: Speech-to-Text (`saaras:v4`)
- `mayura.py`: Translation (`mayura:v1`)
- `bulbul.py`: Text-to-Speech (`bulbul:v4-flash`)
- `vision_extract.py`: Document AI (`sarvam-vision-v1`)
- `reasoning.py`: Reasoning LLM (`sarvam-105b`)
- `embeddings.py`: Embeddings (`embeddinggemma-2` via `/v2/embeddings`)
- `prism.py`: Calibrated Guardrail & Decision Model (`sarvam-prism` via `/v2/systemone`)
"""

from app.sarvam.bulbul import SpeechSynthesisResult, synthesize_speech
from app.sarvam.client import SarvamServiceError
from app.sarvam.embeddings import cosine_similarity, embed_documents, embed_query
from app.sarvam.mayura import TranslationResult, translate_text
from app.sarvam.prism import GuardrailDecision, inspect_untrusted_text
from app.sarvam.reasoning import (
    ClarificationDraftResult,
    ExtractedTextTermsResult,
    ParsedBuyerSpecResult,
    RagAnswerResult,
    answer_project_rag,
    explain_deviations_and_draft_clarification,
    extract_credibility_signals_batch,
    extract_supplier_candidates_batch,
    extract_terms_from_text,
    extract_trade_expos_batch,
    parse_buyer_intake,
)
from app.sarvam.saaras import TranscriptionResult, transcribe_audio
from app.sarvam.vision_extract import (
    DocumentExtractionResult,
    DocumentParseResult,
    extract_business_card_from_image,
    extract_certificate_from_document,
    extract_quotation_from_document,
    parse_document_layout,
)

__all__ = [
    "ClarificationDraftResult",
    "DocumentExtractionResult",
    "DocumentParseResult",
    "ExtractedTextTermsResult",
    "GuardrailDecision",
    "ParsedBuyerSpecResult",
    "RagAnswerResult",
    "SarvamServiceError",
    "SpeechSynthesisResult",
    "TranscriptionResult",
    "TranslationResult",
    "answer_project_rag",
    "cosine_similarity",
    "embed_documents",
    "embed_query",
    "explain_deviations_and_draft_clarification",
    "extract_business_card_from_image",
    "extract_certificate_from_document",
    "extract_credibility_signals_batch",
    "extract_quotation_from_document",
    "extract_supplier_candidates_batch",
    "extract_terms_from_text",
    "extract_trade_expos_batch",
    "inspect_untrusted_text",
    "parse_buyer_intake",
    "parse_document_layout",
    "synthesize_speech",
    "transcribe_audio",
    "translate_text",
]
