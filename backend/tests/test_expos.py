"""
Zero-network unit tests for the daily-cached Indian Trade Expos service
(`app/services/expos_service.py`):
1. 24-hour cache hit returns DB rows with 0 search and 0 LLM calls.
2. Stale cache (>24h) refreshes via search + single-batch `sarvam-105b` extraction,
   rejecting fabricated URLs and defaulting unstated dates to `"Check official site"`.
3. Graceful fallback serves curated recurring Indian expos (`is_fallback=True`)
   when search fails or yields no valid URLs.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import uuid

import pytest

from app.sarvam import reasoning as reasoning_mod
from app.services import expos_service as expos_mod


class _FakeScalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeDB:
    def __init__(self, initial_rows=None):
        self.rows = list(initial_rows or [])
        self.deleted = False

    def scalars(self, _stmt):
        return _FakeScalars(self.rows)

    def execute(self, _stmt):
        self.deleted = True
        self.rows = []

    def add(self, obj):
        if getattr(obj, "id", None) is None:
            obj.id = uuid.uuid4()
        self.rows.append(obj)

    def flush(self):
        pass


def test_expos_24h_cache_hit_burns_zero_tokens(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fresh_row = SimpleNamespace(
        id=uuid.uuid4(),
        category="apparel",
        name="Bharat Tex",
        dates_text="14-17 Feb 2027",
        city="New Delhi",
        organizer="AEPC / Ministry of Textiles",
        summary="Flagship textile & apparel sourcing fair.",
        source_url="https://www.bharat-tex.com",
        is_fallback=False,
        fetched_at=datetime.now(timezone.utc) - timedelta(hours=2),
    )

    def _forbid_search(*_args, **_kwargs):
        raise AssertionError("Search must NOT run when cache is < 24h old")

    monkeypatch.setattr(expos_mod, "search_indian_suppliers_web", _forbid_search)

    db = _FakeDB([fresh_row])
    res = expos_mod.get_trade_expos(db, category="apparel", force_refresh=False)  # type: ignore[arg-type]
    assert res["cached"] is True
    assert res["is_fallback"] is False
    assert len(res["expos"]) == 1
    assert res["expos"][0].name == "Bharat Tex"


def test_expos_stale_cache_refreshes_and_rejects_fabricated_urls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stale_row = SimpleNamespace(
        id=uuid.uuid4(),
        category="packaging",
        name="Old Expo",
        dates_text="2025",
        city="Delhi",
        organizer="Old",
        summary="Old",
        source_url="https://old.example.com",
        is_fallback=False,
        fetched_at=datetime.now(timezone.utc) - timedelta(hours=30),
    )

    monkeypatch.setattr(
        expos_mod,
        "search_indian_suppliers_web",
        lambda query, max_results=5: (
            [
                {
                    "title": "PackPlus India 2027",
                    "url": "https://www.packplus.in",
                    "snippet": "PackPlus India exhibition for packaging & corrugated machinery in New Delhi.",
                }
            ],
            "tavily",
        ),
    )
    monkeypatch.setattr(
        reasoning_mod,
        "_chat_json",
        lambda sys_p, usr_p, max_tokens=1000: {
            "expos": [
                {
                    "name": "PackPlus India",
                    "dates_text": None,
                    "city": "New Delhi",
                    "organizer": "RX India",
                    "summary": "Corrugated & sustainable packaging exhibition.",
                    "source_url": "https://www.packplus.in",
                },
                {
                    "name": "Fake Expo",
                    "dates_text": "10-12 Jan 2027",
                    "city": "Mumbai",
                    "organizer": "Nobody",
                    "summary": "Fabricated URL should be dropped.",
                    "source_url": "https://hallucinated-expo.example.org",
                },
            ]
        },
    )

    db = _FakeDB([stale_row])
    res = expos_mod.get_trade_expos(db, category="packaging", force_refresh=False)  # type: ignore[arg-type]
    assert res["cached"] is False
    assert res["is_fallback"] is False
    assert db.deleted is True
    assert len(res["expos"]) == 1
    assert res["expos"][0].name == "PackPlus India"
    assert res["expos"][0].dates_text == "Check official site"
    assert res["expos"][0].source_url == "https://www.packplus.in"


def test_expos_graceful_fallback_on_search_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _failing_search(*_args, **_kwargs):
        raise RuntimeError("Network timeout")

    monkeypatch.setattr(expos_mod, "search_indian_suppliers_web", _failing_search)

    db = _FakeDB([])
    res = expos_mod.get_trade_expos(db, category="handicrafts", force_refresh=False)  # type: ignore[arg-type]
    assert res["cached"] is False
    assert res["is_fallback"] is True
    names = {e.name for e in res["expos"]}
    assert "IHGF Delhi Fair" in names
    assert all(e.source_url.startswith("https://") for e in res["expos"])
