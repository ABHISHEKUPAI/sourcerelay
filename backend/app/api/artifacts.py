"""
Supplier, multimodal artifact upload, and deterministic multi-axis comparison routes.
"""

from pathlib import Path
import re
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import SarvamConfigurationError
from app.db.models import Artifact, AuditEvent, Project, Supplier
from app.db.seed import DEMO_PROJECT_TITLE
from app.db.session import get_db
from app.sarvam.client import SarvamServiceError
from app.sarvam.vision_extract import extract_business_card_from_image
from app.schemas.sourcing import (
    ArtifactRead,
    BusinessCardParseResponse,
    MISSING_VALUE,
    SupplierCreate,
    SupplierCredibilityCheckRequest,
    SupplierCredibilityCheckResponse,
    SupplierDiscoverRequest,
    SupplierDiscoverResponse,
    SupplierLanguageUpdate,
    SupplierRead,
    normalize_language_code,
)
from app.services.landed_cost import (
    LandedCostInputs,
    estimate_supplier_landed_cost,
)
from app.services.po_draft import evaluate_po_safety_gate, render_po_draft_pdf
from app.services.project_service import (
    get_active_spec,
    ingest_supplier_artifact,
    recompute_project_compliance,
    validate_uploaded_file,
)
from app.services.supplier_discovery import (
    check_supplier_public_credibility,
    default_credibility_profile,
    discover_suppliers_for_project,
    map_region_to_language,
    validate_gstin,
)

router = APIRouter(prefix="/api", tags=["suppliers-and-artifacts"])


def _map_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SarvamConfigurationError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, SarvamServiceError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


