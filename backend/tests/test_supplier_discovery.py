"""
Zero-network unit tests for live Indian supplier discovery helpers:
1. Deterministic zero-token query builder (`build_supplier_search_query`)
2. Deterministic regional language mapper (`map_region_to_language`)
3. Deterministic 15-char Indian GSTIN checksum validator (`validate_gstin`)
4. Search fallback, snippet truncation, batch parsing, and caching behavior
"""

from datetime import datetime, timezone
from types import SimpleNamespace
import uuid

import pytest

from app.core.config import Settings
from app.sarvam import reasoning as reasoning_mod
from app.schemas.sourcing import MISSING_VALUE, SupplierRead
from app.services import supplier_discovery as disc_mod
from app.services.supplier_discovery import (
    MAX_SNIPPET_CHARS,
    build_supplier_search_query,
    discover_suppliers_for_project,
    map_region_to_language,
    search_indian_suppliers_web,
    truncate_snippet,
    validate_gstin,
)


def test_query_builder_apparel_packaging_and_cnc() -> None:
    apparel_query = build_supplier_search_query(
        {
            "product_name": "Customised Oversized Cotton T-Shirt",
            "category": "Apparel",
            "technical_specs": [
                {"key": "gsm", "label": "Fabric Weight", "value": 220, "unit": "GSM"},
                {"key": "fabric_finish", "label": "Fabric Finish", "value": "Combed Cotton"},
            ],
        }
    )
    assert "Customised Oversized Cotton T-Shirt" in apparel_query
    assert "Apparel" in apparel_query
    assert "Combed Cotton" in apparel_query
    assert apparel_query.endswith("manufacturer factory exporter India")

    packaging_query = build_supplier_search_query(
        {
            "product_name": "Corrugated Mailer Box",
            "category": "Packaging",
            "technical_specs": [
                {"key": "flute_type", "label": "Flute Grade", "value": "3-ply E-flute"},
                {"key": "ect_strength", "label": "Edge Crush Test", "value": 32},
            ],
        }
    )
    assert packaging_query == (
        "Corrugated Mailer Box Packaging 3-ply E-flute manufacturer factory exporter India"
    )

    cnc_query = build_supplier_search_query(
        {
            "product_name": "Precision Flange",
            "category": "Precision Manufacturing",
            "technical_specs": [
                {"key": "material_grade", "label": "Material Grade", "value": "SS 304"},
            ],
        }
    )
    assert cnc_query == (
        "Precision Flange Precision Manufacturing SS 304 manufacturer factory exporter India"
    )


def test_query_builder_handles_missing_and_redundant_fields() -> None:
    missing_query = build_supplier_search_query(
        {
            "product_name": MISSING_VALUE,
            "category": "General Manufacturing",
            "technical_specs": [
                {"key": "material_grade", "label": "Material", "value": MISSING_VALUE},
            ],
        }
    )
    assert "missing" not in missing_query.lower()
    assert missing_query == "General Manufacturing manufacturer factory exporter India"

    blank_query = build_supplier_search_query({})
    assert blank_query == "contract manufacturing manufacturer factory exporter India"

    deduped_query = build_supplier_search_query(
        {
            "product_name": "Full Grain Leather Belt",
            "category": "Leather",
            "technical_specs": [
                {"key": "leather_type", "label": "Leather", "value": "Full Grain Leather"},
            ],
        }
    )
    assert deduped_query == "Full Grain Leather Belt manufacturer factory exporter India"


@pytest.mark.parametrize(
    ("city", "state", "expected"),
    [
        ("Tiruppur", "Tamil Nadu", "ta-IN"),
        ("Coimbatore", None, "ta-IN"),
        ("Chennai", "TN", "ta-IN"),
        ("Surat", "Gujarat", "gu-IN"),
        ("Ahmedabad", None, "gu-IN"),
        ("Pune", "Maharashtra", "mr-IN"),
        ("Bhiwandi", None, "mr-IN"),
        ("Mumbai", "Maharashtra", "mr-IN"),
        ("Ludhiana", "Punjab", "hi-IN"),
        ("Noida", "UP", "hi-IN"),
        ("Kanpur", "Uttar Pradesh", "hi-IN"),
        ("New Delhi", "Delhi", "hi-IN"),
        ("Jaipur", "Rajasthan", "hi-IN"),
        ("Kochi", "Kerala", "ml-IN"),
        (None, "Kerala", "ml-IN"),
        ("Bengaluru", "Karnataka", "hi-IN"),
        (None, None, "hi-IN"),
    ],
)
def test_regional_language_mapper(
    city: str | None, state: str | None, expected: str
) -> None:
    assert map_region_to_language(city, state) == expected


