"""
Idempotent database seed script for SourceRelay.

Seeds:
1. Three clearly labeled Tiruppur demonstration suppliers (`project_id=None`,
   scoped to Apparel / default demo projects):
   - Kaveri Knitwear Mills Pvt. Ltd. (Direct Manufacturer)
   - Noyyal Cotton Exports (Direct Manufacturer)
   - Deccan Apparel Sourcing Co. (Trading Company)
2. One baseline demo sourcing project ("1,000 Oversized Combed Cotton T-Shirts (220 GSM) — London")
   using the category-agnostic `ProductSpecData` + `technical_specs[]` format.

IMPORTANT: All supplier profiles and verification badges are explicitly marked as
curated demonstration data (`is_demo_data: True`), never live audits.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AuditEvent, ProductSpec, Project, Supplier
from app.db.session import SessionLocal, init_db
from app.schemas.sourcing import MISSING_VALUE

DEMO_DISCLAIMER = (
    "Demonstration dataset profile — verification badges reflect curated demo "
    "states for SourceRelay, not live government or on-site factory audits."
)

DEMO_SUPPLIERS: list[dict] = [
    {
        "slug": "kaveri-knitwear-mills",
        "name": "Kaveri Knitwear Mills Pvt. Ltd.",
        "cluster": "Tiruppur, Tamil Nadu (Avinashi Road Apparel Park)",
        "supplier_type": "direct_manufacturer",
        "languages": ["ta", "hi", "en"],
        "specialties": [
            "100% Combed Cotton Single Jersey",
            "200–240 GSM Oversized Boxy Tees",
            "Woven Neck & Care Label Stitching",
        ],
        "stated_moq": 1000,
        "demo_disclaimer": DEMO_DISCLAIMER,
        "verification_badges": [
            {
                "label": "GST Checked (Demo)",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Demo registration match for Tiruppur knitwear unit.",
            },
            {
                "label": "Direct Manufacturer (Demo)",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Curated demo profile: in-house knitting & stitching lines.",
            },
            {
                "label": "Factory Inspection Pending",
                "status": "pending_demo",
                "is_demo_data": True,
                "note": "Third-party physical factory audit not yet conducted.",
            },
        ],
        "profile_metadata": {
            "is_demo_data": True,
            "category": "Apparel",
            "monthly_capacity_units": 45000,
            "export_ports": ["Chennai", "Tuticorin"],
            "primary_contact_language": "hi",
        },
    },
    {
        "slug": "noyyal-cotton-exports",
        "name": "Noyyal Cotton Exports",
        "cluster": "Tiruppur, Tamil Nadu (Mangalam Road Industrial Estate)",
        "supplier_type": "direct_manufacturer",
        "languages": ["ta", "hi", "en"],
        "specialties": [
            "Heavyweight Bio-Wash Jersey (220–260 GSM)",
            "Export-Grade Combed Cotton",
            "Custom Screen Print & Woven Neck Labels",
        ],
        "stated_moq": 1500,
        "demo_disclaimer": DEMO_DISCLAIMER,
        "verification_badges": [
            {
                "label": "GST Checked (Demo)",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Demo GSTIN status marked active in curated dataset.",
            },
            {
                "label": "Direct Manufacturer (Demo)",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Curated demo profile: vertical dyeing & garmenting unit.",
            },
            {
                "label": "Factory Inspection Pending",
                "status": "pending_demo",
                "is_demo_data": True,
                "note": "Third-party physical factory audit not yet conducted.",
            },
        ],
        "profile_metadata": {
            "is_demo_data": True,
            "category": "Apparel",
            "monthly_capacity_units": 60000,
            "export_ports": ["Chennai", "Cochin"],
            "primary_contact_language": "hi",
        },
    },
    {
        "slug": "deccan-apparel-sourcing",
        "name": "Deccan Apparel Sourcing Co.",
        "cluster": "Tiruppur, Tamil Nadu (Kumaran Road)",
        "supplier_type": "trading_company",
        "languages": ["hi", "en", "ta"],
        "specialties": [
            "Multi-Mill Garment Aggregation",
            "Low-Cost Promotional Tees (180–200 GSM)",
            "FOB Chennai / Nhava Sheva Consolidation",
        ],
        "stated_moq": 500,
        "demo_disclaimer": DEMO_DISCLAIMER,
        "verification_badges": [
            {
                "label": "GST Checked (Demo)",
                "status": "verified_demo",
                "is_demo_data": True,
                "note": "Demo merchant exporter GST record.",
            },
            {
                "label": "Trading Company (Intermediary)",
                "status": "unverified_demo",
                "is_demo_data": True,
                "note": "Subcontracts stitching to partner workshops; not a direct mill.",
            },
            {
                "label": "Factory Inspection Pending",
                "status": "pending_demo",
                "is_demo_data": True,
                "note": "Subcontractor facility audit pending.",
            },
        ],
        "profile_metadata": {
            "is_demo_data": True,
            "category": "Apparel",
            "monthly_capacity_units": 25000,
            "export_ports": ["Chennai", "Nhava Sheva"],
            "primary_contact_language": "en",
        },
    },
]

DEMO_PROJECT_TITLE = "1,000 Oversized Combed Cotton T-Shirts (220 GSM) — London"

DEFAULT_DEMO_SPEC_DATA: dict = {
    "product_name": "Customised Oversized Cotton T-Shirt",
    "category": "Apparel",
    "quantity": 1000,
    "destination": "London, United Kingdom",
    "target_unit_price_usd": MISSING_VALUE,
    "max_lead_time_days": MISSING_VALUE,
    "incoterm": MISSING_VALUE,
    "notes": "Seeded v1 spec from buyer prompt; missing fields flagged for buyer edit (v2).",
    "technical_specs": [
        {
            "key": "gsm",
            "label": "Fabric Weight",
            "value": 220,
            "unit": "GSM",
            "rule_type": "numeric_tolerance",
            "tolerance": 0.0,
            "source_citation": "220 GSM",
        },
        {
            "key": "cotton_pct",
            "label": "Cotton %",
            "value": 100,
            "unit": "%",
            "rule_type": "numeric_min",
            "tolerance": None,
            "source_citation": "100% combed cotton",
        },
        {
            "key": "custom_neck_labels_included",
            "label": "Custom Neck Labels",
            "value": True,
            "unit": None,
            "rule_type": "boolean",
            "tolerance": None,
            "source_citation": "custom neck labels",
        },
        {
            "key": "fabric_finish",
            "label": "Fabric Finish",
            "value": "Combed Cotton",
            "unit": None,
            "rule_type": "exact",
            "tolerance": None,
            "source_citation": "100% combed cotton",
        },
        {
            "key": "fit_style",
            "label": "Fit Style",
            "value": "Oversized",
            "unit": None,
            "rule_type": "exact",
            "tolerance": None,
            "source_citation": "oversized cotton T-shirts",
        },
        {
            "key": "size_distribution",
            "label": "Size Distribution",
            "value": None,
            "unit": "pcs",
            "rule_type": "exact",
            "tolerance": None,
            "source_citation": None,
        },
    ],
}

DEFAULT_DEMO_MISSING_FIELDS = [
    "incoterm",
    "target_unit_price_usd",
    "max_lead_time_days",
    "size_distribution",
]


def seed_database(db: Session) -> dict[str, int]:
    """
    Upsert curated Tiruppur suppliers and ensure the baseline demo project exists
    with the category-agnostic `technical_specs[]` format.
    """
    suppliers_created = 0
    suppliers_updated = 0

    for item in DEMO_SUPPLIERS:
        existing = db.scalar(select(Supplier).where(Supplier.slug == item["slug"]))
        if existing is None:
            db.add(Supplier(**item))
            suppliers_created += 1
        else:
            for key, value in item.items():
                setattr(existing, key, value)
            suppliers_updated += 1

    project_created = 0
    existing_project = db.scalar(
        select(Project).where(Project.title == DEMO_PROJECT_TITLE)
    )
    if existing_project is None:
        project = Project(
            title=DEMO_PROJECT_TITLE,
            buyer_company="Thames Streetwear Ltd. (Demo Buyer)",
            destination_city="London",
            destination_country="United Kingdom",
            raw_intake_text=(
                "Looking to source 1,000 customised oversized cotton T-shirts, "
                "220 GSM, 100% combed cotton, custom woven neck labels included, "
                "delivered to London from Tiruppur."
            ),
            intake_modality="text",
            active_spec_version=1,
            status="active",
        )
        db.add(project)
        db.flush()

        v1_spec = ProductSpec(
            project_id=project.id,
            version=1,
            is_active=True,
            spec_data=DEFAULT_DEMO_SPEC_DATA,
            missing_fields=DEFAULT_DEMO_MISSING_FIELDS,
            evidence={
                "quantity": {
                    "document_name": "buyer_intake_prompt",
                    "page": None,
                    "audio_timestamp": None,
                    "bbox": None,
                    "raw_snippet": "1,000 customised oversized cotton T-shirts",
                    "confidence": 1.0,
                },
                "gsm": {
                    "document_name": "buyer_intake_prompt",
                    "page": None,
                    "audio_timestamp": None,
                    "bbox": None,
                    "raw_snippet": "220 GSM",
                    "confidence": 1.0,
                },
                "cotton_pct": {
                    "document_name": "buyer_intake_prompt",
                    "page": None,
                    "audio_timestamp": None,
                    "bbox": None,
                    "raw_snippet": "100% combed cotton",
                    "confidence": 1.0,
                },
                "custom_neck_labels_included": {
                    "document_name": "buyer_intake_prompt",
                    "page": None,
                    "audio_timestamp": None,
                    "bbox": None,
                    "raw_snippet": "custom neck labels",
                    "confidence": 1.0,
                },
                "destination": {
                    "document_name": "buyer_intake_prompt",
                    "page": None,
                    "audio_timestamp": None,
                    "bbox": None,
                    "raw_snippet": "delivered to London",
                    "confidence": 1.0,
                },
            },
            created_by="buyer_intake",
        )
        db.add(v1_spec)

        db.add(
            AuditEvent(
                project_id=project.id,
                event_type="spec_created",
                actor="buyer",
                summary="Seeded demo sourcing project and ProductSpec v1 with explicit missing-field flags.",
                payload={
                    "spec_version": 1,
                    "missing_fields": v1_spec.missing_fields,
                },
            )
        )
        project_created = 1
    else:
        # Upgrade any pre-refactor v1 spec in-place if it lacks `technical_specs`
        for spec in existing_project.specs:
            if "technical_specs" not in (spec.spec_data or {}):
                spec.spec_data = DEFAULT_DEMO_SPEC_DATA
                spec.missing_fields = DEFAULT_DEMO_MISSING_FIELDS

    db.commit()
    return {
        "suppliers_created": suppliers_created,
        "suppliers_updated": suppliers_updated,
        "project_created": project_created,
    }


def main() -> None:
    init_db()
    with SessionLocal() as db:
        summary = seed_database(db)
    print(f"Seed complete: {summary}")


if __name__ == "__main__":
    main()
