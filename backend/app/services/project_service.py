"""
Domain orchestration helpers bridging SQLAlchemy persistence, Sarvam AI
services, and the deterministic compliance engine.
"""

import io
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from PIL import Image
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db.models import AuditEvent, Artifact, Deviation, ProductSpec, Project, Supplier
from app.sarvam import (
    extract_certificate_from_document,
    extract_quotation_from_document,
    extract_terms_from_text,
    inspect_untrusted_text,
    parse_buyer_intake,
    parse_document_layout,
    transcribe_audio,
    translate_text,
)
from app.schemas.sourcing import MISSING_VALUE, ProductSpecData
from app.services.compliance import (
    SupplierComplianceReport,
    certificate_entity_matches,
    evaluate_supplier_compliance,
    is_certificate_expired,
)
from app.services.rag import index_artifact_chunks

REPO_ROOT = Path(__file__).resolve().parents[3]
STORAGE_ROOT = REPO_ROOT / "backend" / "storage" / "projects"

MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB
ALLOWED_UPLOAD_EXTENSIONS: set[str] = {
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".wav",
    ".mp3",
    ".m4a",
    ".ogg",
    ".webm",
    ".txt",
}


def validate_uploaded_file(filename: str, file_bytes: bytes) -> None:
    """
    Validate uploaded file size, extension, and magic-header integrity before
    persisting or calling Sarvam AI APIs. Raises ValueError -> HTTP 400.
    """
    if not file_bytes:
        raise ValueError("Uploaded file is empty.")
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError("Uploaded file exceeds the 15 MB size limit.")

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext}'. Allowed: .pdf, .png, .jpg, .wav, .mp3, .m4a, .ogg."
        )

    if ext == ".pdf" and b"%PDF" not in file_bytes[:1024]:
        raise ValueError("Corrupt or invalid PDF file (missing %PDF header).")

    if ext in {".png", ".jpg", ".jpeg", ".webp"}:
        try:
            with Image.open(io.BytesIO(file_bytes)) as img:
                img.verify()
        except Exception as exc:
            raise ValueError(f"Corrupt or unreadable image file: {exc}") from exc


def save_project_file(project_id: UUID, filename: str, file_bytes: bytes) -> str:
    """Persist an uploaded or synthesized file under `backend/storage/projects/`."""
    safe_name = Path(filename).name.replace(" ", "_") or "artifact.bin"
    project_dir = STORAGE_ROOT / str(project_id)
    project_dir.mkdir(parents=True, exist_ok=True)
    target = project_dir / f"{uuid4().hex[:12]}_{safe_name}"
    target.write_bytes(file_bytes)
    return str(target)


def _compute_missing_fields(spec_dict: dict[str, Any]) -> list[str]:
    missing = [
        key
        for key, value in spec_dict.items()
        if key not in {"notes", "technical_specs", "category"}
        and value == MISSING_VALUE
    ]
    for item in spec_dict.get("technical_specs") or []:
        val = item.get("value") if isinstance(item, dict) else None
        key = item.get("key") if isinstance(item, dict) else None
        if key and (val is None or (isinstance(val, str) and val.strip().lower() in {"", "missing", "null", "none"})):
            missing.append(str(key))
    return missing


def get_active_spec(db: Session, project: Project) -> ProductSpec:
    spec = db.scalar(
        select(ProductSpec)
        .where(
            ProductSpec.project_id == project.id,
            ProductSpec.version == project.active_spec_version,
        )
    )
    if spec is None:
        spec = db.scalar(
            select(ProductSpec)
            .where(ProductSpec.project_id == project.id)
            .order_by(ProductSpec.version.desc())
        )
    if spec is None:
        raise ValueError(f"Project {project.id} has no ProductSpec.")
    return spec


