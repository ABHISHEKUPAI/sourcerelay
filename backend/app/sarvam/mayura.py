"""
Sarvam Translation (`mayura:v1`) integration.

Preserves the original source text while translating:
- Supplier messages (Hindi / code-mixed -> English) for buyer review.
- Buyer-approved clarification drafts (English -> Hindi) prior to Bulbul TTS.
"""

from typing import Literal

from pydantic import BaseModel

from app.sarvam.client import SarvamServiceError, get_sarvam_client

# Mayura REST endpoint accepts up to 1000 chars per request; we chunk cleanly
# on sentence/whitespace boundaries if a longer supplier note is supplied.
MAX_MAYURA_CHARS = 950


class TranslationResult(BaseModel):
    model: str = "mayura:v1"
    original_text: str
    translated_text: str
    source_language_code: str
    target_language_code: str


def _chunk_text(text: str, limit: int = MAX_MAYURA_CHARS) -> list[str]:
    cleaned = text.strip()
    if len(cleaned) <= limit:
        return [cleaned]

    chunks: list[str] = []
    remaining = cleaned
    while len(remaining) > limit:
        split_at = max(
            remaining.rfind(". ", 0, limit),
            remaining.rfind("। ", 0, limit),
            remaining.rfind("\n", 0, limit),
            remaining.rfind(" ", 0, limit),
        )
        if split_at <= 0:
            split_at = limit
        else:
            split_at += 1
        chunks.append(remaining[:split_at].strip())
        remaining = remaining[split_at:].strip()
    if remaining:
        chunks.append(remaining)
    return chunks


def translate_text(
    text: str,
    *,
    source_language_code: str = "auto",
    target_language_code: str = "en-IN",
    mode: Literal[
        "formal", "modern-colloquial", "classic-colloquial", "code-mixed"
    ] = "modern-colloquial",
    numerals_format: Literal["international", "native"] = "international",
) -> TranslationResult:
    """
    Translate text via Sarvam `mayura:v1`, preserving the original text untouched.
    """
    stripped = text.strip()
    if not stripped:
        raise ValueError("Cannot translate empty text.")

    client = get_sarvam_client()
    chunks = _chunk_text(stripped)
    translated_parts: list[str] = []
    detected_source = source_language_code

    for chunk in chunks:
        try:
            response = client.text.translate(
                input=chunk,
                source_language_code=source_language_code,
                target_language_code=target_language_code,
                model="mayura:v1",
                mode=mode,
                numerals_format=numerals_format,
            )
        except Exception as exc:
            raise SarvamServiceError(f"Sarvam mayura:v1 translation failed: {exc}") from exc

        translated_parts.append(response.translated_text.strip())
        if response.source_language_code:
            detected_source = response.source_language_code

    return TranslationResult(
        original_text=stripped,
        translated_text=" ".join(translated_parts).strip(),
        source_language_code=detected_source,
        target_language_code=target_language_code,
    )
