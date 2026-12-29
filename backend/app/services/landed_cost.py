"""
100% pure deterministic Python Landed-Cost Estimator (`backend/app/services/landed_cost.py`).

Architectural boundary:
- ZERO LLM arithmetic. All subtotals, exclusion fees, FX conversions, and
  Incoterm-aware totals run deterministically in Python.
- Strict Incoterm & Honesty Rules:
  1. Never double-count costs already included in the quoted Incoterm (EXW, FOB, CIF, DDP, etc.).
  2. Tag every line item strictly as `Supplier-Quoted`, `DEMO / ILLUSTRATIVE`, or `Missing`.
  3. Never invent import duties/taxes — include `Import Duty/Taxes` ONLY when the buyer
     explicitly provides an input (`import_duty_pct` or `import_duty_usd`).
  4. If freight or Incoterm is missing/unconfirmed, return `can_calculate_reliably = False`
     and `status_message = "Cannot calculate reliably yet — confirm freight & Incoterm"`
     instead of fabricating a fake total.
"""

from dataclasses import dataclass, field
import re
from typing import Any, Literal

from app.schemas.sourcing import MISSING_VALUE
from app.services.compliance import (
    DEFAULT_FX_TO_USD,
    _is_missing,
    _normalize_currency,
    _normalize_incoterm_code,
    _to_float,
    _to_int,
)

LineSourceTag = Literal["Supplier-Quoted", "DEMO / ILLUSTRATIVE", "Missing"]

CANNOT_CALCULATE_MSG = (
    "Cannot calculate reliably yet — confirm freight & Incoterm"
)

# Incoterm scope matrix: which cost components are ALREADY included in the supplier's unit price.
INCOTERM_INCLUDED_COMPONENTS: dict[str, set[str]] = {
    "EXW": set(),
    "FCA": {"packaging", "inland_transport", "export_handling"},
    "FAS": {"packaging", "inland_transport", "export_handling"},
    "FOB": {"packaging", "inland_transport", "export_handling"},
    "CFR": {"packaging", "inland_transport", "export_handling", "international_freight"},
    "CPT": {"packaging", "inland_transport", "export_handling", "international_freight"},
    "CIF": {
        "packaging",
        "inland_transport",
        "export_handling",
        "international_freight",
        "insurance",
    },
    "CIP": {
        "packaging",
        "inland_transport",
        "export_handling",
        "international_freight",
        "insurance",
    },
    "DAP": {
        "packaging",
        "inland_transport",
        "export_handling",
        "international_freight",
        "insurance",
    },
    "DPU": {
        "packaging",
        "inland_transport",
        "export_handling",
        "international_freight",
        "insurance",
    },
    "DDP": {
        "packaging",
        "inland_transport",
        "export_handling",
        "international_freight",
        "insurance",
        "import_duty_taxes",
    },
}

# Keywords indicating an exclusion note refers to freight/customs rather than a separate product surcharge
_LOGISTICS_EXCLUSION_KEYWORDS: tuple[str, ...] = (
    "freight",
    "shipping",
    "ocean",
    "air",
    "customs",
    "duty",
    "duties",
    "import tax",
    "clearance",
)


@dataclass
class LandedCostLineItem:
    key: str
    label: str
    amount_usd: float | None
    tag: LineSourceTag
    note: str


@dataclass
class LandedCostInputs:
    illustrative_packaging_usd: float | None = None
    illustrative_inland_usd: float | None = None
    illustrative_export_handling_usd: float | None = None
    illustrative_freight_usd: float | None = None
    illustrative_insurance_usd: float | None = None
    import_duty_pct: float | None = None
    import_duty_usd: float | None = None
    inr_per_usd: float | None = None


@dataclass
class LandedCostEstimate:
    supplier_id: str
    supplier_name: str
    order_quantity: int | None
    incoterm_code: str | None
    incoterm_raw: str | None
    can_calculate_reliably: bool
    status_message: str | None
    has_illustrative_assumptions: bool
    estimated_landed_total_usd: float | None
    effective_landed_unit_usd: float | None
    supplier_quoted_subtotal_usd: float | None
    lines: list[LandedCostLineItem] = field(default_factory=list)


