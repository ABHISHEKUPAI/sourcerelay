"""
Deterministic Pre-Draft PO Safety Gate and `DRAFT — FOR REVIEW` Purchase Order
PDF generator (`reportlab`).

Strict Honesty Invariants:
1. Every generated PDF is visibly stamped `DRAFT — FOR REVIEW` (never a binding PO).
2. Links exact `Spec Version`, `Supplier Quote Version` / active artifact names.
3. Missing fields and external customs/banking fields (HS code, tax/duty rates,
   supplier bank details) are ALWAYS printed as `[PENDING CONFIRMATION]` — never invented.
4. Any unresolved deviations, contradictions, missing terms, stale spec warnings,
   or certificate alerts are flagged by `evaluate_po_safety_gate` and listed in
   an explicit "Open Caveats" section on the PDF.
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone
import io
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas.sourcing import MISSING_VALUE
from app.services.compliance import SupplierComplianceReport, _is_missing

PENDING_PLACEHOLDER = "[PENDING CONFIRMATION]"


@dataclass
class PoCaveat:
    severity: str  # critical | warning | info
    axis: str
    rule_code: str
    field_name: str
    message: str


@dataclass
class PoSafetyCheckResult:
    supplier_id: str
    supplier_name: str
    spec_version: int
    has_caveats: bool
    critical_count: int
    warning_count: int
    caveats: list[PoCaveat] = field(default_factory=list)


def evaluate_po_safety_gate(
    *,
    report: SupplierComplianceReport | None,
    supplier_id: str,
    supplier_name: str,
    spec_version: int,
) -> PoSafetyCheckResult:
    """
    Pre-Draft Safety Check: deterministically inspect supplier compliance report
    for unresolved deviations, contradictions, stale spec, or missing terms.
    """
    caveats: list[PoCaveat] = []

    if report is None:
        caveats.append(
            PoCaveat(
                severity="critical",
                axis="evidence_missing",
                rule_code="NO_SUPPLIER_QUOTE",
                field_name="quotation",
                message="No supplier quotation has been uploaded or evaluated for this supplier yet.",
            )
        )
        return PoSafetyCheckResult(
            supplier_id=supplier_id,
            supplier_name=supplier_name,
            spec_version=spec_version,
            has_caveats=True,
            critical_count=1,
            warning_count=0,
            caveats=caveats,
        )

    if report.is_stale_spec and report.quoted_spec_versions:
        caveats.append(
            PoCaveat(
                severity="warning",
                axis="commercial",
                rule_code="STALE_AGAINST_CURRENT_SPEC",
                field_name="spec_version",
                message=(
                    f"Supplier quoted on Spec v{report.quoted_spec_versions[0]}, "
                    f"which is stale against active Spec v{spec_version}."
                ),
            )
        )

    for dev in report.deviations:
        if getattr(dev, "resolved", False):
            continue
        caveats.append(
            PoCaveat(
                severity=dev.severity,
                axis=dev.axis,
                rule_code=dev.rule_code,
                field_name=dev.field_name,
                message=dev.explanation,
            )
        )

    critical_count = sum(1 for c in caveats if c.severity == "critical")
    warning_count = sum(1 for c in caveats if c.severity != "critical")

    return PoSafetyCheckResult(
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        spec_version=spec_version,
        has_caveats=len(caveats) > 0,
        critical_count=critical_count,
        warning_count=warning_count,
        caveats=caveats,
    )


def _fmt_or_pending(val: Any, suffix: str = "") -> str:
    if _is_missing(val):
        return PENDING_PLACEHOLDER
    if isinstance(val, bool):
        return "Included / Yes" if val else "Excluded / No"
    return f"{val}{suffix}"


def _draw_draft_watermark(canvas_obj, _doc) -> None:
    canvas_obj.saveState()
    canvas_obj.setFont("Helvetica-Bold", 44)
    canvas_obj.setFillColor(colors.Color(0.79, 0.15, 0.17, alpha=0.09))
    canvas_obj.translate(letter[0] / 2, letter[1] / 2)
    canvas_obj.rotate(35)
    canvas_obj.drawCentredString(0, 0, "DRAFT — FOR REVIEW")
    canvas_obj.restoreState()


def render_po_draft_pdf(
    *,
    project_title: str,
    buyer_company: str | None,
    destination: str,
    spec_version: int,
    spec_data: dict[str, Any],
    supplier_name: str,
    supplier_cluster: str,
    supplier_type: str,
    supplier_gstin: str | None,
    report: SupplierComplianceReport | None,
    quote_artifacts: list[dict[str, Any]],
    safety_check: PoSafetyCheckResult,
) -> bytes:
    """
    Generate a clean `DRAFT — FOR REVIEW` Purchase Order Preview PDF with
    `[PENDING CONFIRMATION]` placeholders for unconfirmed terms and an explicit
    "Open Caveats" section.
    """
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.6 * inch,
        bottomMargin=0.6 * inch,
        title=f"DRAFT — FOR REVIEW Purchase Order ({supplier_name})",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "PoTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=15,
        textColor=colors.HexColor("#0e2e30"),
        spaceAfter=4,
    )
    sub_style = ParagraphStyle(
        "PoSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        textColor=colors.HexColor("#48666a"),
        spaceAfter=10,
    )
    section_style = ParagraphStyle(
        "PoSection",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=10.5,
        textColor=colors.HexColor("#0c7a4b"),
        spaceBefore=10,
        spaceAfter=5,
    )
    cell_style = ParagraphStyle(
        "PoCell",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#0e2e30"),
    )

    story: list[Any] = []

    # Prominent DRAFT — FOR REVIEW Banner
    banner_table = Table(
        [[Paragraph("<b>DRAFT — FOR REVIEW ONLY (NOT A BINDING PURCHASE ORDER)</b>", cell_style)]],
        colWidths=[7.2 * inch],
    )
    banner_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fef2f2")),
                ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#c9252c")),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(banner_table)
    story.append(Spacer(1, 10))

    story.append(Paragraph("SourceRelay Purchase Order Draft Preview", title_style))
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    quote_refs = (
        ", ".join(
            f"{a.get('filename', 'quote')} (Spec v{a.get('spec_version', 1)})"
            for a in quote_artifacts
        )
        or PENDING_PLACEHOLDER
    )
    story.append(
        Paragraph(
            f"Project: <b>{project_title}</b> &nbsp;|&nbsp; Generated: {generated_at}<br/>"
            f"Approved Spec Version: <b>Spec v{spec_version}</b> &nbsp;|&nbsp; "
            f"Supplier Quote Reference(s): <b>{quote_refs}</b>",
            sub_style,
        )
    )

    # Parties Table
    story.append(Paragraph("1. Buyer & Supplier Reference", section_style))
    parties_data = [
        [
            Paragraph("<b>Buyer</b>", cell_style),
            Paragraph(buyer_company or PENDING_PLACEHOLDER, cell_style),
            Paragraph("<b>Supplier</b>", cell_style),
            Paragraph(supplier_name, cell_style),
        ],
        [
            Paragraph("<b>Ship-To Destination</b>", cell_style),
            Paragraph(_fmt_or_pending(destination), cell_style),
            Paragraph("<b>Cluster / Type</b>", cell_style),
            Paragraph(f"{supplier_cluster} ({supplier_type})", cell_style),
        ],
        [
            Paragraph("<b>Supplier GSTIN</b>", cell_style),
            Paragraph(supplier_gstin or PENDING_PLACEHOLDER, cell_style),
            Paragraph("<b>Supplier Bank Details</b>", cell_style),
            Paragraph(PENDING_PLACEHOLDER, cell_style),
        ],
    ]
    parties_table = Table(parties_data, colWidths=[1.35 * inch, 2.25 * inch, 1.45 * inch, 2.15 * inch])
    parties_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#c5dacd")),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f3faf5")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f3faf5")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(parties_table)

    # Commercial & Logistics Terms
    story.append(Paragraph("2. Confirmed Terms & Pending Placeholders", section_style))
    comm = report.commercial_summary if report else {}
    qty = spec_data.get("quantity", MISSING_VALUE)
    unit_price = comm.get("unit_price_usd", MISSING_VALUE)
    est_subtotal = (
        f"${float(unit_price) * int(qty):,.2f} USD"
        if not _is_missing(unit_price) and not _is_missing(qty)
        else PENDING_PLACEHOLDER
    )

    terms_rows = [
        [
            Paragraph("<b>Term</b>", cell_style),
            Paragraph("<b>Buyer Spec (v{})</b>".format(spec_version), cell_style),
            Paragraph("<b>Supplier Quote / Draft Value</b>", cell_style),
        ],
        [
            Paragraph("Product", cell_style),
            Paragraph(_fmt_or_pending(spec_data.get("product_name")), cell_style),
            Paragraph(_fmt_or_pending(spec_data.get("product_name")), cell_style),
        ],
        [
            Paragraph("Order Quantity", cell_style),
            Paragraph(_fmt_or_pending(qty, " pcs"), cell_style),
            Paragraph(_fmt_or_pending(qty, " pcs"), cell_style),
        ],
        [
            Paragraph("Unit Price (USD)", cell_style),
            Paragraph(
                f"<= ${float(spec_data['target_unit_price_usd']):.2f}"
                if not _is_missing(spec_data.get("target_unit_price_usd"))
                else "Target unset",
                cell_style,
            ),
            Paragraph(
                f"${float(unit_price):.2f} USD"
                if not _is_missing(unit_price)
                else PENDING_PLACEHOLDER,
                cell_style,
            ),
        ],
        [
            Paragraph("Product Subtotal", cell_style),
            Paragraph("—", cell_style),
            Paragraph(est_subtotal, cell_style),
        ],
        [
            Paragraph("MOQ", cell_style),
            Paragraph(_fmt_or_pending(qty, " pcs max"), cell_style),
            Paragraph(_fmt_or_pending(comm.get("moq"), " pcs"), cell_style),
        ],
        [
            Paragraph("Lead Time", cell_style),
            Paragraph(_fmt_or_pending(spec_data.get("max_lead_time_days"), " days max"), cell_style),
            Paragraph(_fmt_or_pending(comm.get("lead_time_days"), " days"), cell_style),
        ],
        [
            Paragraph("Incoterm", cell_style),
            Paragraph(_fmt_or_pending(spec_data.get("incoterm")), cell_style),
            Paragraph(_fmt_or_pending(comm.get("incoterm")), cell_style),
        ],
        [
            Paragraph("Payment Terms", cell_style),
            Paragraph("Buyer confirmation required", cell_style),
            Paragraph(_fmt_or_pending(comm.get("payment_terms")), cell_style),
        ],
        [
            Paragraph("HS Code & Import Duty / Tax Rate", cell_style),
            Paragraph("Customs broker / buyer input", cell_style),
            Paragraph(PENDING_PLACEHOLDER, cell_style),
        ],
    ]

    # Append dynamic technical_specs[]
    tech_vals = report.technical_values if report else {}
    for spec_item in spec_data.get("technical_specs") or []:
        if not isinstance(spec_item, dict):
            continue
        key = str(spec_item.get("key") or "")
        label = str(spec_item.get("label") or key)
        unit = f" {spec_item['unit']}" if spec_item.get("unit") else ""
        expected_str = _fmt_or_pending(spec_item.get("value"), unit)
        observed_raw = tech_vals.get(key, MISSING_VALUE)
        observed_str = _fmt_or_pending(
            observed_raw, "" if isinstance(observed_raw, bool) else unit
        )
        terms_rows.append(
            [
                Paragraph(label, cell_style),
                Paragraph(expected_str, cell_style),
                Paragraph(observed_str, cell_style),
            ]
        )

    terms_table = Table(terms_rows, colWidths=[2.1 * inch, 2.3 * inch, 2.8 * inch])
    terms_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#c5dacd")),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e3f0e8")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(terms_table)

    # 3. Open Caveats Section
    story.append(Paragraph("3. Open Caveats & Pre-PO Verification Gate", section_style))
    if not safety_check.caveats:
        story.append(
            Paragraph(
                "No unresolved technical or commercial deviations detected against Spec v"
                f"{spec_version}. Verify customs HS code, taxes, and supplier bank details before final signature.",
                cell_style,
            )
        )
    else:
        caveat_rows = [
            [
                Paragraph("<b>Severity</b>", cell_style),
                Paragraph("<b>Rule / Field</b>", cell_style),
                Paragraph("<b>Open Caveat</b>", cell_style),
            ]
        ]
        for cav in safety_check.caveats:
            caveat_rows.append(
                [
                    Paragraph(cav.severity.upper(), cell_style),
                    Paragraph(f"{cav.rule_code} ({cav.field_name})", cell_style),
                    Paragraph(cav.message, cell_style),
                ]
            )
        cav_table = Table(caveat_rows, colWidths=[0.95 * inch, 2.05 * inch, 4.2 * inch])
        cav_table.setStyle(
            TableStyle(
                [
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#f3c5c7")),
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#fef2f2")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(cav_table)

    doc.build(story, onFirstPage=_draw_draft_watermark, onLaterPages=_draw_draft_watermark)
    return buf.getvalue()
