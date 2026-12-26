"""
Category-agnostic, pure-Python deterministic compliance, missing-field, and
cross-document contradiction engine.

Architectural boundary:
ALL arithmetic, threshold checks, Incoterm mismatch logic, missing-field audits,
and cross-document contradiction detection run here deterministically in Python —
NEVER inside an LLM prompt.

Supports:
1. Universal commercial checks (Unit Price, MOQ, Lead Time, Incoterm, Exclusions)
2. Dynamic `technical_specs[]` rules evaluated by `rule_type`:
   `numeric_min` | `numeric_max` | `numeric_tolerance` | `exact` | `boolean`
"""

from dataclasses import dataclass, field
import re
from typing import Any

from app.schemas.sourcing import MISSING_VALUE

UNIVERSAL_COMMERCIAL_FIELDS: tuple[str, ...] = (
    "unit_price_usd",
    "moq",
    "lead_time_days",
    "incoterm",
    "payment_terms",
)

UNIVERSAL_CONTRADICTION_FIELDS: tuple[str, ...] = (
    "unit_price_usd",
    "moq",
    "lead_time_days",
    "incoterm",
)

# Incoterms where main carriage / destination customs are NOT covered.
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
    technical_values: dict[str, Any]
    evidence_summary: dict[str, Any]
    contradictions_count: int
    guardrail_flags_count: int
    deviations: list[ComplianceDeviation] = field(default_factory=list)


def _is_missing(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip().lower() in {
        "",
        "missing",
        "null",
        "n/a",
        "none",
    }:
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


def _normalize_incoterm_code(raw: Any) -> str | None:
    if _is_missing(raw):
        return None
    upper = str(raw).strip().upper()
    for code in (
        "EXW",
        "FCA",
        "FAS",
        "FOB",
        "CFR",
        "CIF",
        "CPT",
        "CIP",
        "DAP",
        "DPU",
        "DDP",
    ):
        if re.search(rf"\b{code}\b", upper):
            return code
    return upper


def _exact_strings_match(expected: Any, observed: Any) -> bool:
    exp_tokens = re.findall(r"[a-z0-9]+", str(expected).lower())
    obs_tokens = set(re.findall(r"[a-z0-9]+", str(observed).lower()))
    if not exp_tokens:
        return True
    return all(tok in obs_tokens for tok in exp_tokens)


def _get_artifact_field(artifact: dict[str, Any], key: str) -> Any:
    fields = artifact.get("extracted_fields") or {}
    if key in fields and not _is_missing(fields[key]):
        return fields[key]
    tech_vals = fields.get("technical_values") or {}
    if isinstance(tech_vals, dict) and key in tech_vals:
        return tech_vals[key]
    return fields.get(key, MISSING_VALUE)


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
            "raw_snippet": f"{field_name}: {_get_artifact_field(artifact, field_name)}",
            "confidence": 0.5,
        }
    ]


def _values_contradict(rule_type: str | None, field_name: str, val_a: Any, val_b: Any) -> bool:
    if _is_missing(val_a) or _is_missing(val_b):
        return False
    if rule_type in {"numeric_min", "numeric_max", "numeric_tolerance"} or field_name in {
        "unit_price_usd",
        "moq",
        "lead_time_days",
    }:
        num_a = _to_float(val_a)
        num_b = _to_float(val_b)
        if num_a is not None and num_b is not None:
            return abs(num_a - num_b) > 1e-6
    if rule_type == "boolean":
        bool_a = _to_bool(val_a)
        bool_b = _to_bool(val_b)
        if bool_a is not None and bool_b is not None:
            return bool_a != bool_b
    if field_name == "incoterm":
        return _normalize_incoterm_code(val_a) != _normalize_incoterm_code(val_b)
    return str(val_a).strip().lower() != str(val_b).strip().lower()


def detect_cross_artifact_contradictions(
    safe_artifacts: list[dict[str, Any]],
    technical_specs: list[dict[str, Any]] | None = None,
) -> list[ComplianceDeviation]:
    """
    Detect contradictions across two or more safe artifacts from the SAME supplier
    across universal commercial fields AND dynamic `technical_specs[]` keys.
    """
    if len(safe_artifacts) < 2:
        return []

    check_fields: list[tuple[str, str | None]] = [
        (f, None) for f in UNIVERSAL_CONTRADICTION_FIELDS
    ]
    seen = set(UNIVERSAL_CONTRADICTION_FIELDS)
    for spec in technical_specs or []:
        key = str(spec.get("key", "")).strip()
        if key and key not in seen:
            check_fields.append((key, spec.get("rule_type")))
            seen.add(key)

    contradictions: list[ComplianceDeviation] = []
    ordered = sorted(safe_artifacts, key=lambda a: str(a.get("created_at", "")))

    for field_name, rule_type in check_fields:
        populated: list[tuple[dict[str, Any], Any]] = []
        for art in ordered:
            val = _get_artifact_field(art, field_name)
            if not _is_missing(val):
                populated.append((art, val))

        if len(populated) < 2:
            continue

        baseline_art, baseline_val = populated[0]
        for other_art, other_val in populated[1:]:
            if _values_contradict(rule_type, field_name, baseline_val, other_val):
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
                break

    return contradictions


