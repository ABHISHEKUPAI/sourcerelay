"""
Zero-network unit tests for Supplier Credibility & Verification Dossier:
1. Deterministic `CERT_EXPIRED` checks across multiple date formats.
2. Deterministic `CERT_ENTITY_MISMATCH` checks (suffix normalization vs. third-party factory reuse).
3. Integration with `evaluate_supplier_compliance` (quote + cert, cert-only, deduplication).
4. Public Expo & Council lookup (`check_supplier_public_credibility`) caching & anti-hallucination URL guard.
5. Certificate PDF upload ingestion (`artifact_type="certificate"`) updating `credibility_profile`.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace
import uuid

import pytest

from app.sarvam import reasoning as reasoning_mod
from app.sarvam.prism import GuardrailDecision
from app.sarvam.vision_extract import DocumentExtractionResult, DocumentParseResult
from app.schemas.sourcing import MISSING_VALUE, EvidenceReference
from app.services import project_service as proj_mod
from app.services import supplier_discovery as disc_mod
from app.services.compliance import (
    certificate_entity_matches,
    evaluate_certificates,
    evaluate_supplier_compliance,
    is_certificate_expired,
    parse_certificate_expiry_date,
)


APPAREL_SPEC = {
    "product_name": "Customised Oversized Cotton T-Shirt",
    "category": "Apparel",
    "quantity": 1000,
    "destination": "London, United Kingdom",
    "target_unit_price_usd": 4.50,
    "max_lead_time_days": 30,
    "incoterm": "CIF London",
    "technical_specs": [
        {
            "key": "gsm",
            "label": "Fabric Weight",
            "value": 220,
            "unit": "GSM",
            "rule_type": "numeric_tolerance",
            "tolerance": 5.0,
        },
        {
            "key": "cotton_pct",
            "label": "Cotton %",
            "value": 100.0,
            "unit": "%",
            "rule_type": "numeric_min",
        },
        {
            "key": "custom_neck_labels_included",
            "label": "Custom Neck Labels",
            "value": True,
            "rule_type": "boolean",
        },
    ],
}


def test_cert_expired_deterministic_date_parsing() -> None:
    ref = date(2026, 12, 28)

    assert parse_certificate_expiry_date("2024-06-30") == date(2024, 6, 30)
    assert parse_certificate_expiry_date("31/12/2025") == date(2025, 12, 31)
    assert parse_certificate_expiry_date("31st Dec 2025") == date(2025, 12, 31)
    assert parse_certificate_expiry_date("Dec 2024") == date(2024, 12, 31)
    assert parse_certificate_expiry_date(MISSING_VALUE) is None

    # Past dates -> expired
    assert is_certificate_expired("2024-06-30", reference_date=ref) is True
    assert is_certificate_expired("15/01/2026", reference_date=ref) is True
    assert is_certificate_expired("Nov 2026", reference_date=ref) is True

    # Today or future dates -> valid
    assert is_certificate_expired("2026-12-28", reference_date=ref) is False
    assert is_certificate_expired("2027-08-31", reference_date=ref) is False
    assert is_certificate_expired("missing", reference_date=ref) is False


def test_cert_entity_mismatch_catches_third_party_reuse_while_allowing_suffixes() -> None:
    # Benign corporate suffix & casing differences should match
    assert (
        certificate_entity_matches(
            "KAVERI KNITWEAR MILLS PRIVATE LIMITED",
            "Kaveri Knitwear Mills Pvt. Ltd.",
        )
        is True
    )
    assert (
        certificate_entity_matches(
            "M/s Noyyal Cotton Exports",
            "Noyyal Cotton Exports",
        )
        is True
    )
    assert (
        certificate_entity_matches(
            "Kaveri Knitwear",
            "Kaveri Knitwear Mills Pvt. Ltd.",
        )
        is True
    )

    # Different subcontractor mill or unrelated factory -> MUST mismatch
    assert (
        certificate_entity_matches(
            "Sri Murugan Knitting Mills",
            "Deccan Apparel Sourcing Co.",
        )
        is False
    )
    assert (
        certificate_entity_matches(
            "Deccan Dyeing & Finishing Pvt. Ltd.",
            "Deccan Apparel Sourcing Co.",
        )
        is False
    )
    assert certificate_entity_matches(MISSING_VALUE, "Kaveri Knitwear Mills Pvt. Ltd.") is False


def test_evaluate_certificates_flags_cert_expired_and_entity_mismatch() -> None:
    ref = date(2026, 12, 28)
    bad_cert_artifact = {
        "id": "art-cert-1",
        "filename": "oeko_tex_subcontractor.pdf",
        "artifact_type": "certificate",
        "guardrail_status": "safe",
        "created_at": "2026-12-28T10:00:00Z",
        "extracted_fields": {
            "cert_type": "OEKO-TEX Standard 100",
            "cert_number": "OEKO-2022-419",
            "issuer": "Hohenstein",
            "entity_name_on_cert": "Sri Murugan Knitting Mills",
            "expiry_date": "2024-06-30",
        },
        "evidence_refs": {
            "expiry_date": {
                "document_name": "oeko_tex_subcontractor.pdf",
                "page": 1,
                "audio_timestamp": None,
                "bbox": None,
                "raw_snippet": "Valid until: 2024-06-30",
                "confidence": 0.95,
            },
            "entity_name_on_cert": {
                "document_name": "oeko_tex_subcontractor.pdf",
                "page": 1,
                "audio_timestamp": None,
                "bbox": None,
                "raw_snippet": "Licensee: Sri Murugan Knitting Mills",
                "confidence": 0.96,
            },
        },
    }

    devs = evaluate_certificates(
        supplier_name="Deccan Apparel Sourcing Co.",
        cert_artifacts=[bad_cert_artifact],
        reference_date=ref,
    )
    codes = {d.rule_code for d in devs}
    assert codes == {"CERT_EXPIRED", "CERT_ENTITY_MISMATCH"}
    assert all(d.axis == "credibility" for d in devs)
    assert all(d.severity == "warning" for d in devs)


def test_compliance_separates_certificates_from_quotes_and_deduplicates() -> None:
    ref = date(2026, 12, 28)
    compliant_quote = {
        "id": "art-quote-1",
        "filename": "kaveri_quote.pdf",
        "artifact_type": "quotation_pdf",
        "guardrail_status": "safe",
        "created_at": "2026-12-28T09:00:00Z",
        "extracted_fields": {
            "unit_price_usd": 4.35,
            "moq": 1000,
            "lead_time_days": 24,
            "incoterm": "CIF London",
            "payment_terms": "30% advance, 70% BL",
            "exclusions": [],
            "technical_values": {
                "gsm": 220,
                "cotton_pct": 100.0,
                "custom_neck_labels_included": True,
            },
        },
        "evidence_refs": {},
    }
    bad_cert = {
        "id": "art-cert-2",
        "filename": "partner_gots_2023.pdf",
        "artifact_type": "certificate",
        "guardrail_status": "safe",
        "created_at": "2026-12-28T10:00:00Z",
        "extracted_fields": {
            "cert_type": "GOTS",
            "cert_number": "GOTS-991",
            "issuer": "Control Union",
            "entity_name_on_cert": "Tiruppur Partner Dyeing Works",
            "expiry_date": "2025-03-31",
        },
        "evidence_refs": {},
    }
    # Same certificate already mirrored into credibility_profile -> must NOT double-flag
    credibility_profile = {
        "certifications": [
            {
                "cert_type": "GOTS",
                "cert_number": "GOTS-991",
                "issuer": "Control Union",
                "entity_name_on_cert": "Tiruppur Partner Dyeing Works",
                "expiry_date": "2025-03-31",
                "is_expired": True,
                "entity_name_matches_supplier": False,
                "source_artifact_id": "art-cert-2",
            }
        ]
    }

    report = evaluate_supplier_compliance(
        supplier_id="sup-1",
        supplier_name="Kaveri Knitwear Mills Pvt. Ltd.",
        supplier_type="direct_manufacturer",
        spec_version=1,
        spec_data=APPAREL_SPEC,
        artifacts=[compliant_quote, bad_cert],
        credibility_profile=credibility_profile,
        reference_date=ref,
    )

    assert report.contradictions_count == 0
    assert report.technical_status == "compliant"
    assert report.evidence_summary["fields_missing_count"] == 0
    rule_codes = [d.rule_code for d in report.deviations]
    assert rule_codes.count("CERT_EXPIRED") == 1
    assert rule_codes.count("CERT_ENTITY_MISMATCH") == 1

    # Certificate-only supplier (no quote uploaded yet) -> insufficient_data + cert warnings
    cert_only_report = evaluate_supplier_compliance(
        supplier_id="sup-2",
        supplier_name="Deccan Apparel Sourcing Co.",
        supplier_type="trading_company",
        spec_version=1,
        spec_data=APPAREL_SPEC,
        artifacts=[bad_cert],
        reference_date=ref,
    )
    assert cert_only_report.technical_status == "insufficient_data"
    assert {d.rule_code for d in cert_only_report.deviations} == {
        "CERT_EXPIRED",
        "CERT_ENTITY_MISMATCH",
    }


def test_public_credibility_check_caches_and_rejects_hallucinated_urls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    search_calls = 0

    def _fake_search(query: str, max_results: int = 5):
        nonlocal search_calls
        search_calls += 1
        assert "Noyyal Cotton Exports" in query
        assert max_results == 5
        return (
            [
                {
                    "title": "Bharat Tex 2025 Exhibitors - Noyyal Cotton Exports",
                    "url": "https://bharat-tex.com/exhibitors/noyyal-cotton",
                    "snippet": "Noyyal Cotton Exports Tiruppur exhibitor at Bharat Tex 2025; AEPC member; IEC registered; GSTIN 33AAACN7392L1Z4.",
                }
            ],
            "tavily",
        )

    monkeypatch.setattr(disc_mod, "search_indian_suppliers_web", _fake_search)
    monkeypatch.setattr(
        reasoning_mod,
        "_chat_json",
        lambda sys_p, usr_p, max_tokens=1000: {
            "expos_and_councils": [
                {
                    "name": "Bharat Tex",
                    "year_or_status": "Exhibitor 2025",
                    "source_url": "https://bharat-tex.com/exhibitors/noyyal-cotton",
                },
                {
                    "name": "Hallucinated Council",
                    "year_or_status": "Member",
                    "source_url": "https://fabricated-council.example.org",
                },
            ],
            "claimed_certifications": [
                {
                    "cert_type": "GOTS",
                    "issuer": "Control Union",
                    "cert_number": None,
                    "source_url": "https://bharat-tex.com/exhibitors/noyyal-cotton",
                }
            ],
            "iec_status": "registered_public",
            "gstin": "33AAACN7392L1Z4",
        },
    )

    supplier = SimpleNamespace(
        id=uuid.uuid4(),
        project_id=None,
        name="Noyyal Cotton Exports",
        cluster="Tiruppur, Tamil Nadu",
        supplier_type="direct_manufacturer",
        profile_metadata={},
        credibility_profile={},
    )

    class _FakeDB:
        def add(self, _obj):
            pass

        def flush(self):
            pass

    first = disc_mod.check_supplier_public_credibility(
        _FakeDB(), supplier, force_refresh=False  # type: ignore[arg-type]
    )
    assert first["cached"] is False
    assert search_calls == 1
    profile = first["credibility_profile"]
    assert len(profile["expos_and_councils"]) == 1
    assert profile["expos_and_councils"][0]["name"] == "Bharat Tex"
    assert profile["expos_and_councils"][0]["verification_tier"] == "public_source"
    assert profile["legal_identity"]["iec_status"] == "registered_public"
    assert profile["legal_identity"]["gstin"] == "33AAACN7392L1Z4"
    assert profile["legal_identity"]["gstin_valid_checksum"] is True
    assert profile["public_check_cached_at"] is not None

    # Repeat call without force_refresh -> 0 search calls & 0 LLM tokens
    second = disc_mod.check_supplier_public_credibility(
        _FakeDB(), supplier, force_refresh=False  # type: ignore[arg-type]
    )
    assert second["cached"] is True
    assert search_calls == 1


def test_certificate_artifact_ingestion_updates_credibility_profile(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    monkeypatch.setattr(proj_mod, "STORAGE_ROOT", tmp_path)
    monkeypatch.setattr(
        proj_mod,
        "get_active_spec",
        lambda _db, _proj: SimpleNamespace(version=1, spec_data={"technical_specs": []}),
    )
    monkeypatch.setattr(
        proj_mod,
        "parse_document_layout",
        lambda _bytes, filename, language="en-IN": DocumentParseResult(
            job_id="job-1",
            document_name=filename,
            status="completed",
            full_text="OEKO-TEX Standard 100 issued to Partner Mills valid until 2024-05-01",
            pages=[],
        ),
    )
    monkeypatch.setattr(
        proj_mod,
        "inspect_untrusted_text",
        lambda _txt, source_label="": GuardrailDecision(
            is_safe=True,
            prompt_injection_probability=0.01,
            risk_category="safe",
            risk_confidence=0.99,
            intent_category="commercial_document",
            intent_confidence=0.98,
            action="allow",
        ),
    )
    monkeypatch.setattr(
        proj_mod,
        "extract_certificate_from_document",
        lambda _bytes, filename, language="en-IN": DocumentExtractionResult(
            job_id="job-2",
            document_name=filename,
            status="completed",
            extracted_fields={
                "cert_type": "OEKO-TEX Standard 100",
                "cert_number": "OTX-7741",
                "issuer": "Hohenstein",
                "entity_name_on_cert": "Partner Knitting Mills Pvt. Ltd.",
                "expiry_date": "2024-05-01",
            },
            evidence_refs={
                "expiry_date": EvidenceReference(
                    document_name=filename,
                    page=1,
                    raw_snippet="Valid until 2024-05-01",
                    confidence=0.95,
                )
            },
        ),
    )
    monkeypatch.setattr(proj_mod, "index_artifact_chunks", lambda _db, _art, supplier_name="": [])

    added_objs = []

    class _FakeDB:
        def add(self, obj):
            if getattr(obj, "id", None) is None:
                obj.id = uuid.uuid4()
            added_objs.append(obj)

        def flush(self):
            pass

    project = SimpleNamespace(id=uuid.uuid4(), active_spec_version=1)
    supplier = SimpleNamespace(
        id=uuid.uuid4(),
        name="Deccan Apparel Sourcing Co.",
        supplier_type="trading_company",
        profile_metadata={},
        credibility_profile={},
    )

    artifact = proj_mod.ingest_supplier_artifact(
        _FakeDB(),  # type: ignore[arg-type]
        project,  # type: ignore[arg-type]
        supplier=supplier,  # type: ignore[arg-type]
        artifact_type="certificate",
        filename="oeko_cert.pdf",
        file_bytes=b"%PDF-1.4 fake cert",
        mime_type="application/pdf",
    )

    assert artifact.artifact_type == "certificate"
    assert artifact.guardrail_status == "safe"
    certs = supplier.credibility_profile["certifications"]
    assert len(certs) == 1
    cert = certs[0]
    assert cert["cert_type"] == "OEKO-TEX Standard 100"
    assert cert["is_expired"] is True
    assert cert["entity_name_matches_supplier"] is False
    assert cert["source_artifact_id"] == str(artifact.id)
    assert cert["verification_tier"] == "uploaded_artifact"
