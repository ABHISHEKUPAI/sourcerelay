"""
Zero-network unit tests for deterministic Landed-Cost Estimator (`app/services/landed_cost.py`).
"""

from app.schemas.sourcing import MISSING_VALUE
from app.services.landed_cost import (
    CANNOT_CALCULATE_MSG,
    LandedCostInputs,
    estimate_supplier_landed_cost,
)

APPAREL_SPEC = {
    "product_name": "Customised Oversized Cotton T-Shirt",
    "quantity": 1000,
    "destination": "London, United Kingdom",
}


def test_cif_quote_never_double_counts_freight_or_insurance_and_keeps_duty_missing() -> None:
    kaveri_comm = {
        "unit_price_usd": 4.35,
        "moq": 1000,
        "incoterm": "CIF London",
        "exclusions": [],
    }
    # Even if buyer supplies illustrative FOB/EXW logistics numbers, CIF must NOT double-count them
    inputs = LandedCostInputs(
        illustrative_inland_usd=90.0,
        illustrative_export_handling_usd=60.0,
        illustrative_freight_usd=650.0,
        illustrative_insurance_usd=45.0,
    )

    est = estimate_supplier_landed_cost(
        supplier_id="sup-kaveri",
        supplier_name="Kaveri Knitwear Mills Pvt. Ltd.",
        spec_data=APPAREL_SPEC,
        commercial_summary=kaveri_comm,
        inputs=inputs,
    )

    assert est.can_calculate_reliably is True
    assert est.incoterm_code == "CIF"
    assert est.estimated_landed_total_usd == 4350.00
    assert est.effective_landed_unit_usd == 4.35
    assert est.has_illustrative_assumptions is False

    by_key = {line.key: line for line in est.lines}
    assert by_key["international_freight"].amount_usd == 0.0
    assert by_key["international_freight"].tag == "Supplier-Quoted"
    assert by_key["insurance"].amount_usd == 0.0
    assert by_key["insurance"].tag == "Supplier-Quoted"
    assert by_key["inland_transport"].amount_usd == 0.0
    assert by_key["export_handling"].amount_usd == 0.0
    assert by_key["import_duty_taxes"].amount_usd is None
    assert by_key["import_duty_taxes"].tag == "Missing"


def test_fob_trap_requires_freight_and_never_double_counts_inland_or_export() -> None:
    deccan_comm = {
        "unit_price_usd": 3.50,
        "moq": 500,
        "incoterm": "FOB Chennai",
        "exclusions": [
            "Custom woven neck labels billed extra at $0.25/piece; UK freight excluded."
        ],
    }

    # 1. Without freight input -> cannot calculate reliably
    no_freight = estimate_supplier_landed_cost(
        supplier_id="sup-deccan",
        supplier_name="Deccan Apparel Sourcing Co.",
        spec_data=APPAREL_SPEC,
        commercial_summary=deccan_comm,
        inputs=LandedCostInputs(),
    )
    assert no_freight.can_calculate_reliably is False
    assert no_freight.estimated_landed_total_usd is None
    assert no_freight.status_message == CANNOT_CALCULATE_MSG

    # 2. With buyer illustrative freight & insurance (plus EXW inland/export inputs that FOB must ignore)
    with_freight = estimate_supplier_landed_cost(
        supplier_id="sup-deccan",
        supplier_name="Deccan Apparel Sourcing Co.",
        spec_data=APPAREL_SPEC,
        commercial_summary=deccan_comm,
        inputs=LandedCostInputs(
            illustrative_inland_usd=90.0,
            illustrative_export_handling_usd=60.0,
            illustrative_freight_usd=650.0,
            illustrative_insurance_usd=45.0,
        ),
    )
    assert with_freight.can_calculate_reliably is True
    assert with_freight.has_illustrative_assumptions is True
    # $3,500 product + $250 labels + $650 freight + $45 insurance = $4,445.00 ($4.45/unit > Kaveri $4.35!)
    assert with_freight.estimated_landed_total_usd == 4445.00
    assert with_freight.effective_landed_unit_usd == 4.45

    by_key = {line.key: line for line in with_freight.lines}
    assert by_key["declared_extra_fees"].amount_usd == 250.0
    assert by_key["declared_extra_fees"].tag == "Supplier-Quoted"
    assert by_key["inland_transport"].amount_usd == 0.0
    assert by_key["inland_transport"].tag == "Supplier-Quoted"
    assert by_key["export_handling"].amount_usd == 0.0
    assert by_key["export_handling"].tag == "Supplier-Quoted"
    assert by_key["international_freight"].amount_usd == 650.0
    assert by_key["international_freight"].tag == "DEMO / ILLUSTRATIVE"
    assert by_key["insurance"].amount_usd == 45.0
    assert by_key["insurance"].tag == "DEMO / ILLUSTRATIVE"


def test_missing_incoterm_refuses_to_fabricate_landed_total() -> None:
    noyyal_comm = {
        "unit_price_usd": 4.20,
        "moq": 1500,
        "incoterm": MISSING_VALUE,
        "exclusions": [],
    }
    est = estimate_supplier_landed_cost(
        supplier_id="sup-noyyal",
        supplier_name="Noyyal Cotton Exports",
        spec_data=APPAREL_SPEC,
        commercial_summary=noyyal_comm,
        inputs=LandedCostInputs(illustrative_freight_usd=650.0),
    )
    assert est.can_calculate_reliably is False
    assert est.estimated_landed_total_usd is None
    assert est.status_message == CANNOT_CALCULATE_MSG


def test_exw_and_ddp_and_buyer_duty_and_fx_rate() -> None:
    exw_comm = {
        "unit_price_usd": 4.00,
        "original_price": 336.0,
        "original_currency": "INR",
        "incoterm": "EXW Tiruppur",
        "exclusions": [],
    }
    # Buyer supplies 80 INR/USD -> 336 / 80 = $4.20/unit -> $4,200 subtotal
    est_exw = estimate_supplier_landed_cost(
        supplier_id="sup-exw",
        supplier_name="EXW Mill",
        spec_data=APPAREL_SPEC,
        commercial_summary=exw_comm,
        inputs=LandedCostInputs(
            illustrative_packaging_usd=50.0,
            illustrative_inland_usd=100.0,
            illustrative_export_handling_usd=50.0,
            illustrative_freight_usd=600.0,
            illustrative_insurance_usd=50.0,
            import_duty_pct=10.0,
            inr_per_usd=80.0,
        ),
    )
    assert est_exw.can_calculate_reliably is True
    # Base for duty = 4200 + 600 = 4800 -> 10% = $480
    # Total = 4200 + 50 + 100 + 50 + 600 + 50 + 480 = $5,530.00
    assert est_exw.estimated_landed_total_usd == 5530.00

    # DDP never double-counts duty or freight even if buyer passes illustrative inputs
    ddp_comm = {
        "unit_price_usd": 5.10,
        "incoterm": "DDP London",
        "exclusions": [],
    }
    est_ddp = estimate_supplier_landed_cost(
        supplier_id="sup-ddp",
        supplier_name="DDP Supplier",
        spec_data=APPAREL_SPEC,
        commercial_summary=ddp_comm,
        inputs=LandedCostInputs(
            illustrative_freight_usd=600.0,
            import_duty_pct=12.0,
        ),
    )
    assert est_ddp.can_calculate_reliably is True
    assert est_ddp.estimated_landed_total_usd == 5100.00
    assert est_ddp.has_illustrative_assumptions is False