def _merge_latest_fields(
    safe_artifacts: list[dict[str, Any]],
    technical_keys: list[str],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, list[dict[str, Any]]]]:
    """
    Merge universal commercial fields and dynamic technical spec values across
    a supplier's safe artifacts (latest non-missing artifact wins for display).
    """
    merged_comm: dict[str, Any] = {f: MISSING_VALUE for f in UNIVERSAL_COMMERCIAL_FIELDS}
    merged_comm["exclusions"] = []
    merged_tech: dict[str, Any] = {k: MISSING_VALUE for k in technical_keys}
    evidence_map: dict[str, list[dict[str, Any]]] = {}

    ordered = sorted(safe_artifacts, key=lambda a: str(a.get("created_at", "")))
    for art in ordered:
        for f in UNIVERSAL_COMMERCIAL_FIELDS:
            val = _get_artifact_field(art, f)
            if not _is_missing(val):
                merged_comm[f] = val
                evidence_map[f] = _collect_evidence(art, f)
        for k in technical_keys:
            val = _get_artifact_field(art, k)
            if not _is_missing(val):
                merged_tech[k] = val
                evidence_map[k] = _collect_evidence(art, k)

        exclusions = (art.get("extracted_fields") or {}).get("exclusions") or []
        if isinstance(exclusions, list):
            for item in exclusions:
                text = str(item).strip()
                if text and text not in merged_comm["exclusions"]:
                    merged_comm["exclusions"].append(text)
                    evidence_map.setdefault("exclusions", []).extend(
                        _collect_evidence(art, "exclusions")
                    )

    return merged_comm, merged_tech, evidence_map