def create_spec_version(
    db: Session,
    project: Project,
    *,
    spec_data: ProductSpecData,
    evidence: dict[str, Any],
    created_by: str,
    audit_summary: str,
) -> ProductSpec:
    """Persist a new ProductSpec version (`v1`, `v2`, ...) and deactivate prior ones."""
    existing_specs = list(
        db.scalars(
            select(ProductSpec)
            .where(ProductSpec.project_id == project.id)
            .order_by(ProductSpec.version.desc())
        ).all()
    )
    next_version = (existing_specs[0].version + 1) if existing_specs else 1
    for prev in existing_specs:
        prev.is_active = False

    spec_dict = spec_data.model_dump()
    missing_fields = _compute_missing_fields(spec_dict)

    new_spec = ProductSpec(
        project_id=project.id,
        version=next_version,
        is_active=True,
        spec_data=spec_dict,
        missing_fields=missing_fields,
        evidence=evidence,
        created_by=created_by,
    )
    db.add(new_spec)
    project.active_spec_version = next_version

    db.add(
        AuditEvent(
            project_id=project.id,
            event_type="spec_version_created",
            actor="buyer" if created_by == "buyer_edit" else "sarvam_ai",
            summary=audit_summary,
            payload={
                "version": next_version,
                "missing_fields": missing_fields,
                "created_by": created_by,
            },
        )
    )
    db.flush()
    return new_spec


def process_buyer_intake(
    db: Session,
    project: Project,
    *,
    raw_text: str | None = None,
    file_bytes: bytes | None = None,
    filename: str | None = None,
    modality: str = "text",
    source_language: str = "unknown",
) -> ProductSpec:
    """
    Convert multimodal buyer intake (text, voice, image, or PDF) into a
    structured, versioned `ProductSpec` using Sarvam AI services.
    """
    combined_parts: list[str] = []
    source_doc_name = filename or "buyer_intake_text"
    audio_ts: str | None = None

    if raw_text and raw_text.strip():
        combined_parts.append(raw_text.strip())

    if file_bytes and filename:
        stored_path = save_project_file(project.id, filename, file_bytes)
        lower_name = filename.lower()
        if modality == "voice" or lower_name.endswith((".wav", ".mp3", ".ogg", ".m4a", ".webm")):
            stt = transcribe_audio(
                file_bytes,
                filename,
                mode="codemix",
                language_code=source_language or "unknown",
            )
            translated = (
                translate_text(stt.transcript, source_language_code="auto", target_language_code="en-IN")
                if stt.transcript
                else None
            )
            english_text = translated.translated_text if translated else stt.transcript
            audio_ts = stt.segments[0].audio_timestamp if stt.segments else "00:00-00:30"
            combined_parts.append(english_text)
            db.add(
                Artifact(
                    project_id=project.id,
                    supplier_id=None,
                    artifact_type="buyer_voice",
                    filename=filename,
                    storage_path=stored_path,
                    source_language=stt.detected_language or "unknown",
                    raw_text=stt.transcript,
                    translated_text=english_text,
                    extracted_fields={},
                    evidence_refs={},
                    guardrail_status="safe",
                    guardrail_details={"source": "buyer_intake"},
                )
            )
        else:
            parsed_doc = parse_document_layout(file_bytes, filename, language="en-IN")
            combined_parts.append(parsed_doc.full_text)
            db.add(
                Artifact(
                    project_id=project.id,
                    supplier_id=None,
                    artifact_type="buyer_spec_pdf",
                    filename=filename,
                    storage_path=stored_path,
                    source_language="en-IN",
                    raw_text=parsed_doc.full_text,
                    translated_text=parsed_doc.full_text,
                    extracted_fields={},
                    evidence_refs={},
                    guardrail_status="safe",
                    guardrail_details={"source": "buyer_intake"},
                )
            )

    full_intake_text = "\n\n".join(p for p in combined_parts if p).strip()
    if not full_intake_text:
        raise ValueError("Buyer intake requires text, audio, image, or PDF input.")

    project.raw_intake_text = full_intake_text
    project.intake_modality = modality

    parsed = parse_buyer_intake(
        full_intake_text,
        document_name=source_doc_name,
        audio_timestamp=audio_ts,
    )
    evidence_dict = {k: v.model_dump() for k, v in parsed.evidence.items()}

    return create_spec_version(
        db,
        project,
        spec_data=parsed.spec_data,
        evidence=evidence_dict,
        created_by="buyer_intake",
        audit_summary=(
            f"Generated ProductSpec via sarvam-105b from {modality} intake; "
            f"{len(parsed.missing_fields)} missing field(s) flagged."
        ),
    )