def test_gstin_validator_valid_and_invalid_cases() -> None:
    # Real valid GSTINs (Maharashtra & Gujarat)
    res_mh = validate_gstin("27aapfu0939f1zv")
    assert res_mh.valid is True
    assert res_mh.gstin == "27AAPFU0939F1ZV"
    assert res_mh.state_code == "27"
    assert res_mh.state_name == "Maharashtra"
    assert res_mh.error is None

    res_gj = validate_gstin("24AAACC1206D1ZM")
    assert res_gj.valid is True
    assert res_gj.state_code == "24"
    assert res_gj.state_name == "Gujarat"

    # Bad checksum
    bad_check = validate_gstin("27AAPFU0939F1Z0")
    assert bad_check.valid is False
    assert "checksum" in (bad_check.error or "").lower()

    # Bad length
    bad_len = validate_gstin("27AAPFU0939F1Z")
    assert bad_len.valid is False
    assert "15 characters" in (bad_len.error or "")

    # Invalid state code
    bad_state = validate_gstin("00AAPFU0939F1ZV")
    assert bad_state.valid is False
    assert "state code" in (bad_state.error or "").lower()

    # Invalid structure (14th char not Z)
    bad_struct = validate_gstin("27AAPFU0939F1AV")
    assert bad_struct.valid is False
    assert "format" in (bad_struct.error or "").lower()

    # Empty
    assert validate_gstin("   ").valid is False


def test_search_uses_tavily_or_ddgs_fallback_and_truncates_snippets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    long_text = "A" * 400
    assert len(truncate_snippet(long_text)) == MAX_SNIPPET_CHARS

    # 1. When TAVILY_API_KEY is unset -> uses ddgs fallback
    monkeypatch.setattr(
        disc_mod,
        "get_settings",
        lambda: Settings(SARVAM_API_KEY="", TAVILY_API_KEY="", _env_file=None),
    )
    monkeypatch.setattr(
        disc_mod,
        "_search_ddgs",
        lambda q, max_results: [
            {
                "title": "Deccan Boxworks",
                "url": "https://deccanboxworks.in",
                "snippet": truncate_snippet(long_text),
            }
        ],
    )
    results, provider = search_indian_suppliers_web("corrugated box India")
    assert provider == "ddgs"
    assert len(results) == 1
    assert len(results[0]["snippet"]) <= MAX_SNIPPET_CHARS

    # 2. When TAVILY_API_KEY is set -> uses Tavily
    monkeypatch.setattr(
        disc_mod,
        "get_settings",
        lambda: Settings(SARVAM_API_KEY="", TAVILY_API_KEY="tvly-test-key", _env_file=None),
    )
    monkeypatch.setattr(
        disc_mod,
        "_search_tavily",
        lambda q, key, max_results: [
            {
                "title": "Pune Corrugators",
                "url": "https://indiamart.com/pune-corrugators",
                "snippet": "Corrugated mailer boxes in Pune, Maharashtra.",
            }
        ],
    )
    results_tv, provider_tv = search_indian_suppliers_web("corrugated box India")
    assert provider_tv == "tavily"
    assert results_tv[0]["url"] == "https://indiamart.com/pune-corrugators"


def test_single_batch_extraction_rejects_fabricated_urls_and_never_guesses_moq(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        reasoning_mod,
        "_chat_json",
        lambda sys_p, usr_p, max_tokens=1200: {
            "candidates": [
                {
                    "name": "Sahyadri Corrugated Packs",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "supplier_type": "Direct Manufacturer",
                    "claimed_capabilities": "3-ply E-flute custom printed mailer boxes",
                    "source_url": "https://indiamart.com/sahyadri-packs",
                    "source_domain": "indiamart.com",
                    "estimated_moq": None,
                },
                {
                    "name": "Fabricated Factory",
                    "city": "Surat",
                    "state": "Gujarat",
                    "supplier_type": "Exporter",
                    "claimed_capabilities": "Should be dropped because URL is not in search results",
                    "source_url": "https://fake-hallucinated-site.example.com",
                    "source_domain": "fake-hallucinated-site.example.com",
                    "estimated_moq": 500,
                },
            ]
        },
    )

    extracted = reasoning_mod.extract_supplier_candidates_batch(
        [
            {
                "title": "Sahyadri Corrugated Packs - Pune",
                "url": "https://indiamart.com/sahyadri-packs",
                "snippet": "Manufacturer of 3-ply E-flute mailer boxes in Pune.",
            }
        ],
        product_name="Corrugated Mailer Box",
        category="Packaging",
    )
    assert len(extracted) == 1
    assert extracted[0].name == "Sahyadri Corrugated Packs"
    assert extracted[0].estimated_moq is None
    assert extracted[0].supplier_type == "Direct Manufacturer"
    assert extracted[0].source_domain == "indiamart.com"