def _evaluate_technical_item(
    item: dict[str, Any],
    obs_raw: Any,
    evidence: list[dict[str, Any]],
) -> tuple[ComplianceDeviation | None, bool]:
    """
    Evaluate one dynamic `TechnicalSpecItem` deterministically by `rule_type`.
    Returns `(deviation_or_none, is_missing_from_quote)`.
    """
    key = str(item.get("key", ""))
    label = str(item.get("label") or key)
    target_raw = item.get("value")
    unit = f" {item['unit']}" if item.get("unit") else ""
    rule_type = str(item.get("rule_type") or "exact")

    if _is_missing(target_raw):
        return None, False

    if _is_missing(obs_raw):
        return (
            ComplianceDeviation(
                axis="evidence_missing",
                field_name=key,
                severity="warning",
                expected_value=f"{target_raw}{unit}",
                observed_value=MISSING_VALUE,
                rule_code="MISSING_EVIDENCE",
                explanation=f"Supplier did not specify `{label}` across uploaded documents.",
                evidence=[],
            ),
            True,
        )

    if rule_type == "numeric_min":
        target_num = _to_float(target_raw)
        obs_num = _to_float(obs_raw)
        if target_num is not None and obs_num is not None and obs_num + 1e-6 < target_num:
            diff = target_num - obs_num
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="critical",
                    expected_value=f">= {target_num:g}{unit}",
                    observed_value=f"{obs_num:g}{unit}",
                    rule_code="SPEC_BELOW_MIN",
                    explanation=(
                        f"Quoted {label} ({obs_num:g}{unit}) is {diff:g}{unit} below "
                        f"minimum requirement ({target_num:g}{unit})."
                    ),
                    evidence=evidence,
                ),
                False,
            )

    elif rule_type == "numeric_max":
        target_num = _to_float(target_raw)
        obs_num = _to_float(obs_raw)
        if target_num is not None and obs_num is not None and obs_num - 1e-6 > target_num:
            diff = obs_num - target_num
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="critical",
                    expected_value=f"<= {target_num:g}{unit}",
                    observed_value=f"{obs_num:g}{unit}",
                    rule_code="SPEC_ABOVE_MAX",
                    explanation=(
                        f"Quoted {label} ({obs_num:g}{unit}) exceeds maximum limit "
                        f"({target_num:g}{unit}) by {diff:g}{unit}."
                    ),
                    evidence=evidence,
                ),
                False,
            )

    elif rule_type == "numeric_tolerance":
        target_num = _to_float(target_raw)
        obs_num = _to_float(obs_raw)
        tol = abs(float(item.get("tolerance") or 0.0))
        if target_num is not None and obs_num is not None:
            if obs_num + 1e-6 < target_num - tol:
                diff = target_num - obs_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="critical",
                        expected_value=f"{target_num:g}{unit} (tol ±{tol:g})",
                        observed_value=f"{obs_num:g}{unit}",
                        rule_code="SPEC_BELOW_TOLERANCE",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit}) is {diff:g}{unit} below "
                            f"buyer target ({target_num:g}{unit}, tol ±{tol:g})."
                        ),
                        evidence=evidence,
                    ),
                    False,
                )
            if obs_num - 1e-6 > target_num + tol:
                diff = obs_num - target_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="warning",
                        expected_value=f"{target_num:g}{unit} (tol ±{tol:g})",
                        observed_value=f"{obs_num:g}{unit}",
                        rule_code="SPEC_ABOVE_TOLERANCE",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit}) exceeds upper tolerance "
                            f"({target_num + tol:g}{unit}) by {diff - tol:g}{unit}."
                        ),
                        evidence=evidence,
                    ),
                    False,
                )

    elif rule_type == "boolean":
        target_bool = _to_bool(target_raw)
        obs_bool = _to_bool(obs_raw)
        if target_bool is not None and obs_bool is not None and target_bool != obs_bool:
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="critical",
                    expected_value="Included / Yes" if target_bool else "Not required",
                    observed_value="Included / Yes" if obs_bool else "Excluded / Extra",
                    rule_code="SPEC_BOOLEAN_MISMATCH",
                    explanation=(
                        f"Buyer requires `{label}` ({'Yes' if target_bool else 'No'}), "
                        f"but supplier quoted `{'Yes' if obs_bool else 'No'}`."
                    ),
                    evidence=evidence,
                ),
                False,
            )

    else:  # "exact"
        if not _exact_strings_match(target_raw, obs_raw):
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="critical",
                    expected_value=f"{target_raw}{unit}",
                    observed_value=f"{obs_raw}{unit}",
                    rule_code="SPEC_EXACT_MISMATCH",
                    explanation=(
                        f"Quoted {label} (`{obs_raw}`) does not match buyer "
                        f"specification (`{target_raw}`)."
                    ),
                    evidence=evidence,
                ),
                False,
            )

    return None, False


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
    Evaluate one supplier deterministically across:
    - Security guardrails (`sarvam-prism`)
    - Cross-document contradictions
    - Universal commercial checks (MOQ, Price, Lead Time, Incoterm, Exclusions)
    - Dynamic `technical_specs[]` rules
    - Explicit missing-evidence audit
    """
    deviations: list[ComplianceDeviation] = []
    technical_specs: list[dict[str, Any]] = list(
        spec_data.get("technical_specs") or []
    )
    technical_keys = [
        str(s.get("key", "")) for s in technical_specs if s.get("key")
    ]

    flagged_artifacts = [
        a
        for a in artifacts
        if a.get("guardrail_status") in {"flagged_injection", "flagged_risk"}
    ]
    safe_artifacts = [
        a
        for a in artifacts
        if a.get("guardrail_status") not in {"flagged_injection", "flagged_risk"}
    ]

    for flagged in flagged_artifacts:
        details = flagged.get("guardrail_details") or {}
        inj_prob = float(details.get("prompt_injection_probability", 0.0))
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
                    f"security screening (p={inj_prob:.2f}). Its claims are excluded."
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

    merged_comm, merged_tech, evidence_map = _merge_latest_fields(
        safe_artifacts, technical_keys
    )

    # 1. Cross-source contradictions across safe artifacts
    contradictions = detect_cross_artifact_contradictions(
        safe_artifacts, technical_specs
    )
    deviations.extend(contradictions)

    if not safe_artifacts:
        all_expected = list(UNIVERSAL_COMMERCIAL_FIELDS) + technical_keys
        return SupplierComplianceReport(
            supplier_id=supplier_id,
            supplier_name=supplier_name,
            supplier_type=supplier_type,
            spec_version=spec_version,
            technical_status="incomplete",
            commercial_summary={
                **{f: MISSING_VALUE for f in UNIVERSAL_COMMERCIAL_FIELDS},
                "exclusions": [],
                "commercial_issues": 0,
            },
            technical_values={k: MISSING_VALUE for k in technical_keys},
            evidence_summary={
                "artifact_count": len(artifacts),
                "safe_artifact_count": 0,
                "fields_verified_count": 0,
                "fields_missing_count": len(all_expected),
                "missing_field_names": all_expected,
            },
            contradictions_count=0,
            guardrail_flags_count=len(flagged_artifacts),
            deviations=deviations,
        )

    # 2. Dynamic technical_specs[] checks
    missing_field_names: list[str] = []
    for item in technical_specs:
        key = str(item.get("key", ""))
        if not key:
            continue
        dev, is_missing = _evaluate_technical_item(
            item, merged_tech.get(key, MISSING_VALUE), evidence_map.get(key, [])
        )
        if is_missing:
            missing_field_names.append(key)
        if dev is not None:
            deviations.append(dev)

    # 3. Universal commercial checks (MOQ, Price, Lead Time, Incoterm, Exclusions)
    if merged_comm["exclusions"]:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="exclusions",
                severity="warning",
                expected_value="All requested items included",
                observed_value="; ".join(merged_comm["exclusions"]),
                rule_code="EXCLUSION_COST_ALERT",
                explanation=(
                    "Supplier quotation lists explicit exclusions/extra charges: "
                    + "; ".join(merged_comm["exclusions"])
                ),
                evidence=evidence_map.get("exclusions", []),
            )
        )

    buyer_qty = _to_int(spec_data.get("quantity"))
    obs_moq = _to_int(merged_comm.get("moq"))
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
    obs_price = _to_float(merged_comm.get("unit_price_usd"))
    if target_price is not None and obs_price is not None and obs_price > target_price:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="unit_price_usd",
                severity="warning",
                expected_value=f"<= ${target_price:.2f}/unit",
                observed_value=f"${obs_price:.2f}/unit",
                rule_code="UNIT_PRICE_OVER_TARGET",
                explanation=(
                    f"Quoted unit price ${obs_price:.2f} exceeds target "
                    f"${target_price:.2f} by ${obs_price - target_price:.2f}/unit."
                ),
                evidence=evidence_map.get("unit_price_usd", []),
            )
        )

    max_lead = _to_int(spec_data.get("max_lead_time_days"))
    obs_lead = _to_int(merged_comm.get("lead_time_days"))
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
    obs_incoterm_raw = merged_comm.get("incoterm")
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
                    f"Quote uses origin-only Incoterm `{obs_incoterm_raw}` — freight "
                    f"and customs to `{destination}` are NOT included."
                ),
                evidence=evidence_map.get("incoterm", []),
            )
        )

    # 4. Universal missing-evidence audit
    for field_name in UNIVERSAL_COMMERCIAL_FIELDS:
        if _is_missing(merged_comm.get(field_name)):
            missing_field_names.append(field_name)
            severity = "info" if field_name == "payment_terms" else "warning"
            deviations.append(
                ComplianceDeviation(
                    axis="evidence_missing",
                    field_name=field_name,
                    severity=severity,
                    expected_value=str(
                        spec_data.get(field_name, "specified_by_supplier")
                    ),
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
    populated_tech_keys = [
        str(s.get("key"))
        for s in technical_specs
        if s.get("key") and not _is_missing(s.get("value"))
    ]
    missing_tech_in_quote = [k for k in populated_tech_keys if k in missing_field_names]

    if any(d.severity == "critical" for d in tech_issues):
        technical_status = "non_compliant"
    elif missing_tech_in_quote:
        technical_status = "incomplete"
    else:
        technical_status = "compliant"

    total_expected = len(UNIVERSAL_COMMERCIAL_FIELDS) + len(populated_tech_keys)
    return SupplierComplianceReport(
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        supplier_type=supplier_type,
        spec_version=spec_version,
        technical_status=technical_status,
        commercial_summary={
            **merged_comm,
            "commercial_issues": len(comm_issues),
        },
        technical_values=merged_tech,
        evidence_summary={
            "artifact_count": len(artifacts),
            "safe_artifact_count": len(safe_artifacts),
            "fields_verified_count": max(0, total_expected - len(missing_field_names)),
            "fields_missing_count": len(missing_field_names),
            "missing_field_names": missing_field_names,
        },
        contradictions_count=len(contradictions),
        guardrail_flags_count=len(flagged_artifacts),
        deviations=deviations,
    )
