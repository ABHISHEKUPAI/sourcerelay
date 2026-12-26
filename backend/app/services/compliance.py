"""
Pure-Python deterministic compliance, missing-field, and contradiction engine.

Architectural boundary:
ALL arithmetic, threshold checks, Incoterm mismatch logic, missing-field audits,
and cross-document contradiction detection run here deterministically in Python —
NEVER inside an LLM prompt. Every deviation retains explicit `EvidenceReference`
citations pointing back to exact source documents, pages, or audio timestamps.
"""

from dataclasses import dataclass, field
import re
from typing import Any

from app.schemas.sourcing import MISSING_VALUE

CORE_QUOTE_FIELDS: tuple[str, ...] = (
    "unit_price_usd",
    "gsm",
    "cotton_pct",
    "moq",
    "lead_time_days",
    "incoterm",
    "payment_terms",
    "custom_neck_labels_included",
)

CONTRADICTION_CHECK_FIELDS: tuple[str, ...] = (
    "unit_price_usd",
    "gsm",
    "cotton_pct",
    "moq",
    "lead_time_days",
    "incoterm",
    "custom_neck_labels_included",
)

# Incoterms where main carriage / UK import customs are NOT covered to London.
ORIGIN_ONLY_INCOTERMS: set[str] = {"EXW", "FCA", "FAS", "FOB"}


@dataclass
class ComplianceDeviation:
    axis: str  # technical | commercial | evidence_missing | contradiction | security_guardrail
    field_name: str
    severity: str  # critical | warning | info
    expected_value: str
    observed_value: str
    rule_code: str
    explanation: str
    evidence: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class SupplierComplianceReport:
    supplier_id: str
    supplier_name: str
    supplier_type: str
    spec_version: int
    technical_status: str  # compliant | non_compliant | incomplete
    commercial_summary: dict[str, Any]
    evidence_summary: dict[str, Any]
    contradictions_count: int
    guardrail_flags_count: int
    deviations: list[ComplianceDeviation] = field(default_factory=list)


