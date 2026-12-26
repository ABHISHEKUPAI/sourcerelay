"""
Isolated Sarvam AI integration layer (populated in Phase 2).

Architectural boundary:
All 7 Sarvam AI integrations (saaras, mayura, bulbul, vision_extract,
reasoning, embeddings, prism) live exclusively in this package so that
API credentials, retries, and response normalization never leak into
frontend code or deterministic business logic.
"""