def _flatten_extracted_fields(fields: dict[str, Any]) -> dict[str, Any]:
    flat: dict[str, Any] = {}
    for k, v in (fields or {}).items():
        if k == "technical_values" and isinstance(v, dict):
            for tk, tv in v.items():
                flat[tk] = tv
        elif k != "exclusions":
            flat[k] = v
    return flat


def _compute_revision_diff(
    previous_artifacts: list[Artifact],
    new_fields: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    prev_flat: dict[str, Any] = {}
    for prev in sorted(previous_artifacts, key=lambda a: a.created_at):
        prev_flat.update(_flatten_extracted_fields(prev.extracted_fields or {}))

    curr_flat = _flatten_extracted_fields(new_fields)
    diff: dict[str, dict[str, Any]] = {}
    for k, new_val in curr_flat.items():
        old_val = prev_flat.get(k, MISSING_VALUE)
        if old_val != MISSING_VALUE and new_val != MISSING_VALUE and old_val != new_val:
            diff[k] = {"from": old_val, "to": new_val}
    return diff


def ingest_supplier_artifact(
    db: Session,
    project: Project,
    *,
    supplier: Supplier,
    artifact_type: str,
    filename: str,
    file_bytes: bytes | None = None,
    text_body: str | None = None,
    mime_type: str | None = None,
    source_language: str = "unknown",
    is_revision: bool = False,
) -> Artifact:
    """
    Ingest a supplier PDF/image/voice/text artifact through Sarvam AI:
    1. Transcribe (`saaras:v4`) / Parse (`sarvam-vision-v1`) raw content.
    2. Run `sarvam-prism` prompt-injection guardrail BEFORE structured reasoning.
    3. Translate (`mayura:v1`) if non-English and extract structured terms with
       traceable evidence references (quarantining if flagged by Prism).
    """
    stored_path = (
        save_project_file(project.id, filename, file_bytes) if file_bytes else None
    )

    raw_text = (text_body or "").strip()
    translated_text: str | None = None
    extracted_fields: dict[str, Any] = {}
    evidence_refs: dict[str, Any] = {}
    audio_timestamp: str | None = None
    detected_lang = source_language

    try:
        active_spec = get_active_spec(db, project)
        technical_specs = list((active_spec.spec_data or {}).get("technical_specs") or [])
    except ValueError:
        technical_specs = []

    if artifact_type == "voice_note":
        if not file_bytes:
            raise ValueError("Voice note upload requires audio bytes.")
        stt = transcribe_audio(
            file_bytes,
            filename,
            mode="codemix",
            language_code=source_language or "unknown",
            technical_specs=technical_specs,
        )
        raw_text = stt.transcript
        detected_lang = stt.detected_language or source_language
        audio_timestamp = (
            f"{stt.segments[0].audio_timestamp}" if stt.segments else "00:00-00:30"
        )
        guardrail = inspect_untrusted_text(raw_text, source_label=filename)
        if guardrail.is_safe and raw_text:
            trans = translate_text(
                raw_text,
                source_language_code="auto",
                target_language_code="en-IN",
            )
            translated_text = trans.translated_text
            terms = extract_terms_from_text(
                translated_text,
                document_name=filename,
                audio_timestamp=audio_timestamp,
                technical_specs=technical_specs,
            )
            extracted_fields = terms.extracted_fields.model_dump()
            evidence_refs = {k: v.model_dump() for k, v in terms.evidence_refs.items()}
    elif artifact_type == "certificate":
        if not file_bytes:
            raise ValueError("Certificate upload requires a PDF or image file.")
        parsed_doc = parse_document_layout(file_bytes, filename, language="en-IN")
        raw_text = parsed_doc.full_text
        translated_text = raw_text
        detected_lang = "en-IN"
        guardrail = inspect_untrusted_text(raw_text, source_label=filename)
        if guardrail.is_safe:
            extraction = extract_certificate_from_document(
                file_bytes,
                filename,
                language="en-IN",
            )
            extracted_fields = extraction.extracted_fields
            evidence_refs = {k: v.model_dump() for k, v in extraction.evidence_refs.items()}
    elif artifact_type in {"quotation_pdf", "quotation_image"}:
        if not file_bytes:
            raise ValueError("Quotation document upload requires file bytes.")
        parsed_doc = parse_document_layout(file_bytes, filename, language="en-IN")
        raw_text = parsed_doc.full_text
        translated_text = raw_text
        detected_lang = "en-IN"
        guardrail = inspect_untrusted_text(raw_text, source_label=filename)
        if guardrail.is_safe:
            extraction = extract_quotation_from_document(
                file_bytes,
                filename,
                language="en-IN",
                technical_specs=technical_specs,
            )
            extracted_fields = extraction.extracted_fields
            evidence_refs = {k: v.model_dump() for k, v in extraction.evidence_refs.items()}
    else:
        # Supplier text message / email
        if not raw_text and file_bytes:
            raw_text = file_bytes.decode("utf-8", errors="replace").strip()
        if not raw_text:
            raise ValueError("Text artifact cannot be empty.")
        guardrail = inspect_untrusted_text(raw_text, source_label=filename)
        if guardrail.is_safe:
            trans = translate_text(
                raw_text,
                source_language_code="auto",
                target_language_code="en-IN",
            )
            translated_text = trans.translated_text
            detected_lang = trans.source_language_code
            terms = extract_terms_from_text(
                translated_text,
                document_name=filename,
                technical_specs=technical_specs,
            )
            extracted_fields = terms.extracted_fields.model_dump()
            evidence_refs = {k: v.model_dump() for k, v in terms.evidence_refs.items()}

    guardrail_status = "safe" if guardrail.is_safe else "flagged_injection"
    guardrail_details = guardrail.model_dump()

    try:
        current_spec_version = get_active_spec(db, project).version
    except ValueError:
        current_spec_version = project.active_spec_version

    artifact = Artifact(
        project_id=project.id,
        supplier_id=supplier.id,
        artifact_type=artifact_type,
        filename=filename,
        storage_path=stored_path,
        mime_type=mime_type,
        source_language=detected_lang,
        raw_text=raw_text,
        translated_text=translated_text,
        extracted_fields=extracted_fields if guardrail.is_safe else {},
        evidence_refs=evidence_refs if guardrail.is_safe else {},
        guardrail_status=guardrail_status,
        guardrail_details=guardrail_details,
        spec_version=current_spec_version,
        is_revision=is_revision,
        superseded_by_id=None,
    )
    db.add(artifact)
    db.flush()

    if artifact_type == "certificate" and guardrail.is_safe:
        profile = dict(supplier.credibility_profile or {})
        meta = supplier.profile_metadata or {}
        legal = dict(profile.get("legal_identity") or {})
        legal.setdefault("gstin", meta.get("gstin"))
        legal.setdefault("gstin_valid_checksum", False)
        legal.setdefault("iec_status", "unverified")
        legal.setdefault("entity_type", supplier.supplier_type)

        phys = dict(profile.get("physical_verification") or {})
        phys.setdefault("factory_audit_status", "pending_third_party")
        phys.setdefault("recommended_agencies", ["SGS", "Intertek", "QIMA"])

        cert_type = str(extracted_fields.get("cert_type") or MISSING_VALUE)
        cert_number = str(extracted_fields.get("cert_number") or MISSING_VALUE)
        issuer = str(extracted_fields.get("issuer") or MISSING_VALUE)
        entity_on_cert = str(extracted_fields.get("entity_name_on_cert") or MISSING_VALUE)
        expiry_date = str(extracted_fields.get("expiry_date") or MISSING_VALUE)

        is_expired = is_certificate_expired(expiry_date)
        entity_matches: bool | None = (
            None
            if entity_on_cert == MISSING_VALUE
            else certificate_entity_matches(entity_on_cert, supplier.name)
        )

        certs = [
            dict(c)
            for c in (profile.get("certifications") or [])
            if isinstance(c, dict)
        ]
        certs.append(
            {
                "cert_type": cert_type,
                "cert_number": None if cert_number == MISSING_VALUE else cert_number,
                "issuer": None if issuer == MISSING_VALUE else issuer,
                "entity_name_on_cert": None if entity_on_cert == MISSING_VALUE else entity_on_cert,
                "expiry_date": None if expiry_date == MISSING_VALUE else expiry_date,
                "is_expired": is_expired,
                "entity_name_matches_supplier": entity_matches,
                "source_artifact_id": str(artifact.id),
                "filename": filename,
                "verification_tier": "uploaded_artifact",
                "status": (
                    "expired"
                    if is_expired
                    else "entity_mismatch"
                    if entity_matches is False
                    else "valid"
                ),
            }
        )
        upper_cert_type = cert_type.upper()
        if "IEC" in upper_cert_type or "IMPORT EXPORT" in upper_cert_type:
            legal["iec_status"] = (
                "needs_review"
                if (is_expired or entity_matches is False)
                else "document_provided"
            )
            legal["iec_artifact_id"] = str(artifact.id)
        if "GST" in upper_cert_type:
            legal["gst_doc_status"] = (
                "needs_review"
                if (is_expired or entity_matches is False)
                else "document_provided"
            )
            legal["gst_doc_artifact_id"] = str(artifact.id)
            if cert_number != MISSING_VALUE and not legal.get("gstin"):
                legal["gstin"] = cert_number
        supplier.credibility_profile = {
            "legal_identity": legal,
            "expos_and_councils": list(profile.get("expos_and_councils") or []),
            "certifications": certs,
            "physical_verification": phys,
            "public_check_cached_at": profile.get("public_check_cached_at"),
            "public_check_provider": profile.get("public_check_provider"),
            "public_check_query": profile.get("public_check_query"),
            "public_check_notes": profile.get("public_check_notes"),
        }

    if is_revision and guardrail.is_safe and artifact_type != "certificate":
        prior_active = list(
            db.scalars(
                select(Artifact).where(
                    Artifact.project_id == project.id,
                    Artifact.supplier_id == supplier.id,
                    Artifact.id != artifact.id,
                    Artifact.guardrail_status == "safe",
                    Artifact.superseded_by_id.is_(None),
                )
            ).all()
        )
        if prior_active:
            revision_diff = _compute_revision_diff(prior_active, extracted_fields)
            for old_art in prior_active:
                old_art.superseded_by_id = artifact.id
            artifact.guardrail_details = {
                **guardrail_details,
                "revision_diff": revision_diff,
                "superseded_count": len(prior_active),
            }
            db.add(
                AuditEvent(
                    project_id=project.id,
                    supplier_id=supplier.id,
                    event_type="quote_revision_uploaded",
                    actor="buyer",
                    summary=(
                        f"Revised quote `{filename}` superseded {len(prior_active)} earlier "
                        f"upload(s) from {supplier.name}."
                    ),
                    payload={
                        "artifact_id": str(artifact.id),
                        "revision_diff": revision_diff,
                    },
                )
            )

    if guardrail.is_safe:
        index_artifact_chunks(db, artifact, supplier_name=supplier.name)

    db.add(
        AuditEvent(
            project_id=project.id,
            supplier_id=supplier.id,
            event_type=(
                "guardrail_triggered" if not guardrail.is_safe else "artifact_ingested"
            ),
            actor="sarvam_ai",
            summary=(
                f"QUARANTINED `{filename}` from {supplier.name}: sarvam-prism detected "
                f"prompt injection (p={guardrail.prompt_injection_probability:.2f})."
                if not guardrail.is_safe
                else f"Ingested `{filename}` ({artifact_type}) from {supplier.name} with "
                f"{len(evidence_refs)} cited field(s)."
            ),
            payload={
                "artifact_id": str(artifact.id),
                "artifact_type": artifact_type,
                "guardrail_status": guardrail_status,
                "prompt_injection_probability": guardrail.prompt_injection_probability,
            },
        )
    )
    db.flush()
    return artifact


def recompute_project_compliance(
    db: Session,
    project: Project,
) -> list[SupplierComplianceReport]:
    """
    Re-evaluate all suppliers with project artifacts deterministically against
    the active ProductSpec, persist Deviation rows, and return multi-axis reports.
    """
    spec = get_active_spec(db, project)
    suppliers = list(db.scalars(select(Supplier).order_by(Supplier.name)).all())
    artifacts = list(
        db.scalars(
            select(Artifact)
            .where(
                Artifact.project_id == project.id,
                Artifact.supplier_id.is_not(None),
            )
            .order_by(Artifact.created_at)
        ).all()
    )

    by_supplier: dict[UUID, list[dict[str, Any]]] = {}
    for art in artifacts:
        if art.supplier_id is None:
            continue
        by_supplier.setdefault(art.supplier_id, []).append(
            {
                "id": str(art.id),
                "filename": art.filename,
                "artifact_type": art.artifact_type,
                "raw_text": art.raw_text,
                "extracted_fields": art.extracted_fields,
                "evidence_refs": art.evidence_refs,
                "guardrail_status": art.guardrail_status,
                "guardrail_details": art.guardrail_details,
                "spec_version": art.spec_version,
                "is_revision": art.is_revision,
                "superseded_by_id": str(art.superseded_by_id) if art.superseded_by_id else None,
                "created_at": art.created_at.isoformat(),
            }
        )

    # Clear previous computed deviations for this project before inserting fresh ones.
    db.execute(delete(Deviation).where(Deviation.project_id == project.id))

    reports: list[SupplierComplianceReport] = []
    for supplier in suppliers:
        sup_artifacts = by_supplier.get(supplier.id, [])
        if not sup_artifacts:
            continue
        report = evaluate_supplier_compliance(
            supplier_id=str(supplier.id),
            supplier_name=supplier.name,
            supplier_type=supplier.supplier_type,
            spec_version=spec.version,
            spec_data=spec.spec_data,
            artifacts=sup_artifacts,
            credibility_profile=supplier.credibility_profile,
        )
        reports.append(report)

        for dev in report.deviations:
            db.add(
                Deviation(
                    project_id=project.id,
                    supplier_id=supplier.id,
                    spec_version=spec.version,
                    axis=dev.axis,
                    field_name=dev.field_name,
                    severity=dev.severity,
                    expected_value=dev.expected_value,
                    observed_value=dev.observed_value,
                    rule_code=dev.rule_code,
                    explanation=dev.explanation,
                    evidence=dev.evidence,
                    resolved=False,
                )
            )

    db.add(
        AuditEvent(
            project_id=project.id,
            event_type="compliance_evaluated",
            actor="system_deterministic",
            summary=(
                f"Evaluated {len(reports)} supplier(s) against ProductSpec v{spec.version}; "
                f"recorded {sum(len(r.deviations) for r in reports)} deterministic deviation(s)."
            ),
            payload={
                "spec_version": spec.version,
                "suppliers_evaluated": len(reports),
                "total_deviations": sum(len(r.deviations) for r in reports),
            },
        )
    )
    db.flush()
    return reports