@router.get("/suppliers", response_model=list[SupplierRead])
def list_suppliers(
    project_id: UUID | None = Query(default=None),
    include_demo: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[Supplier]:
    """
    List suppliers for a project:
    - If `project_id` is omitted, returns all curated demo + project suppliers.
    - If `project_id` is provided, returns project-scoped suppliers, plus the
      3 curated Tiruppur demo suppliers ONLY for the pre-seeded demo project
      (or when `include_demo=true`). Any new project starts clean.
    """
    if project_id is None:
        return list(db.scalars(select(Supplier).order_by(Supplier.name)).all())

    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    is_preseeded_demo = project.title == DEMO_PROJECT_TITLE

    if include_demo or is_preseeded_demo:
        stmt = (
            select(Supplier)
            .where(or_(Supplier.project_id == project_id, Supplier.project_id.is_(None)))
            .order_by(Supplier.created_at.asc(), Supplier.name.asc())
        )
    else:
        stmt = (
            select(Supplier)
            .where(Supplier.project_id == project_id)
            .order_by(Supplier.created_at.asc(), Supplier.name.asc())
        )
    return list(db.scalars(stmt).all())


@router.post("/suppliers", response_model=SupplierRead, status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
    db: Session = Depends(get_db),
) -> Supplier:
    """Create a custom supplier for any manufacturing category and project."""
    if payload.project_id is not None and db.get(Project, payload.project_id) is None:
        raise HTTPException(status_code=404, detail=f"Project {payload.project_id} not found")

    gstin_meta: dict[str, str] = {}
    badges = [
        {
            "label": "Buyer Added",
            "status": "unverified",
            "is_demo_data": False,
            "note": "Added directly by buyer inside SourceRelay.",
        }
    ]
    if payload.gstin and payload.gstin.strip():
        gstin_res = validate_gstin(payload.gstin)
        if not gstin_res.valid:
            raise HTTPException(status_code=400, detail=gstin_res.error or "Invalid GSTIN")
        gstin_meta = {
            "gstin": gstin_res.gstin,
            "gstin_state_code": gstin_res.state_code or "",
            "gstin_state_name": gstin_res.state_name or "",
        }
        badges.append(
            {
                "label": "GST Format Valid",
                "status": "verified",
                "is_demo_data": False,
                "note": f"Valid 15-char GSTIN checksum ({gstin_res.state_name}).",
            }
        )
    else:
        badges.append(
            {
                "label": "GST Unverified",
                "status": "unverified",
                "is_demo_data": False,
                "note": "GSTIN not yet provided or verified.",
            }
        )

    pref_lang = normalize_language_code(payload.preferred_language)
    raw_url = (payload.source_url or "").strip()
    if raw_url and not re.match(r"^https?://", raw_url, flags=re.IGNORECASE) and "@" not in raw_url:
        raw_url = f"https://{raw_url}"
    resolved_url = raw_url[:500] if raw_url else None

    slug_base = re.sub(r"[^a-z0-9]+", "-", payload.name.lower()).strip("-") or "supplier"
    slug = f"{slug_base[:60]}-{uuid4().hex[:6]}"
    supplier = Supplier(
        project_id=payload.project_id,
        slug=slug,
        name=payload.name.strip(),
        cluster=payload.cluster.strip(),
        supplier_type=payload.supplier_type,
        discovery_channel=payload.discovery_channel,
        source_url=resolved_url,
        languages=[pref_lang, "en-IN"],
        specialties=payload.specialties or ["Custom Manufacturing"],
        stated_moq=payload.stated_moq,
        demo_disclaimer=(
            f"Imported supplier ({payload.discovery_channel}) — verify GST "
            "and factory credentials independently before placing purchase orders."
        ),
        verification_badges=badges,
        credibility_profile=default_credibility_profile(
            supplier_type=payload.supplier_type,
            gstin=gstin_meta.get("gstin"),
            gstin_valid_checksum=bool(gstin_meta.get("gstin")),
            iec_status="unverified",
        ),
        profile_metadata={
            "is_demo_data": False,
            "source_type": "buyer_added",
            "discovery_channel": payload.discovery_channel,
            **({"source_url": resolved_url} if resolved_url else {}),
            "preferred_language": pref_lang,
            "primary_contact_language": pref_lang,
            **gstin_meta,
        },
    )
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    return supplier


@router.post("/suppliers/parse-business-card", response_model=BusinessCardParseResponse)
async def parse_supplier_business_card(
    file: UploadFile = File(...),
) -> BusinessCardParseResponse:
    """
    Parse a trade-expo business card image (.png/.jpg/.jpeg/.webp) via `sarvam-vision-v1`
    and return pre-filled supplier import fields with inferred regional language.
    """
    filename = file.filename or "business_card.jpg"
    ext = Path(filename).suffix.lower()
    if ext not in {".png", ".jpg", ".jpeg", ".webp"}:
        raise HTTPException(
            status_code=400,
            detail="Business card upload must be an image (.png, .jpg, .jpeg, or .webp).",
        )
    file_bytes = await file.read()
    try:
        validate_uploaded_file(filename, file_bytes)
        extraction = extract_business_card_from_image(
            file_bytes,
            filename,
            language="en-IN",
        )
    except Exception as exc:
        raise _map_error(exc) from exc

    fields = extraction.extracted_fields or {}

    def _clean_field(key: str) -> str | None:
        val = fields.get(key)
        if val is None or val == MISSING_VALUE:
            return None
        text = str(val).strip()
        if not text or text.lower() in {"missing", "null", "none", "n/a"}:
            return None
        return text

    city = _clean_field("city")
    state = _clean_field("state")
    preferred_lang = map_region_to_language(city, state)
    raw_gstin = _clean_field("gstin")
    gstin_clean = raw_gstin.upper().replace(" ", "")[:15] if raw_gstin else None

    return BusinessCardParseResponse(
        name=_clean_field("name"),
        city=city,
        state=state,
        website_or_email=_clean_field("website_or_email"),
        claimed_capabilities=_clean_field("claimed_capabilities"),
        preferred_language=preferred_lang,
        gstin=gstin_clean,
    )


@router.patch("/suppliers/{supplier_id}/language", response_model=SupplierRead)
def update_supplier_language(
    supplier_id: UUID,
    payload: SupplierLanguageUpdate,
    db: Session = Depends(get_db),
) -> Supplier:
    """Update a supplier's preferred native language for Tab 4 routing."""
    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")
    lang = normalize_language_code(payload.preferred_language)
    meta = dict(supplier.profile_metadata or {})
    meta["preferred_language"] = lang
    meta["primary_contact_language"] = lang
    supplier.profile_metadata = meta
    langs = list(supplier.languages or [])
    if lang not in langs:
        supplier.languages = [lang, *langs]
    db.commit()
    db.refresh(supplier)
    return supplier


@router.post(
    "/projects/{project_id}/suppliers/discover",
    response_model=SupplierDiscoverResponse,
)
def discover_project_suppliers(
    project_id: UUID,
    payload: SupplierDiscoverRequest | None = Body(default=None),
    db: Session = Depends(get_db),
):
    """
    Discover real Indian suppliers for the active ProjectSpec via Tavily (or ddgs
    fallback) + single-batch `sarvam-105b` extraction, cached in PostgreSQL.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    force_refresh = payload.force_refresh if payload else False
    try:
        result = discover_suppliers_for_project(
            db,
            project,
            force_refresh=force_refresh,
        )
        db.commit()
        for sup in result["suppliers"]:
            db.refresh(sup)
        return result
    except Exception as exc:
        db.rollback()
        raise _map_error(exc) from exc


@router.post(
    "/suppliers/{supplier_id}/credibility/check",
    response_model=SupplierCredibilityCheckResponse,
)
def check_supplier_credibility(
    supplier_id: UUID,
    payload: SupplierCredibilityCheckRequest | None = Body(default=None),
    db: Session = Depends(get_db),
):
    """
    Run 1 focused web search (Tavily/ddgs, max 5 snippets) + 1 batched
    `sarvam-105b` call for trade expos, export councils (AEPC, FIEO, EEPC,
    Bharat Tex), and certification claims, cached in PostgreSQL.
    """
    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")

    force_refresh = payload.force_refresh if payload else False
    try:
        result = check_supplier_public_credibility(
            db,
            supplier,
            force_refresh=force_refresh,
        )
        db.commit()
        db.refresh(supplier)
        return result
    except Exception as exc:
        db.rollback()
        raise _map_error(exc) from exc


@router.delete("/projects/{project_id}/suppliers/{supplier_id}")
def remove_project_supplier(
    project_id: UUID,
    supplier_id: UUID,
    db: Session = Depends(get_db),
):
    """Remove a project-scoped (discovered or buyer-added) supplier from the shortlist."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")

    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")
    if supplier.project_id is None:
        raise HTTPException(
            status_code=400,
            detail="Demo Preset suppliers cannot be removed from the global dataset.",
        )
    if supplier.project_id != project_id:
        raise HTTPException(status_code=404, detail="Supplier does not belong to this project")

    sup_name = supplier.name
    db.delete(supplier)
    db.flush()
    db.add(
        AuditEvent(
            project_id=project_id,
            event_type="supplier_removed",
            actor="buyer",
            summary=f"Removed supplier '{sup_name}' from project shortlist.",
            payload={"supplier_id": str(supplier_id), "supplier_name": sup_name},
        )
    )
    recompute_project_compliance(db, project)
    db.commit()
    return {"deleted": True, "supplier_id": str(supplier_id)}