def parse_declared_extra_fees(
    exclusions: list[str] | None,
    quantity: int,
) -> tuple[float, list[str], bool]:
    """
    Deterministically parse explicit monetary surcharges from supplier `exclusions`
    (e.g., 'Custom woven neck labels billed extra at $0.25/piece' -> $0.25 * qty).

    Returns `(total_extra_usd, itemized_notes, has_unpriced_nonlogistics_exclusion)`.
    Logistics-only notes ('freight excluded', 'UK customs excluded') are skipped here
    so they are never double-counted with International Freight / Import Duty lines.
    """
    if not exclusions:
        return 0.0, [], False

    total_extra = 0.0
    notes: list[str] = []
    has_unpriced = False

    for raw in exclusions:
        text = str(raw or "").strip()
        if not text:
            continue
        lower = text.lower()
        if lower in {"none", "nil", "n/a", "no exclusions"} or lower.startswith("none "):
            continue

        # Split composite clauses joined by ";"
        clauses = [c.strip() for c in re.split(r"[;]", text) if c.strip()]
        for clause in clauses:
            c_lower = clause.lower()
            if any(kw in c_lower for kw in _LOGISTICS_EXCLUSION_KEYWORDS) and "$" not in clause and "usd" not in c_lower:
                continue

            # Look for explicit dollar amount like "$0.25/piece", "$0.25 per pc", or flat "$150"
            money_match = re.search(
                r"(?:\$|usd\s*)(\d+(?:\.\d+)?)\s*(?:/\s*(?:pc|pcs|piece|pieces|unit|units)|per\s+(?:pc|piece|unit))?",
                clause,
                flags=re.IGNORECASE,
            )
            if money_match:
                amount = float(money_match.group(1))
                is_per_unit = bool(
                    re.search(
                        r"(?:/\s*(?:pc|pcs|piece|pieces|unit|units)|per\s+(?:pc|piece|unit))",
                        clause,
                        flags=re.IGNORECASE,
                    )
                )
                if is_per_unit:
                    line_cost = round(amount * quantity, 2)
                    notes.append(f"{clause} (${amount:.2f}/unit × {quantity:,} = ${line_cost:,.2f})")
                else:
                    line_cost = round(amount, 2)
                    notes.append(f"{clause} (${line_cost:,.2f} flat)")
                total_extra = round(total_extra + line_cost, 2)
            elif not any(kw in c_lower for kw in _LOGISTICS_EXCLUSION_KEYWORDS):
                has_unpriced = True
                notes.append(f"{clause} (price unconfirmed)")

    return total_extra, notes, has_unpriced


def _resolve_quoted_unit_usd(
    commercial_summary: dict[str, Any],
    inr_per_usd: float | None = None,
) -> tuple[float | None, str]:
    """
    Resolve unit price in USD deterministically, honoring buyer-provided INR/USD FX
    rate if the supplier originally quoted in INR.
    """
    orig_price = commercial_summary.get("original_price")
    orig_curr = _normalize_currency(commercial_summary.get("original_currency"))
    if orig_curr == "INR" and orig_price is not None and inr_per_usd and inr_per_usd > 0:
        num = _to_float(orig_price)
        if num is not None:
            usd_val = round(num / inr_per_usd, 4)
            return usd_val, f"{num:g} INR @ {inr_per_usd:g} INR/USD = ${usd_val:.2f}/unit"

    raw_unit = commercial_summary.get("unit_price_usd")
    if _is_missing(raw_unit):
        return None, "Unit price missing from supplier quotation."
    unit_val = _to_float(raw_unit)
    if unit_val is None:
        return None, "Unit price could not be parsed."
    fx_note = commercial_summary.get("fx_note")
    if fx_note:
        return unit_val, str(fx_note)
    return unit_val, f"${unit_val:.2f}/unit × order quantity"