def _is_missing(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip().lower() in {"", "missing", "null", "n/a", "none"}:
        return True
    return False


def _to_float(value: Any) -> float | None:
    if _is_missing(value) or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    match = re.search(r"-?\d+(?:\.\d+)?", str(value).replace(",", ""))
    return float(match.group(0)) if match else None


def _to_int(value: Any) -> int | None:
    num = _to_float(value)
    return int(round(num)) if num is not None else None


def _to_bool(value: Any) -> bool | None:
    if _is_missing(value):
        return None
    if isinstance(value, bool):
        return value
    lowered = str(value).strip().lower()
    if lowered in {"true", "yes", "included", "1"}:
        return True
    if lowered in {"false", "no", "excluded", "extra", "0"}:
        return False
    return None


def _parse_gsm_tolerance(raw_tolerance: Any) -> float:
    """Parse tolerance strings like '+/- 5 GSM' or '5' into a symmetric float; default 0."""
    if _is_missing(raw_tolerance):
        return 0.0
    parsed = _to_float(raw_tolerance)
    return abs(parsed) if parsed is not None else 0.0


def _normalize_incoterm_code(raw: Any) -> str | None:
    if _is_missing(raw):
        return None
    upper = str(raw).strip().upper()
    for code in ("EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"):
        if re.search(rf"\b{code}\b", upper):
            return code
    return upper


def _collect_evidence(artifact: dict[str, Any], field_name: str) -> list[dict[str, Any]]:
    refs = artifact.get("evidence_refs") or {}
    if isinstance(refs, dict) and field_name in refs and isinstance(refs[field_name], dict):
        return [refs[field_name]]
    return [
        {
            "document_name": artifact.get("filename", "unknown_artifact"),
            "page": None,
            "audio_timestamp": None,
            "bbox": None,
            "raw_snippet": f"{field_name}: {(artifact.get('extracted_fields') or {}).get(field_name, MISSING_VALUE)}",
            "confidence": 0.5,
        }
    ]


def _values_contradict(field_name: str, val_a: Any, val_b: Any) -> bool:
    if _is_missing(val_a) or _is_missing(val_b):
        return False
    if field_name in {"unit_price_usd", "gsm", "cotton_pct", "moq", "lead_time_days"}:
        num_a = _to_float(val_a)
        num_b = _to_float(val_b)
        if num_a is not None and num_b is not None:
            return abs(num_a - num_b) > 1e-6
    if field_name == "custom_neck_labels_included":
        bool_a = _to_bool(val_a)
        bool_b = _to_bool(val_b)
        if bool_a is not None and bool_b is not None:
            return bool_a != bool_b
    if field_name == "incoterm":
        code_a = _normalize_incoterm_code(val_a)
        code_b = _normalize_incoterm_code(val_b)
        return code_a != code_b
    return str(val_a).strip().lower() != str(val_b).strip().lower()


def detect_cross_artifact_contradictions(
    safe_artifacts: list[dict[str, Any]],
) -> list[ComplianceDeviation]:
    """
    Detect contradictions across two or more safe artifacts from the SAME supplier
    (e.g., quotation PDF vs. Hindi voice note).
    """
    if len(safe_artifacts) < 2:
        return []

    contradictions: list[ComplianceDeviation] = []
    # Sort chronologically so earlier vs. later artifact ordering is deterministic.
    ordered = sorted(safe_artifacts, key=lambda a: str(a.get("created_at", "")))

    for field_name in CONTRADICTION_CHECK_FIELDS:
        populated: list[tuple[dict[str, Any], Any]] = []
        for art in ordered:
            val = (art.get("extracted_fields") or {}).get(field_name, MISSING_VALUE)
            if not _is_missing(val):
                populated.append((art, val))

        if len(populated) < 2:
            continue

        baseline_art, baseline_val = populated[0]
        for other_art, other_val in populated[1:]:
            if _values_contradict(field_name, baseline_val, other_val):
                ev_list = _collect_evidence(baseline_art, field_name) + _collect_evidence(
                    other_art, field_name
                )
                contradictions.append(
                    ComplianceDeviation(
                        axis="contradiction",
                        field_name=field_name,
                        severity="critical",
                        expected_value=f"{baseline_art.get('filename', 'doc1')}: {baseline_val}",
                        observed_value=f"{other_art.get('filename', 'doc2')}: {other_val}",
                        rule_code="CROSS_SOURCE_CONTRADICTION",
                        explanation=(
                            f"Cross-source contradiction on `{field_name}`: "
                            f"{baseline_art.get('filename', 'source 1')} states `{baseline_val}`, "
                            f"whereas {other_art.get('filename', 'source 2')} states `{other_val}`."
                        ),
                        evidence=ev_list,
                    )
                )
                break  # One consolidated contradiction per field per supplier

    return contradictions


def _merge_latest_fields(
    safe_artifacts: list[dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]]]:
    """
    Merge non-missing fields across a supplier's safe artifacts (latest artifact wins
    for summary display, while contradictions preserve all conflicting evidence).
    """
    merged: dict[str, Any] = {f: MISSING_VALUE for f in CORE_QUOTE_FIELDS}
    merged["exclusions"] = []
    evidence_map: dict[str, list[dict[str, Any]]] = {}

    ordered = sorted(safe_artifacts, key=lambda a: str(a.get("created_at", "")))
    for art in ordered:
        fields = art.get("extracted_fields") or {}
        for f in CORE_QUOTE_FIELDS:
            val = fields.get(f, MISSING_VALUE)
            if not _is_missing(val):
                merged[f] = val
                evidence_map[f] = _collect_evidence(art, f)
        exclusions = fields.get("exclusions") or []
        if isinstance(exclusions, list):
            for item in exclusions:
                text = str(item).strip()
                if text and text not in merged["exclusions"]:
                    merged["exclusions"].append(text)
                    evidence_map.setdefault("exclusions", []).extend(
                        _collect_evidence(art, "exclusions")
                    )

    return merged, evidence_map


