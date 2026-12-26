"""
Sarvam Embeddings (`embeddinggemma-2` via `POST /v2/embeddings`) integration.

Enforces EmbeddingGemma-2's mandatory task prefixes (`title: ... | text: ...`
for passages and `task: search result | query: ...` for search queries) and
returns 768-dimensional unit-length vectors for project-scoped RAG retrieval.
"""

import math
from typing import Sequence

import httpx

from app.sarvam.client import (
    SARVAM_API_BASE_V2,
    SarvamServiceError,
    get_sarvam_auth_headers,
)

EMBEDDING_MODEL = "embeddinggemma-2"
EMBEDDINGS_URL = f"{SARVAM_API_BASE_V2}/embeddings"


def _post_embeddings(inputs: list[str]) -> list[list[float]]:
    if not inputs:
        return []

    headers = get_sarvam_auth_headers()
    try:
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(
                EMBEDDINGS_URL,
                headers=headers,
                json={"model": EMBEDDING_MODEL, "input": inputs},
            )
            resp.raise_for_status()
            payload = resp.json()
    except httpx.HTTPStatusError as exc:
        raise SarvamServiceError(
            f"Sarvam /v2/embeddings HTTP {exc.response.status_code}: {exc.response.text}"
        ) from exc
    except Exception as exc:
        raise SarvamServiceError(f"Sarvam /v2/embeddings request failed: {exc}") from exc

    data = payload.get("data") or []
    if len(data) != len(inputs):
        raise SarvamServiceError(
            f"Expected {len(inputs)} embeddings from Sarvam, received {len(data)}."
        )
    # Sort by `index` to preserve input ordering reliably.
    ordered = sorted(data, key=lambda item: item.get("index", 0))
    return [[float(x) for x in item["embedding"]] for item in ordered]


def embed_documents(
    texts: Sequence[str],
    *,
    titles: Sequence[str | None] | None = None,
) -> list[list[float]]:
    """
    Embed document/transcript chunks using EmbeddingGemma-2 passage formatting.
    """
    formatted: list[str] = []
    for idx, text in enumerate(texts):
        title = titles[idx] if titles and idx < len(titles) and titles[idx] else "none"
        formatted.append(f"title: {title} | text: {text.strip()}")
    return _post_embeddings(formatted)


def embed_query(query: str) -> list[float]:
    """
    Embed a buyer search query using EmbeddingGemma-2 search-result task prefix.
    """
    cleaned = query.strip()
    if not cleaned:
        raise ValueError("Cannot embed an empty query.")
    vectors = _post_embeddings([f"task: search result | query: {cleaned}"])
    return vectors[0]


def cosine_similarity(vec_a: Sequence[float], vec_b: Sequence[float]) -> float:
    """
    Compute cosine similarity between two embedding vectors (safe for any norm).
    """
    if len(vec_a) != len(vec_b) or not vec_a:
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)
