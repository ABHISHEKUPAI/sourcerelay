"""
Zero-network unit tests for the Pre-Draft PO Safety Gate and `DRAFT — FOR REVIEW`
Purchase Order PDF generator (`app/services/po_draft.py`).
"""

import io

from pypdf import PdfReader

from app.schemas.sourcing import MISSING_VALUE
from app.services.compliance import ComplianceDeviation, SupplierComplianceReport
from app.services.po_draft import (
    PENDING_PLACEHOLDER,
    evaluate_po_safety_gate,
    render_po_draft_pdf,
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
        {"key": "gsm", "label": "Fabric Weight", "value": 220, "unit": "GSM"},
    ],
}


def test_po_safety_gate_flags_missing_quote_and_open_deviations() -> None:
    no_quote = evaluate_po_safety_gate(
        report=None,
        supplier_id="sup-1",
        supplier_name="Test Supplier",
        spec_version=2,
    )
    assert no_quote.has_caveats is True
    assert no_quote.critical_count == 1
    assert no_quote.caveats[0].rule_code == "NO_SUPPLIER_QUOTE"

    risky_report = SupplierComplianceReport(
        supplier_id="sup-deccan",
        supplier_name="Deccan Apparel Sourcing Co.",
        supplier_type="trading_company",
        spec_version=2,
        technical_status="non_compliant",
        commercial_summary={
            "unit_price_usd": 3.50,
            "moq": 500,
            "lead_time_days": 28,
            "incoterm": "FOB Chennai",
            "payment_terms": MISSING_VALUE,
            "exclusions": [],
        },
        technical_values={"gsm": 200},
        evidence_summary={"fields_missing_count": 1},
        contradictions_count=1,
        guardrail_flags_count=0,
        quoted_spec_versions=[1],
        is_stale_spec=True,
        critical_count=2,
        deviations=[
            ComplianceDeviation(
                axis="technical",
                field_name="gsm",
                severity="critical",
                expected_value="220 GSM",
                observed_value="200 GSM",
                rule_code="SPEC_BELOW_TOLERANCE",
                explanation="Quoted 200 GSM is below buyer target 220 GSM.",
            ),
            ComplianceDeviation(
                axis="evidence_missing",
                field_name="payment_terms",
                severity="info",
                expected_value="specified_by_supplier",
                observed_value=MISSING_VALUE,
                rule_code="MISSING_EVIDENCE",
                explanation="Payment terms missing.",
            ),
        ],
    )

    gate = evaluate_po_safety_gate(
        report=risky_report,
        supplier_id="sup-deccan",
        supplier_name="Deccan Apparel Sourcing Co.",
        spec_version=2,
    )
    assert gate.has_caveats is True
    assert gate.critical_count == 1
    assert gate.warning_count == 2
    codes = {c.rule_code for c in gate.caveats}
    assert codes == {
        "STALE_AGAINST_CURRENT_SPEC",
        "SPEC_BELOW_TOLERANCE",
        "MISSING_EVIDENCE",
    }


def test_po_safety_gate_passes_clean_compliant_supplier() -> None:
    clean_report = SupplierComplianceReport(
        supplier_id="sup-kaveri",
        supplier_name="Kaveri Knitwear Mills Pvt. Ltd.",
        supplier_type="direct_manufacturer",
        spec_version=1,
        technical_status="compliant",
        commercial_summary={
            "unit_price_usd": 4.35,
            "moq": 1000,
            "lead_time_days": 24,
            "incoterm": "CIF London",
            "payment_terms": "30% advance, 70% BL",
            "exclusions": [],
        },
        technical_values={"gsm": 220},
        evidence_summary={"fields_missing_count": 0},
        contradictions_count=0,
        guardrail_flags_count=0,
        quoted_spec_versions=[1],
        is_stale_spec=False,
        critical_count=0,
        deviations=[],
    )

    gate = evaluate_po_safety_gate(
        report=clean_report,
        supplier_id="sup-kaveri",
        supplier_name="Kaveri Knitwear Mills Pvt. Ltd.",
        spec_version=1,
    )
    assert gate.has_caveats is False
    assert gate.caveats == []


def test_render_po_draft_pdf_stamps_draft_and_pending_confirmation() -> None:
    report = SupplierComplianceReport(
        supplier_id="sup-noyyal",
        supplier_name="Noyyal Cotton Exports",
        supplier_type="direct_manufacturer",
        spec_version=2,
        technical_status="insufficient_data",
        commercial_summary={
            "unit_price_usd": 4.20,
            "moq": 1500,
            "lead_time_days": 25,
            "incoterm": MISSING_VALUE,
            "payment_terms": MISSING_VALUE,
            "exclusions": [],
        },
        technical_values={"gsm": 220},
        evidence_summary={"fields_missing_count": 2},
        contradictions_count=0,
        guardrail_flags_count=0,
        quoted_spec_versions=[2],
        is_stale_spec=False,
        critical_count=0,
        deviations=[
            ComplianceDeviation(
                axis="evidence_missing",
                field_name="incoterm",
                severity="warning",
                expected_value="CIF London",
                observed_value=MISSING_VALUE,
                rule_code="MISSING_EVIDENCE",
                explanation="Incoterm missing from voice note.",
            )
        ],
    )
    gate = evaluate_po_safety_gate(
        report=report,
        supplier_id="sup-noyyal",
        supplier_name="Noyyal Cotton Exports",
        spec_version=2,
    )

    pdf_bytes = render_po_draft_pdf(
        project_title="1,000 Oversized Combed Cotton T-Shirts (220 GSM) — London",
        buyer_company="Thames Streetwear Ltd.",
        destination="London, United Kingdom",
        spec_version=2,
        spec_data=APPAREL_SPEC,
        supplier_name="Noyyal Cotton Exports",
        supplier_cluster="Tiruppur, Tamil Nadu",
        supplier_type="direct_manufacturer",
        supplier_gstin=None,
        report=report,
        quote_artifacts=[{"filename": "noyyal_voice.wav", "spec_version": 2}],
        safety_check=gate,
    )

    assert pdf_bytes.startswith(b"%PDF")
    reader = PdfReader(io.BytesIO(pdf_bytes))
    extracted = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "DRAFT" in extracted
    assert "FOR REVIEW" in extracted
    assert PENDING_PLACEHOLDER in extracted
    assert "Open Caveats" in extracted
    assert "Spec v2" in extracted
    assert "noyyal_voice.wav" in extracted