def estimate_supplier_landed_cost(
    *,
    supplier_id: str,
    supplier_name: str,
    spec_data: dict[str, Any],
    commercial_summary: dict[str, Any],
    inputs: LandedCostInputs | None = None,
) -> LandedCostEstimate:
    """
    Compute transparent, Incoterm-honest landed-cost breakdown for one supplier.
    """
    cfg = inputs or LandedCostInputs()
    qty = _to_int(spec_data.get("quantity")) or _to_int(commercial_summary.get("moq"))
    incoterm_raw = commercial_summary.get("incoterm")
    incoterm_code = _normalize_incoterm_code(incoterm_raw)
    if incoterm_code not in INCOTERM_INCLUDED_COMPONENTS:
        incoterm_code = None

    unit_usd, unit_note = _resolve_quoted_unit_usd(
        commercial_summary, inr_per_usd=cfg.inr_per_usd
    )

    lines: list[LandedCostLineItem] = []

    # 1. Product Subtotal
    if unit_usd is not None and qty is not None and qty > 0:
        product_subtotal = round(unit_usd * qty, 2)
        lines.append(
            LandedCostLineItem(
                key="product_subtotal",
                label="Product Subtotal",
                amount_usd=product_subtotal,
                tag="Supplier-Quoted",
                note=f"{unit_note} ({qty:,} pcs)",
            )
        )
    else:
        product_subtotal = None
        lines.append(
            LandedCostLineItem(
                key="product_subtotal",
                label="Product Subtotal",
                amount_usd=None,
                tag="Missing",
                note="Unit price or order quantity missing.",
            )
        )

    # 2. Declared Extra Fees / Exclusions
    exclusions = list(commercial_summary.get("exclusions") or [])
    extra_usd, extra_notes, has_unpriced_extra = parse_declared_extra_fees(
        exclusions, qty or 1
    )
    if extra_usd > 0:
        lines.append(
            LandedCostLineItem(
                key="declared_extra_fees",
                label="Declared Extra Fees / Exclusions",
                amount_usd=extra_usd,
                tag="Supplier-Quoted",
                note="; ".join(extra_notes),
            )
        )
    elif has_unpriced_extra:
        lines.append(
            LandedCostLineItem(
                key="declared_extra_fees",
                label="Declared Extra Fees / Exclusions",
                amount_usd=None,
                tag="Missing",
                note="; ".join(extra_notes),
            )
        )
    else:
        lines.append(
            LandedCostLineItem(
                key="declared_extra_fees",
                label="Declared Extra Fees / Exclusions",
                amount_usd=0.0,
                tag="Supplier-Quoted",
                note="No extra product surcharges declared.",
            )
        )

    included_set = (
        INCOTERM_INCLUDED_COMPONENTS.get(incoterm_code, set())
        if incoterm_code
        else set()
    )

    def _build_logistics_line(
        key: str,
        label: str,
        illustrative_val: float | None,
        exw_only: bool = False,
    ) -> LandedCostLineItem:
        if incoterm_code and key in included_set:
            return LandedCostLineItem(
                key=key,
                label=label,
                amount_usd=0.0,
                tag="Supplier-Quoted",
                note=f"Included in {incoterm_code} — not double-counted.",
            )
        if incoterm_code is None:
            return LandedCostLineItem(
                key=key,
                label=label,
                amount_usd=None,
                tag="Missing",
                note="Incoterm missing/unconfirmed.",
            )
        if illustrative_val is not None and illustrative_val >= 0:
            return LandedCostLineItem(
                key=key,
                label=label,
                amount_usd=round(float(illustrative_val), 2),
                tag="DEMO / ILLUSTRATIVE",
                note="Buyer-entered illustrative estimate.",
            )
        if exw_only and incoterm_code != "EXW":
            return LandedCostLineItem(
                key=key,
                label=label,
                amount_usd=0.0,
                tag="Supplier-Quoted",
                note=f"Included in {incoterm_code}.",
            )
        return LandedCostLineItem(
            key=key,
            label=label,
            amount_usd=None,
            tag="Missing",
            note=f"Not included in {incoterm_code}; awaiting quote or buyer estimate.",
        )

    # 3-7. Logistics & Export Scope Lines (strictly Incoterm-aware)
    lines.append(
        _build_logistics_line(
            "packaging", "Packaging", cfg.illustrative_packaging_usd, exw_only=True
        )
    )
    lines.append(
        _build_logistics_line(
            "inland_transport", "Inland Transport", cfg.illustrative_inland_usd
        )
    )
    lines.append(
        _build_logistics_line(
            "export_handling",
            "Export Handling",
            cfg.illustrative_export_handling_usd,
        )
    )
    freight_line = _build_logistics_line(
        "international_freight",
        "International Freight",
        cfg.illustrative_freight_usd,
    )
    lines.append(freight_line)
    lines.append(
        _build_logistics_line(
            "insurance", "Insurance", cfg.illustrative_insurance_usd
        )
    )

    # 8. Import Duty / Taxes (ONLY if buyer explicitly provides an input, or DDP)
    if incoterm_code and "import_duty_taxes" in included_set:
        lines.append(
            LandedCostLineItem(
                key="import_duty_taxes",
                label="Import Duty / Taxes",
                amount_usd=0.0,
                tag="Supplier-Quoted",
                note=f"Included in {incoterm_code} — not double-counted.",
            )
        )
    elif cfg.import_duty_usd is not None and cfg.import_duty_usd >= 0:
        lines.append(
            LandedCostLineItem(
                key="import_duty_taxes",
                label="Import Duty / Taxes",
                amount_usd=round(float(cfg.import_duty_usd), 2),
                tag="DEMO / ILLUSTRATIVE",
                note="Buyer-entered fixed duty/tax input.",
            )
        )
    elif cfg.import_duty_pct is not None and cfg.import_duty_pct >= 0 and product_subtotal is not None:
        freight_for_cif_base = freight_line.amount_usd or 0.0
        duty_base = product_subtotal + extra_usd + freight_for_cif_base
        duty_amt = round(duty_base * (float(cfg.import_duty_pct) / 100.0), 2)
        lines.append(
            LandedCostLineItem(
                key="import_duty_taxes",
                label="Import Duty / Taxes",
                amount_usd=duty_amt,
                tag="DEMO / ILLUSTRATIVE",
                note=f"{cfg.import_duty_pct:g}% buyer duty input on CIF/goods base.",
            )
        )
    else:
        lines.append(
            LandedCostLineItem(
                key="import_duty_taxes",
                label="Import Duty / Taxes",
                amount_usd=None,
                tag="Missing",
                note="Not calculated — enter buyer Import Duty % if known (never invented).",
            )
        )

    # Determine reliability strictly per Incoterm & Freight Honesty Rules
    freight_missing = freight_line.amount_usd is None
    exw_inland_missing = incoterm_code == "EXW" and any(
        l.key in {"inland_transport", "export_handling"} and l.amount_usd is None
        for l in lines
    )

    if (
        product_subtotal is None
        or incoterm_code is None
        or freight_missing
        or exw_inland_missing
    ):
        return LandedCostEstimate(
            supplier_id=supplier_id,
            supplier_name=supplier_name,
            order_quantity=qty,
            incoterm_code=incoterm_code,
            incoterm_raw=str(incoterm_raw) if not _is_missing(incoterm_raw) else None,
            can_calculate_reliably=False,
            status_message=CANNOT_CALCULATE_MSG,
            has_illustrative_assumptions=any(
                l.tag == "DEMO / ILLUSTRATIVE" for l in lines
            ),
            estimated_landed_total_usd=None,
            effective_landed_unit_usd=None,
            supplier_quoted_subtotal_usd=product_subtotal,
            lines=lines,
        )

    total_usd = round(
        sum(l.amount_usd for l in lines if l.amount_usd is not None), 2
    )
    eff_unit = round(total_usd / qty, 2) if qty and qty > 0 else None
    has_illustrative = any(l.tag == "DEMO / ILLUSTRATIVE" for l in lines)

    return LandedCostEstimate(
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        order_quantity=qty,
        incoterm_code=incoterm_code,
        incoterm_raw=str(incoterm_raw) if not _is_missing(incoterm_raw) else None,
        can_calculate_reliably=True,
        status_message=None,
        has_illustrative_assumptions=has_illustrative,
        estimated_landed_total_usd=total_usd,
        effective_landed_unit_usd=eff_unit,
        supplier_quoted_subtotal_usd=product_subtotal,
        lines=lines,
    )