def evaluate_supplier_compliance(
    *,
    supplier_id: str,
    supplier_name: str,
    supplier_type: str,
    spec_version: int,
    spec_data: dict[str, Any],
    artifacts: list[dict[str, Any]],
) -> SupplierComplianceReport:
    """
    Run deterministic technical, commercial, missing-evidence, guardrail, and
    cross-document contradiction checks for one supplier against `ProductSpec`.
    """
    deviations: list[ComplianceDeviation] = []

    flagged_artifacts = [
        a for a in artifacts if a.get("guardrail_status") in {"flagged_injection", "flagged_risk"}
    ]
    safe_artifacts = [
        a for a in artifacts if a.get("guardrail_status") not in {"flagged_injection", "flagged_risk"}
    ]

    for flagged in flagged_artifacts:
        details = flagged.get("guardrail_details") or {}
        inj_prob = details.get("prompt_injection_probability", 0.0)
        deviations.append(
            ComplianceDeviation(
                axis="security_guardrail",
                field_name="document_integrity",
                severity="critical",
                expected_value="clean_commercial_document",
                observed_value=f"{flagged.get('guardrail_status')} (inj_p={inj_prob:.2f})",
                rule_code="PROMPT_INJECTION_QUARANTINED",
                explanation=(
                    f"Artifact `{flagged.get('filename', 'unknown')}` was quarantined by "
                    f"sarvam-prism ({flagged.get('guardrail_status')}, p={inj_prob:.2f}). "
                    "Its extracted claims are excluded from compliance calculations."
                ),
                evidence=[
                    {
                        "document_name": flagged.get("filename", "unknown"),
                        "page": 1,
                        "audio_timestamp": None,
                        "bbox": None,
                        "raw_snippet": str(flagged.get("raw_text") or "")[:240],
                        "confidence": float(details.get("risk_confidence", 0.9)),
                    }
                ],
            )
        )

    merged, evidence_map = _merge_latest_fields(safe_artifacts)

    # 1. Cross-source contradictions across safe artifacts
    contradictions = detect_cross_artifact_contradictions(safe_artifacts)
    deviations.extend(contradictions)

    # If no safe artifacts exist yet, report missing evidence cleanly and return.
    if not safe_artifacts:
        return SupplierComplianceReport(
            supplier_id=supplier_id,
            supplier_name=supplier_name,
            supplier_type=supplier_type,
            spec_version=spec_version,
            technical_status="incomplete",
            commercial_summary={
                "unit_price_usd": MISSING_VALUE,
                "moq": MISSING_VALUE,
                "lead_time_days": MISSING_VALUE,
                "incoterm": MISSING_VALUE,
                "payment_terms": MISSING_VALUE,
                "exclusions": [],
                "commercial_issues": 0,
            },
            evidence_summary={
                "artifact_count": len(artifacts),
                "safe_artifact_count": 0,
                "fields_verified_count": 0,
                "fields_missing_count": len(CORE_QUOTE_FIELDS),
                "missing_field_names": list(CORE_QUOTE_FIELDS),
            },
            contradictions_count=0,
            guardrail_flags_count=len(flagged_artifacts),
            deviations=deviations,
        )

    # 2. Technical Checks (GSM, Cotton %, Custom Neck Labels, Exclusions)
    target_gsm = _to_int(spec_data.get("target_gsm"))
    gsm_tolerance = _parse_gsm_tolerance(spec_data.get("gsm_tolerance"))
    obs_gsm = _to_int(merged.get("gsm"))
    if target_gsm is not None and obs_gsm is not None:
        if obs_gsm < target_gsm - gsm_tolerance:
            diff = target_gsm - obs_gsm
            deviations.append(
                ComplianceDeviation(
                    axis="technical",
                    field_name="gsm",
                    severity="critical",
                    expected_value=f"{target_gsm} GSM (tol ±{gsm_tolerance:g})",
                    observed_value=f"{obs_gsm} GSM",
                    rule_code="GSM_BELOW_TARGET",
                    explanation=(
                        f"Quoted fabric weight {obs_gsm} GSM is {diff} GSM below "
                        f"buyer requirement ({target_gsm} GSM)."
                    ),
                    evidence=evidence_map.get("gsm", []),
                )
            )
        elif obs_gsm > target_gsm + gsm_tolerance and gsm_tolerance > 0:
            deviations.append(
                ComplianceDeviation(
                    axis="technical",
                    field_name="gsm",
                    severity="warning",
                    expected_value=f"{target_gsm} GSM (tol ±{gsm_tolerance:g})",
                    observed_value=f"{obs_gsm} GSM",
                    rule_code="GSM_ABOVE_TOLERANCE",
                    explanation=(
                        f"Quoted fabric weight {obs_gsm} GSM exceeds upper tolerance "
                        f"of {target_gsm + gsm_tolerance:g} GSM."
                    ),
                    evidence=evidence_map.get("gsm", []),
                )
            )

    target_cotton = _to_float(spec_data.get("cotton_pct"))
    obs_cotton = _to_float(merged.get("cotton_pct"))
    if target_cotton is not None and obs_cotton is not None:
        if obs_cotton + 1e-6 < target_cotton:
            diff_pct = target_cotton - obs_cotton
            deviations.append(
                ComplianceDeviation(
                    axis="technical",
                    field_name="cotton_pct",
                    severity="critical",
                    expected_value=f"{target_cotton:g}% cotton",
                    observed_value=f"{obs_cotton:g}% cotton",
                    rule_code="COTTON_PCT_MISMATCH",
                    explanation=(
                        f"Quoted cotton composition {obs_cotton:g}% is {diff_pct:g}% "
                        f"below buyer specification ({target_cotton:g}%)."
                    ),
                    evidence=evidence_map.get("cotton_pct", []),
                )
            )

    req_labels = _to_bool(spec_data.get("custom_neck_labels_included"))
    obs_labels = _to_bool(merged.get("custom_neck_labels_included"))
    if req_labels is True and obs_labels is False:
        deviations.append(
            ComplianceDeviation(
                axis="technical",
                field_name="custom_neck_labels_included",
                severity="critical",
                expected_value="Included in unit price",
                observed_value="Excluded / Billed extra",
                rule_code="NECK_LABELS_EXCLUDED",
                explanation=(
                    "Buyer requires custom neck labels included, but supplier "
                    "quoted them as excluded or billed extra."
                ),
                evidence=evidence_map.get("custom_neck_labels_included", []),
            )
        )

    if merged["exclusions"]:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="exclusions",
                severity="warning",
                expected_value="All requested items included",
                observed_value="; ".join(merged["exclusions"]),
                rule_code="EXCLUSION_COST_ALERT",
                explanation=(
                    "Supplier quotation lists explicit exclusions/extra charges: "
                    + "; ".join(merged["exclusions"])
                ),
                evidence=evidence_map.get("exclusions", []),
            )
        )

    # 3. Commercial Checks (MOQ, Unit Price, Lead Time, Incoterm / Destination)
    buyer_qty = _to_int(spec_data.get("quantity"))
    obs_moq = _to_int(merged.get("moq"))
    if buyer_qty is not None and obs_moq is not None and obs_moq > buyer_qty:
        delta = obs_moq - buyer_qty
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="moq",
                severity="warning",
                expected_value=f"<= {buyer_qty} pcs",
                observed_value=f"{obs_moq} pcs",
                rule_code="MOQ_EXCEEDS_BUYER_QTY",
                explanation=(
                    f"Supplier MOQ ({obs_moq} pcs) exceeds buyer order quantity "
                    f"({buyer_qty} pcs) by {delta} units."
                ),
                evidence=evidence_map.get("moq", []),
            )
        )

    target_price = _to_float(spec_data.get("target_unit_price_usd"))
    obs_price = _to_float(merged.get("unit_price_usd"))
    if target_price is not None and obs_price is not None and obs_price > target_price:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="unit_price_usd",
                severity="warning",
                expected_value=f"<= ${target_price:.2f}/pc",
                observed_value=f"${obs_price:.2f}/pc",
                rule_code="UNIT_PRICE_OVER_TARGET",
                explanation=(
                    f"Quoted unit price ${obs_price:.2f} exceeds target "
                    f"${target_price:.2f} by ${obs_price - target_price:.2f}/pc."
                ),
                evidence=evidence_map.get("unit_price_usd", []),
            )
        )

    max_lead = _to_int(spec_data.get("max_lead_time_days"))
    obs_lead = _to_int(merged.get("lead_time_days"))
    if max_lead is not None and obs_lead is not None and obs_lead > max_lead:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="lead_time_days",
                severity="warning",
                expected_value=f"<= {max_lead} days",
                observed_value=f"{obs_lead} days",
                rule_code="LEAD_TIME_EXCEEDS_MAX",
                explanation=(
                    f"Quoted lead time ({obs_lead} days) exceeds target "
                    f"({max_lead} days) by {obs_lead - max_lead} days."
                ),
                evidence=evidence_map.get("lead_time_days", []),
            )
        )

    buyer_incoterm = _normalize_incoterm_code(spec_data.get("incoterm"))
    obs_incoterm_raw = merged.get("incoterm")
    obs_incoterm = _normalize_incoterm_code(obs_incoterm_raw)
    destination = str(spec_data.get("destination") or "")
    if buyer_incoterm and obs_incoterm and buyer_incoterm != obs_incoterm:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="incoterm",
                severity="warning",
                expected_value=buyer_incoterm,
                observed_value=str(obs_incoterm_raw),
                rule_code="INCOTERM_MISMATCH",
                explanation=(
                    f"Supplier quoted `{obs_incoterm_raw}` instead of buyer's "
                    f"requested `{buyer_incoterm}`."
                ),
                evidence=evidence_map.get("incoterm", []),
            )
        )
    elif (
        not buyer_incoterm
        and obs_incoterm in ORIGIN_ONLY_INCOTERMS
        and not _is_missing(destination)
    ):
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="incoterm",
                severity="warning",
                expected_value=f"Delivered to {destination} (CIF/DDP)",
                observed_value=str(obs_incoterm_raw),
                rule_code="INCOTERM_DELIVERY_GAP",
                explanation=(
                    f"Quote uses origin-only Incoterm `{obs_incoterm_raw}` — ocean/air "
                    f"freight and UK customs to `{destination}` are NOT included."
                ),
                evidence=evidence_map.get("incoterm", []),
            )
        )

    # 4. Explicit Missing-Evidence Audit (never hide unquoted fields)
    missing_field_names: list[str] = []
    for field_name in CORE_QUOTE_FIELDS:
        if _is_missing(merged.get(field_name)):
            missing_field_names.append(field_name)
            severity = "info" if field_name == "payment_terms" else "warning"
            deviations.append(
                ComplianceDeviation(
                    axis="evidence_missing",
                    field_name=field_name,
                    severity=severity,
                    expected_value=str(spec_data.get(field_name, "specified_by_supplier")),
                    observed_value=MISSING_VALUE,
                    rule_code="MISSING_EVIDENCE",
                    explanation=(
                        f"Supplier did not provide verified evidence for `{field_name}` "
                        "across uploaded documents or voice transcripts."
                    ),
                    evidence=[],
                )
            )

    tech_issues = [d for d in deviations if d.axis == "technical"]
    comm_issues = [d for d in deviations if d.axis == "commercial"]
    if any(d.severity == "critical" for d in tech_issues):
        technical_status = "non_compliant"
    elif any(f in missing_field_names for f in ("gsm", "cotton_pct", "custom_neck_labels_included")):
        technical_status = "incomplete"
    else:
        technical_status = "compliant"

    return SupplierComplianceReport(
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        supplier_type=supplier_type,
        spec_version=spec_version,
        technical_status=technical_status,
        commercial_summary={
            "unit_price_usd": merged["unit_price_usd"],
            "moq": merged["moq"],
            "lead_time_days": merged["lead_time_days"],
            "incoterm": merged["incoterm"],
            "payment_terms": merged["payment_terms"],
            "exclusions": merged["exclusions"],
            "commercial_issues": len(comm_issues),
        },
        evidence_summary={
            "artifact_count": len(artifacts),
            "safe_artifact_count": len(safe_artifacts),
            "fields_verified_count": len(CORE_QUOTE_FIELDS) - len(missing_field_names),
            "fields_missing_count": len(missing_field_names),
            "missing_field_names": missing_field_names,
        },
        contradictions_count=len(contradictions),
        guardrail_flags_count=len(flagged_artifacts),
        deviations=deviations,
    )
