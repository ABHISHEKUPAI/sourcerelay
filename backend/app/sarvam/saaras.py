"""
Sarvam Speech-to-Text (`saaras:v4`) integration.

Used for:
- Transcribing supplier Hindi / Hinglish (code-mixed) voice notes with segment
  timestamps so extracted commitments cite exact `MM:SS-MM:SS` audio spans.
- Transcribing buyer spoken sourcing requirements during multimodal intake.
"""

from typing import Literal

from pydantic import BaseModel, Field

from app.sarvam.client import SarvamServiceError, get_sarvam_client


class TranscriptSegment(BaseModel):
    start_seconds: float
    end_seconds: float
    audio_timestamp: str
    text: str


class TranscriptionResult(BaseModel):
    model: str = "saaras:v4"
    mode: str
    transcript: str
    detected_language: str | None = None
    language_probability: float | None = None
    segments: list[TranscriptSegment] = Field(default_factory=list)
    request_id: str | None = None


def _format_mmss(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    minutes, secs = divmod(total, 60)
    return f"{minutes:02d}:{secs:02d}"


def transcribe_audio(
    file_bytes: bytes,
    filename: str,
    *,
    mode: Literal["codemix", "translate", "transcribe", "verbatim", "translit"] = "codemix",
    language_code: str = "unknown",
    with_timestamps: bool = True,
    keyterms: list[str] | None = None,
) -> TranscriptionResult:
    """
    Transcribe audio via Sarvam `saaras:v4`.

    Defaults to `codemix` mode so mixed Hindi/English textile terms ("220 GSM",
    "MOQ", "combed cotton") stay intact alongside Hindi speech.
    """
    if not file_bytes:
        raise ValueError("Cannot transcribe empty audio file.")

    client = get_sarvam_client()
    try:
        response = client.speech_to_text.transcribe(
            file=(filename, file_bytes),
            model="saaras:v4",
            mode=mode,
            language_code=language_code,
            with_timestamps=with_timestamps,
            timestamp_granularity="segment",
            keyterms=keyterms or ["GSM", "MOQ", "combed cotton", "Tiruppur", "FOB", "CIF", "DDP"],
        )
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam saaras:v4 transcription failed: {exc}") from exc

    segments: list[TranscriptSegment] = []
    if response.segments:
        for seg in response.segments:
            start = float(getattr(seg, "start", 0.0) or 0.0)
            end = float(getattr(seg, "end", 0.0) or 0.0)
            text = (getattr(seg, "transcript", None) or getattr(seg, "text", "") or "").strip()
            segments.append(
                TranscriptSegment(
                    start_seconds=start,
                    end_seconds=end,
                    audio_timestamp=f"{_format_mmss(start)}-{_format_mmss(end)}",
                    text=text,
                )
            )
    elif response.timestamps and response.timestamps.start_time_seconds:
        starts = response.timestamps.start_time_seconds
        ends = response.timestamps.end_time_seconds
        words = response.timestamps.words
        for idx, (s, e) in enumerate(zip(starts, ends)):
            word = words[idx] if idx < len(words) else ""
            segments.append(
                TranscriptSegment(
                    start_seconds=float(s),
                    end_seconds=float(e),
                    audio_timestamp=f"{_format_mmss(float(s))}-{_format_mmss(float(e))}",
                    text=word,
                )
            )

    return TranscriptionResult(
        mode=mode,
        transcript=response.transcript.strip(),
        detected_language=response.language_code,
        language_probability=response.language_probability,
        segments=segments,
        request_id=response.request_id,
    )