def test_discover_suppliers_uses_postgres_cache_unless_force_refresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cached_supplier = SimpleNamespace(
        id=uuid.uuid4(),
        name="Cached Pune Boxes",
        profile_metadata={
            "source_type": "live_web_discovery",
            "search_provider": "ddgs",
            "search_query": "Corrugated Mailer Box Packaging manufacturer factory exporter India",
        },
    )

    class _FakeScalars:
        def all(self):
            return [cached_supplier]

    class _FakeDB:
        def scalars(self, _stmt):
            return _FakeScalars()

    monkeypatch.setattr(
        disc_mod,
        "get_active_spec",
        lambda _db, _proj: SimpleNamespace(
            spec_data={"product_name": "Corrugated Mailer Box", "category": "Packaging"}
        ),
    )

    def _forbid_search(*_args, **_kwargs):
        raise AssertionError("Search must NOT run when cached live suppliers exist and force_refresh=False")

    monkeypatch.setattr(disc_mod, "search_indian_suppliers_web", _forbid_search)

    res = discover_suppliers_for_project(
        _FakeDB(),  # type: ignore[arg-type]
        SimpleNamespace(id=uuid.uuid4(), title="Boxes"),  # type: ignore[arg-type]
        force_refresh=False,
    )
    assert res["cached"] is True
    assert res["discovered_count"] == 1
    assert res["suppliers"] == [cached_supplier]


def test_supplier_read_serializes_live_discovery_with_null_moq_and_honest_badges() -> None:
    now = datetime.now(timezone.utc)
    sup_orm = SimpleNamespace(
        id=uuid.uuid4(),
        project_id=uuid.uuid4(),
        slug="sahyadri-packs-abc123",
        name="Sahyadri Corrugated Packs",
        cluster="Pune, Maharashtra",
        supplier_type="Direct Manufacturer",
        languages=["mr-IN", "hi-IN", "en-IN"],
        specialties=["3-ply E-flute custom printed mailer boxes"],
        stated_moq=None,
        demo_disclaimer="Live web discovery result from indiamart.com — public listing found; GST and factory audit remain unverified.",
        verification_badges=[
            {
                "label": "Public Listing Found",
                "status": "public_listing",
                "is_demo_data": False,
                "note": "Discovered via live web search (indiamart.com).",
            },
            {
                "label": "GST Unverified",
                "status": "unverified",
                "is_demo_data": False,
                "note": "GSTIN not yet verified against government records.",
            },
            {
                "label": "Factory Audit Pending",
                "status": "pending",
                "is_demo_data": False,
                "note": "Physical factory audit has not been conducted.",
            },
        ],
        profile_metadata={
            "is_demo_data": False,
            "source_type": "live_web_discovery",
            "discovered_at": now.isoformat(),
            "source_url": "https://indiamart.com/sahyadri-packs",
            "source_domain": "indiamart.com",
            "preferred_language": "mr-IN",
            "claimed_capabilities": "3-ply E-flute custom printed mailer boxes",
        },
        created_at=now,
    )

    read = SupplierRead.model_validate(sup_orm)
    assert read.stated_moq is None
    assert read.source_type == "live_web_discovery"
    assert read.source_url == "https://indiamart.com/sahyadri-packs"
    assert read.source_domain == "indiamart.com"
    assert read.preferred_language == "mr-IN"
    assert read.discovered_at == now.isoformat()
    assert [b.label for b in read.verification_badges] == [
        "Public Listing Found",
        "GST Unverified",
        "Factory Audit Pending",
    ]
    assert all(b.is_demo_data is False for b in read.verification_badges)

