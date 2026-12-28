"""
Application settings loaded from the monorepo root `.env` (or environment).

Why centralize configuration here:
1. Keeps `SARVAM_API_KEY` and `DATABASE_URL` strictly server-side inside FastAPI.
2. Enforces fail-fast validation (`require_sarvam_api_key`) so missing
   credentials raise an explicit configuration error instead of returning
   silent mocks or hardcoded AI responses.
"""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve the monorepo root `.env` regardless of whether uvicorn is launched
# from `sourcerelay/` or `sourcerelay/backend/`.
REPO_ROOT = Path(__file__).resolve().parents[3]
ROOT_ENV_FILE = REPO_ROOT / ".env"


class SarvamConfigurationError(RuntimeError):
    """Raised when an operation requires SARVAM_API_KEY and it is not configured."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(ROOT_ENV_FILE), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "SourceRelay API"
    app_version: str = "0.1.0"
    environment: str = Field(default="development", alias="ENVIRONMENT")

    # Empty string by default so `/health` can start and report configuration
    # status cleanly during Phase 0; any Sarvam call must invoke `require_sarvam_api_key()`.
    sarvam_api_key: str = Field(default="", alias="SARVAM_API_KEY")
    # Optional Tavily API key for live supplier discovery; falls back to ddgs when unset.
    tavily_api_key: str = Field(default="", alias="TAVILY_API_KEY")
    database_url: str = Field(
        default="postgresql+psycopg://sourcerelay:sourcerelay@localhost:5432/sourcerelay",
        alias="DATABASE_URL",
    )

    backend_host: str = Field(default="0.0.0.0", alias="BACKEND_HOST")
    backend_port: int = Field(default=8000, alias="BACKEND_PORT")
    cors_origins: str = Field(default="http://localhost:3000", alias="CORS_ORIGINS")

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse comma-separated CORS origins into a clean list for FastAPI."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_sarvam_configured(self) -> bool:
        return bool(self.sarvam_api_key.strip())

    @property
    def is_tavily_configured(self) -> bool:
        return bool(self.tavily_api_key.strip())

    def require_sarvam_api_key(self) -> str:
        """
        Return the configured SARVAM_API_KEY or raise SarvamConfigurationError.

        Every module in `backend/app/sarvam/` must call this before issuing an
        upstream request so missing keys fail loudly rather than faking output.
        """
        key = self.sarvam_api_key.strip()
        if not key:
            raise SarvamConfigurationError(
                "SARVAM_API_KEY is missing. Set SARVAM_API_KEY in your root `.env` "
                "file (see `.env.example`) before invoking Sarvam AI services."
            )
        return key


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Cached settings singleton; clear cache in tests if env vars change."""
    return Settings()
