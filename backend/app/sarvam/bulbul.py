"""
Sarvam Text-to-Speech (`bulbul:v4-flash`) integration.

Synthesizes natural Hindi spoken clarification messages after explicit buyer
approval in the HITL workflow, returning playable base64 + raw bytes.
"""

import base64
from typing import Literal

from pydantic import BaseModel

from app.sarvam.client import SarvamServiceError, get_sarvam_client

CODEC_MIME_MAP: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "opus": "audio/opus",
    "flac": "audio/flac",
    "aac": "audio/aac",
    "linear16": "audio/L16",
}


LANGUAGE_DEFAULT_SPEAKERS: dict[str, str] = {
    "hi-IN": "shubh_hi_customer",
    "ta-IN": "gokul_ta_narration",
    "gu-IN": "pooja_gu_customer",
    "ml-IN": "shubh",
    "en-IN": "shubh_en_narration",
}

LANGUAGE_ALLOWED_SPEAKERS: dict[str, set[str]] = {
    "hi-IN": {"shubh_hi_customer", "ritu_hi_conversation", "aditya_hi_conversational", "shubh", "ritu"},
    "ta-IN": {"gokul_ta_narration", "vijay_ta_narration", "aravind_ta_ads", "mani", "gokul", "vijay"},
    "gu-IN": {"pooja_gu_customer", "bhavik_gu_conversation", "pooja_gu_conversational", "pooja"},
    "ml-IN": {"shubh", "ritu", "priya", "aditya", "mani"},
    "en-IN": {"shubh_en_narration", "neha_en_customer", "ishita_en_customer", "dev_en_conversational", "shubh"},
}


def resolve_tts_speaker(language_code: str, requested_speaker: str | None) -> str:
    """Return a speaker compatible with `language_code` in bulbul:v4-flash."""
    allowed = LANGUAGE_ALLOWED_SPEAKERS.get(language_code)
    if requested_speaker and allowed and requested_speaker in allowed:
        return requested_speaker
    return LANGUAGE_DEFAULT_SPEAKERS.get(language_code, "shubh_hi_customer")


class SpeechSynthesisResult(BaseModel):
    model: str = "bulbul:v4-flash"
    speaker: str
    language_code: str
    codec: str
    mime_type: str
    audio_base64: str
    size_bytes: int
    request_id: str | None = None


def synthesize_speech(
    text: str,
    *,
    language_code: str = "hi-IN",
    speaker: str = "shubh_hi_customer",
    output_audio_codec: Literal["wav", "mp3", "opus", "flac", "aac", "linear16"] = "wav",
    pace: float = 1.0,
    speech_sample_rate: int = 22050,
) -> SpeechSynthesisResult:
    """
    Generate spoken audio via Sarvam `bulbul:v4-flash`.

    Uses WAV by default so browser `<audio>` playback and `saaras:v4` round-trip
    verification work universally without transcoding.
    """
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("Cannot synthesize empty text.")

    client = get_sarvam_client()
    try:
        response = client.text_to_speech.convert(
            text=cleaned,
            language_code=language_code,
            speaker=speaker,
            model="bulbul:v4-flash",
            pace=pace,
            speech_sample_rate=speech_sample_rate,
            output_audio_codec=output_audio_codec,
            enable_preprocessing=True,
        )
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam bulbul:v4-flash TTS failed: {exc}") from exc

    if not response.audios:
        raise SarvamServiceError("Sarvam bulbul:v4-flash returned an empty audio list.")

    audio_b64 = response.audios[0]
    raw_bytes = base64.b64decode(audio_b64)

    return SpeechSynthesisResult(
        speaker=speaker,
        language_code=language_code,
        codec=output_audio_codec,
        mime_type=CODEC_MIME_MAP.get(output_audio_codec, "application/octet-stream"),
        audio_base64=audio_b64,
        size_bytes=len(raw_bytes),
        request_id=response.request_id,
    )
