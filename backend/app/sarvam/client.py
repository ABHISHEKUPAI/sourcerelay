"""
Shared Sarvam AI client factory and error boundary.

All 7 Sarvam modules in `backend/app/sarvam/` obtain credentials through this
module so that a missing `SARVAM_API_KEY` always fails loudly with
`SarvamConfigurationError` instead of returning fake responses.
"""

from functools import lru_cache

from sarvamai import SarvamAI

from app.core.config import get_settings

SARVAM_API_BASE_V2 = "https://api.sarvam.ai/v2"


class SarvamServiceError(RuntimeError):
    """Raised when an upstream Sarvam AI call fails or returns an invalid payload."""


@lru_cache(maxsize=1)
def _build_client(api_key: str) -> SarvamAI:
    return SarvamAI(api_subscription_key=api_key)


def get_sarvam_client() -> SarvamAI:
    """Return an authenticated SarvamAI SDK client, failing fast if unconfigured."""
    api_key = get_settings().require_sarvam_api_key()
    return _build_client(api_key)


def get_sarvam_auth_headers() -> dict[str, str]:
    """Return HTTP headers for direct Sarvam REST endpoints (e.g., /v2/embeddings)."""
    api_key = get_settings().require_sarvam_api_key()
    return {
        "api-subscription-key": api_key,
        "Content-Type": "application/json",
    }