@router.post(
    "/projects/{project_id}/artifacts/upload",
    response_model=ArtifactRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_supplier_artifact(
    project_id: UUID,
    supplier_id: UUID = Form(...),
    artifact_type: str = Form(...),
    source_language: str = Form(default="unknown"),
    text_body: str | None = Form(default=None),
    filename: str | None = Form(default=None),
    is_revision: bool = Form(default=False),
    file: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> Artifact:
    """
    Upload and ingest a supplier PDF, image, voice note, or text message.
    Validates file size/type/headers first, then runs Sarvam AI + compliance.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")

    file_bytes = await file.read() if file else None
    resolved_filename = (
        (file.filename if file and file.filename else None)
        or filename
        or f"{artifact_type}.txt"
    )
    mime_type = file.content_type if file else "text/plain"

    try:
        if file_bytes is not None:
            validate_uploaded_file(resolved_filename, file_bytes)
        artifact = ingest_supplier_artifact(
            db,
            project,
            supplier=supplier,
            artifact_type=artifact_type,
            filename=resolved_filename,
            file_bytes=file_bytes,
            text_body=text_body,
            mime_type=mime_type,
            source_language=source_language,
            is_revision=is_revision,
        )
        recompute_project_compliance(db, project)
        db.commit()
        db.refresh(artifact)
        return artifact
    except Exception as exc:
        db.rollback()
        raise _map_error(exc) from exc


@router.get("/projects/{project_id}/artifacts/{artifact_id}/file")
def download_artifact_file(
    project_id: UUID,
    artifact_id: UUID,
    db: Session = Depends(get_db),
):
    """Serve the original uploaded PDF, image, or audio file for evidence inspection."""
    artifact = db.get(Artifact, artifact_id)
    if artifact is None or artifact.project_id != project_id:
        raise HTTPException(status_code=404, detail="Artifact not found")
    if not artifact.storage_path or not Path(artifact.storage_path).is_file():
        raise HTTPException(status_code=404, detail="Stored binary file not found")
    return FileResponse(
        path=artifact.storage_path,
        media_type=artifact.mime_type or "application/octet-stream",
        filename=artifact.filename,
    )


class LandedCostEstimateRequest(BaseModel):
    illustrative_packaging_usd: float | None = None
    illustrative_inland_usd: float | None = None
    illustrative_export_handling_usd: float | None = None
    illustrative_freight_usd: float | None = None
    illustrative_insurance_usd: float | None = None
    import_duty_pct: float | None = None
    import_duty_usd: float | None = None
    inr_per_usd: float | None = None


def _serialize_landed_cost(est) -> dict:
    return {
        "supplier_id": est.supplier_id,
        "supplier_name": est.supplier_name,
        "order_quantity": est.order_quantity,
        "incoterm_code": est.incoterm_code,
        "incoterm_raw": est.incoterm_raw,
        "can_calculate_reliably": est.can_calculate_reliably,
        "status_message": est.status_message,
        "has_illustrative_assumptions": est.has_illustrative_assumptions,
        "estimated_landed_total_usd": est.estimated_landed_total_usd,
        "effective_landed_unit_usd": est.effective_landed_unit_usd,
        "supplier_quoted_subtotal_usd": est.supplier_quoted_subtotal_usd,
        "lines": [
            {
                "key": line.key,
                "label": line.label,
                "amount_usd": line.amount_usd,
                "tag": line.tag,
                "note": line.note,
            }
            for line in est.lines
        ],
    }


def _serialize_reports(
    reports,
    *,
    spec_data: dict | None = None,
    landed_inputs: LandedCostInputs | None = None,
) -> list[dict]:
    out = []
    for r in reports:
        landed = (
            _serialize_landed_cost(
                estimate_supplier_landed_cost(
                    supplier_id=r.supplier_id,
                    supplier_name=r.supplier_name,
                    spec_data=spec_data or {},
                    commercial_summary=r.commercial_summary,
                    inputs=landed_inputs,
                )
            )
            if spec_data is not None
            else None
        )
        out.append(
            {
                "supplier_id": r.supplier_id,
                "supplier_name": r.supplier_name,
                "supplier_type": r.supplier_type,
                "spec_version": r.spec_version,
                "technical_status": r.technical_status,
                "commercial_summary": r.commercial_summary,
                "technical_values": r.technical_values,
                "evidence_summary": r.evidence_summary,
                "contradictions_count": r.contradictions_count,
                "guardrail_flags_count": r.guardrail_flags_count,
                "quoted_spec_versions": r.quoted_spec_versions,
                "is_stale_spec": r.is_stale_spec,
                "critical_count": r.critical_count,
                "landed_cost": landed,
                "deviations": [
                    {
                        "axis": d.axis,
                        "field_name": d.field_name,
                        "severity": d.severity,
                        "expected_value": d.expected_value,
                        "observed_value": d.observed_value,
                        "rule_code": d.rule_code,
                        "explanation": d.explanation,
                        "evidence": d.evidence,
                    }
                    for d in r.deviations
                ],
            }
        )
    return out


@router.post("/projects/{project_id}/compare")
def run_project_comparison(project_id: UUID, db: Session = Depends(get_db)):
    """Explicitly recompute deterministic compliance & contradictions for a project."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    spec = get_active_spec(db, project)
    reports = recompute_project_compliance(db, project)
    db.commit()
    return {
        "project_id": str(project_id),
        "suppliers": _serialize_reports(reports, spec_data=spec.spec_data),
    }


@router.get("/projects/{project_id}/comparison")
def get_project_comparison(project_id: UUID, db: Session = Depends(get_db)):
    """
    Return the transparent multi-axis comparison matrix (Technical, Commercial,
    Evidence/Missing, Contradictions, Guardrail flags, Landed Cost) — no opaque single AI score.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    spec = get_active_spec(db, project)
    reports = recompute_project_compliance(db, project)
    db.commit()
    return {
        "project_id": str(project_id),
        "suppliers": _serialize_reports(reports, spec_data=spec.spec_data),
    }


@router.post("/projects/{project_id}/landed-cost")
def estimate_project_landed_costs(
    project_id: UUID,
    payload: LandedCostEstimateRequest,
    db: Session = Depends(get_db),
):
    """
    Pure deterministic Python landed-cost breakdown honoring quoted Incoterms,
    declared extra fees, buyer-supplied illustrative freight/FX/duty inputs,
    and strict Missing-vs-Illustrative-vs-Supplier-Quoted honesty rules.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    spec = get_active_spec(db, project)
    reports = recompute_project_compliance(db, project)
    db.commit()

    inputs = LandedCostInputs(
        illustrative_packaging_usd=payload.illustrative_packaging_usd,
        illustrative_inland_usd=payload.illustrative_inland_usd,
        illustrative_export_handling_usd=payload.illustrative_export_handling_usd,
        illustrative_freight_usd=payload.illustrative_freight_usd,
        illustrative_insurance_usd=payload.illustrative_insurance_usd,
        import_duty_pct=payload.import_duty_pct,
        import_duty_usd=payload.import_duty_usd,
        inr_per_usd=payload.inr_per_usd,
    )
    estimates = [
        _serialize_landed_cost(
            estimate_supplier_landed_cost(
                supplier_id=r.supplier_id,
                supplier_name=r.supplier_name,
                spec_data=spec.spec_data,
                commercial_summary=r.commercial_summary,
                inputs=inputs,
            )
        )
        for r in reports
    ]
    return {"project_id": str(project_id), "estimates": estimates}


class PoDraftRequest(BaseModel):
    supplier_id: UUID
    confirm_with_caveats: bool = False


def _serialize_safety_check(check) -> dict:
    return {
        "supplier_id": check.supplier_id,
        "supplier_name": check.supplier_name,
        "spec_version": check.spec_version,
        "has_caveats": check.has_caveats,
        "critical_count": check.critical_count,
        "warning_count": check.warning_count,
        "caveats": [
            {
                "severity": c.severity,
                "axis": c.axis,
                "rule_code": c.rule_code,
                "field_name": c.field_name,
                "message": c.message,
            }
            for c in check.caveats
        ],
    }


@router.get("/projects/{project_id}/documents/po-draft/check")
def check_po_draft_safety(
    project_id: UUID,
    supplier_id: UUID = Query(...),
    db: Session = Depends(get_db),
):
    """Run the deterministic Pre-Draft Safety Check before generating a Draft PO PDF."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    supplier = db.get(Supplier, supplier_id)
    if supplier is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")

    spec = get_active_spec(db, project)
    reports = recompute_project_compliance(db, project)
    db.commit()

    target_report = next(
        (r for r in reports if r.supplier_id == str(supplier_id)), None
    )
    check = evaluate_po_safety_gate(
        report=target_report,
        supplier_id=str(supplier_id),
        supplier_name=supplier.name,
        spec_version=spec.version,
    )
    return _serialize_safety_check(check)


@router.post("/projects/{project_id}/documents/po-draft")
def generate_po_draft_pdf(
    project_id: UUID,
    payload: PoDraftRequest,
    db: Session = Depends(get_db),
):
    """
    Generate a downloadable `DRAFT — FOR REVIEW` Purchase Order Preview PDF.
    Enforces the Pre-Draft Safety Gate unless `confirm_with_caveats=True`.
    """
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail=f"Project {project_id} not found")
    supplier = db.get(Supplier, payload.supplier_id)
    if supplier is None:
        raise HTTPException(
            status_code=404, detail=f"Supplier {payload.supplier_id} not found"
        )

    spec = get_active_spec(db, project)
    reports = recompute_project_compliance(db, project)
    target_report = next(
        (r for r in reports if r.supplier_id == str(payload.supplier_id)), None
    )
    safety_check = evaluate_po_safety_gate(
        report=target_report,
        supplier_id=str(payload.supplier_id),
        supplier_name=supplier.name,
        spec_version=spec.version,
    )

    if safety_check.has_caveats and not payload.confirm_with_caveats:
        db.commit()
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={
                "detail": "Unresolved deviations, contradictions, or missing terms detected. Confirm open caveats before generating Draft PO.",
                "requires_confirmation": True,
                "safety_check": _serialize_safety_check(safety_check),
            },
        )

    quote_artifacts = list(
        db.scalars(
            select(Artifact)
            .where(
                Artifact.project_id == project_id,
                Artifact.supplier_id == payload.supplier_id,
                Artifact.guardrail_status == "safe",
                Artifact.superseded_by_id.is_(None),
                Artifact.artifact_type != "certificate",
            )
            .order_by(Artifact.created_at.asc())
        ).all()
    )
    art_dicts = [
        {"filename": a.filename, "spec_version": a.spec_version}
        for a in quote_artifacts
    ]

    gstin = (supplier.credibility_profile or {}).get("legal_identity", {}).get(
        "gstin"
    ) or (supplier.profile_metadata or {}).get("gstin")
    destination = f"{project.destination_city}, {project.destination_country}"
    pdf_bytes = render_po_draft_pdf(
        project_title=project.title,
        buyer_company=project.buyer_company,
        destination=destination,
        spec_version=spec.version,
        spec_data=spec.spec_data,
        supplier_name=supplier.name,
        supplier_cluster=supplier.cluster,
        supplier_type=supplier.supplier_type,
        supplier_gstin=str(gstin) if gstin else None,
        report=target_report,
        quote_artifacts=art_dicts,
        safety_check=safety_check,
    )

    db.add(
        AuditEvent(
            project_id=project_id,
            supplier_id=supplier.id,
            event_type="po_draft_generated",
            actor="buyer",
            summary=(
                f"Generated DRAFT — FOR REVIEW Purchase Order PDF for {supplier.name} "
                f"(Spec v{spec.version}, {len(safety_check.caveats)} open caveat(s))."
            ),
            payload={
                "spec_version": spec.version,
                "caveats_count": len(safety_check.caveats),
                "confirmed_with_caveats": payload.confirm_with_caveats,
            },
        )
    )
    db.commit()

    safe_slug = re.sub(r"[^a-z0-9]+", "-", supplier.name.lower()).strip("-")[:40] or "supplier"
    filename = f"SourceRelay_DRAFT_PO_{safe_slug}_v{spec.version}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
