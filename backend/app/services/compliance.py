"""
Category-agnostic, pure-Python deterministic compliance, missing-field,
currency/unit validation, and cross-document contradiction engine.

Architectural boundary:
ALL arithmetic, FX conversions, unit compatibility checks, threshold rules,
missing-field audits, and contradiction detection run deterministically in Python —
NEVER inside an LLM prompt.

Strict Overall Status Rules:
- `compliant`: 0 critical deviations, 0 contradictions, 0 prompt injections,
  0 missing mandatory specs, and 0 unverified units/currencies.
- `insufficient_data`: 0 critical deviations/contradictions/injections, but
  mandatory specs are missing, extraction is empty, or unit/currency is unverified.
- `non_compliant`: >= 1 critical deviation, contradiction, or quarantined injection.
"""

import calendar
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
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

ORIGIN_ONLY_INCOTERMS: set[str] = {"EXW", "FCA", "FAS", "FOB"}

# Configurable approximate FX conversion rates to USD (clearly marked as estimated).
DEFAULT_FX_TO_USD: dict[str, float] = {
    "USD": 1.0,
    "INR": 0.0119,
    "EUR": 1.08,
    "GBP": 1.27,
}

CURRENCY_ALIASES: dict[str, str] = {
    "$": "USD",
    "US$": "USD",
    "USD": "USD",
    "DOLLAR": "USD",
    "DOLLARS": "USD",
    "₹": "INR",
    "RS": "INR",
    "INR": "INR",
    "RUPEE": "INR",
    "RUPEES": "INR",
    "€": "EUR",
    "EUR": "EUR",
    "EURO": "EUR",
    "£": "GBP",
    "GBP": "GBP",
    "POUND": "GBP",
}

UNIT_ALIASES: dict[str, str] = {
    "gsm": "gsm",
    "g/m2": "gsm",
    "pcs": "pcs",
    "pc": "pcs",
    "piece": "pcs",
    "pieces": "pcs",
    "units": "pcs",
    "unit": "pcs",
    "%": "%",
    "pct": "%",
    "percent": "%",
    "mm": "mm",
    "millimeter": "mm",
    "millimeters": "mm",
    "cm": "cm",
    "ect": "ect",
    "days": "days",
    "day": "days",
}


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
    technical_status: str  # compliant | insufficient_data | non_compliant
    commercial_summary: dict[str, Any]
    technical_values: dict[str, Any]
    evidence_summary: dict[str, Any]
    contradictions_count: int
    guardrail_flags_count: int
    quoted_spec_versions: list[int] = field(default_factory=list)
    is_stale_spec: bool = False
    critical_count: int = 0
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


def _normalize_unit(raw_unit: str | None) -> str | None:
    if not raw_unit or not raw_unit.strip():
        return None
    cleaned = raw_unit.strip().lower()
    return UNIT_ALIASES.get(cleaned, cleaned)


def _extract_numeric_and_check_unit(
    obs_raw: Any,
    expected_unit: str | None,
) -> tuple[float | None, str | None]:
    """
    Parse a numeric observation while catching incompatible or missing units.
    Returns `(numeric_value, unit_error_reason_or_none)`.
    """
    if isinstance(obs_raw, (int, float)) and not isinstance(obs_raw, bool):
        return float(obs_raw), None

    text = str(obs_raw).strip()
    num_match = re.search(r"-?\d+(?:\.\d+)?", text.replace(",", ""))
    if not num_match:
        return None, f"Non-numeric value `{text}` cannot be verified against numeric spec."

    num = float(num_match.group(0))
    remainder = (
        text[: num_match.start()] + " " + text[num_match.end() :]
    ).strip()

    if remainder:
        # Extract alphabetical/% unit tokens from remainder
        unit_tokens = re.findall(r"[a-zA-Z/%]+", remainder)
        if unit_tokens and expected_unit:
            norm_expected = _normalize_unit(expected_unit)
            norm_found = [_normalize_unit(tok) for tok in unit_tokens]
            if norm_expected and norm_expected not in norm_found:
                return (
                    None,
                    f"Unit mismatch: observed `{remainder}` instead of expected `{expected_unit}`.",
                )

    return num, None


def _normalize_currency(raw_currency: Any) -> str | None:
    if _is_missing(raw_currency):
        return None
    token = str(raw_currency).strip().upper()
    return CURRENCY_ALIASES.get(token, token)


def _resolve_price_to_usd(
    raw_price: Any,
    raw_currency: Any,
    fx_rates: dict[str, float] | None = None,
) -> tuple[float | None, str | None, str | None]:
    """
    Deterministically convert a quoted price to USD using configured FX rates.
    Returns `(usd_price, fx_note_or_none, error_reason_or_none)`.
    """
    if _is_missing(raw_price):
        return None, None, None

    if isinstance(raw_price, str):
        # Check for inline currency symbol/code inside string price (e.g. "INR 350")
        if _is_missing(raw_currency):
            for sym, code in CURRENCY_ALIASES.items():
                if sym in raw_price.upper():
                    raw_currency = code
                    break

    num = _to_float(raw_price)
    if num is None:
        return None, None, f"Ambiguous non-numeric unit price `{raw_price}`."

    rates = fx_rates or DEFAULT_FX_TO_USD
    curr = _normalize_currency(raw_currency)
    if curr is None or curr == "USD":
        return num, None, None

    if curr in rates:
        converted = round(num * rates[curr], 4)
        note = f"Estimated FX conversion ({num:g} {curr} → ${converted:.2f} USD)"
        return converted, note, None

    return (
        None,
        None,
        f"Unsupported or unverified currency `{curr}` on unit price `{raw_price}`.",
    )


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
    Detect contradictions across two or more ACTIVE (non-superseded) safe
    artifacts from the SAME supplier.
    """
    active = [a for a in safe_artifacts if not a.get("superseded_by_id")]
    if len(active) < 2:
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
    ordered = sorted(active, key=lambda a: str(a.get("created_at", "")))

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
    active_safe_artifacts: list[dict[str, Any]],
    technical_keys: list[str],
) -> tuple[dict[str, Any], dict[str, Any], dict[str, list[dict[str, Any]]]]:
    """
    Merge universal commercial fields and dynamic technical spec values across
    non-superseded safe artifacts (latest non-missing artifact wins).
    """
    merged_comm: dict[str, Any] = {f: MISSING_VALUE for f in UNIVERSAL_COMMERCIAL_FIELDS}
    merged_comm["currency"] = MISSING_VALUE
    merged_comm["exclusions"] = []
    merged_tech: dict[str, Any] = {k: MISSING_VALUE for k in technical_keys}
    evidence_map: dict[str, list[dict[str, Any]]] = {}

    ordered = sorted(active_safe_artifacts, key=lambda a: str(a.get("created_at", "")))
    for art in ordered:
        for f in (*UNIVERSAL_COMMERCIAL_FIELDS, "currency"):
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
) -> tuple[ComplianceDeviation | None, bool, bool]:
    """
    Evaluate one dynamic `TechnicalSpecItem` deterministically by `rule_type`.
    Returns `(deviation_or_none, is_missing_from_quote, is_unit_unverified)`.
    """
    key = str(item.get("key", ""))
    label = str(item.get("label") or key)
    target_raw = item.get("value")
    expected_unit = item.get("unit")
    unit_suffix = f" {expected_unit}" if expected_unit else ""
    rule_type = str(item.get("rule_type") or "exact")

    if _is_missing(target_raw):
        return None, False, False

    if _is_missing(obs_raw):
        return (
            ComplianceDeviation(
                axis="evidence_missing",
                field_name=key,
                severity="warning",
                expected_value=f"{target_raw}{unit_suffix}",
                observed_value=MISSING_VALUE,
                rule_code="MISSING_EVIDENCE",
                explanation=f"Supplier did not specify `{label}` across uploaded documents.",
                evidence=[],
            ),
            True,
            False,
        )

    if rule_type in {"numeric_min", "numeric_max", "numeric_tolerance"}:
        target_num = _to_float(target_raw)
        obs_num, unit_err = _extract_numeric_and_check_unit(obs_raw, expected_unit)
        if unit_err is not None or obs_num is None:
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="warning",
                    expected_value=f"{target_raw}{unit_suffix}",
                    observed_value=str(obs_raw),
                    rule_code="UNIT_OR_CURRENCY_UNVERIFIED",
                    explanation=unit_err or f"Unable to verify unit for `{label}`.",
                    evidence=evidence,
                ),
                False,
                True,
            )

        if rule_type == "numeric_min" and target_num is not None:
            if obs_num + 1e-6 < target_num:
                diff = target_num - obs_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="critical",
                        expected_value=f">= {target_num:g}{unit_suffix}",
                        observed_value=f"{obs_num:g}{unit_suffix}",
                        rule_code="SPEC_BELOW_MIN",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit_suffix}) is {diff:g}{unit_suffix} "
                            f"below minimum requirement ({target_num:g}{unit_suffix})."
                        ),
                        evidence=evidence,
                    ),
                    False,
                    False,
                )

        elif rule_type == "numeric_max" and target_num is not None:
            if obs_num - 1e-6 > target_num:
                diff = obs_num - target_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="critical",
                        expected_value=f"<= {target_num:g}{unit_suffix}",
                        observed_value=f"{obs_num:g}{unit_suffix}",
                        rule_code="SPEC_ABOVE_MAX",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit_suffix}) exceeds maximum limit "
                            f"({target_num:g}{unit_suffix}) by {diff:g}{unit_suffix}."
                        ),
                        evidence=evidence,
                    ),
                    False,
                    False,
                )

        elif rule_type == "numeric_tolerance" and target_num is not None:
            tol = abs(float(item.get("tolerance") or 0.0))
            if obs_num + 1e-6 < target_num - tol:
                diff = target_num - obs_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="critical",
                        expected_value=f"{target_num:g}{unit_suffix} (tol ±{tol:g})",
                        observed_value=f"{obs_num:g}{unit_suffix}",
                        rule_code="SPEC_BELOW_TOLERANCE",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit_suffix}) is {diff:g}{unit_suffix} "
                            f"below buyer target ({target_num:g}{unit_suffix}, tol ±{tol:g})."
                        ),
                        evidence=evidence,
                    ),
                    False,
                    False,
                )
            if obs_num - 1e-6 > target_num + tol:
                diff = obs_num - target_num
                return (
                    ComplianceDeviation(
                        axis="technical",
                        field_name=key,
                        severity="warning",
                        expected_value=f"{target_num:g}{unit_suffix} (tol ±{tol:g})",
                        observed_value=f"{obs_num:g}{unit_suffix}",
                        rule_code="SPEC_ABOVE_TOLERANCE",
                        explanation=(
                            f"Quoted {label} ({obs_num:g}{unit_suffix}) exceeds upper tolerance "
                            f"({target_num + tol:g}{unit_suffix}) by {diff - tol:g}{unit_suffix}."
                        ),
                        evidence=evidence,
                    ),
                    False,
                    False,
                )

    elif rule_type == "boolean":
        target_bool = _to_bool(target_raw)
        obs_bool = _to_bool(obs_raw)
        if obs_bool is None:
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="warning",
                    expected_value="Yes" if target_bool else "No",
                    observed_value=str(obs_raw),
                    rule_code="UNIT_OR_CURRENCY_UNVERIFIED",
                    explanation=f"Ambiguous boolean value `{obs_raw}` for `{label}`.",
                    evidence=evidence,
                ),
                False,
                True,
            )
        if target_bool is not None and target_bool != obs_bool:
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
                False,
            )

    else:  # "exact"
        if not _exact_strings_match(target_raw, obs_raw):
            return (
                ComplianceDeviation(
                    axis="technical",
                    field_name=key,
                    severity="critical",
                    expected_value=f"{target_raw}{unit_suffix}",
                    observed_value=f"{obs_raw}{unit_suffix}",
                    rule_code="SPEC_EXACT_MISMATCH",
                    explanation=(
                        f"Quoted {label} (`{obs_raw}`) does not match buyer "
                        f"specification (`{target_raw}`)."
                    ),
                    evidence=evidence,
                ),
                False,
                False,
            )

    return None, False, False


_LEGAL_ENTITY_SUFFIXES: set[str] = {
    "pvt",
    "private",
    "ltd",
    "limited",
    "llp",
    "inc",
    "corp",
    "corporation",
    "co",
    "company",
    "llc",
    "plc",
    "gmbh",
}

_DATE_FORMATS_FULL: tuple[str, ...] = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%d.%m.%Y",
    "%d %b %Y",
    "%d %B %Y",
    "%d-%b-%Y",
    "%d-%B-%Y",
    "%b %d, %Y",
    "%B %d, %Y",
    "%b %d %Y",
    "%B %d %Y",
)

_DATE_FORMATS_MONTH: tuple[str, ...] = (
    "%Y-%m",
    "%Y/%m",
    "%m/%Y",
    "%m-%Y",
    "%b %Y",
    "%B %Y",
    "%b-%Y",
    "%B-%Y",
)


def parse_certificate_expiry_date(raw_date: Any) -> date | None:
    """
    Deterministically parse a certificate expiry date string into a `date`.
    Month-only formats resolve to the last calendar day of that month.
    """
    if _is_missing(raw_date) or isinstance(raw_date, bool):
        return None
    if isinstance(raw_date, datetime):
        return raw_date.date()
    if isinstance(raw_date, date):
        return raw_date

    text = re.sub(r"\s+", " ", str(raw_date).strip())
    # Strip ordinal suffixes like "31st Dec 2025" -> "31 Dec 2025"
    text = re.sub(r"\b(\d{1,2})(?:st|nd|rd|th)\b", r"\1", text, flags=re.IGNORECASE)

    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        pass

    for fmt in _DATE_FORMATS_FULL:
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue

    for fmt in _DATE_FORMATS_MONTH:
        try:
            dt = datetime.strptime(text, fmt)
            last_day = calendar.monthrange(dt.year, dt.month)[1]
            return date(dt.year, dt.month, last_day)
        except ValueError:
            continue

    return None


def is_certificate_expired(
    expiry_date: Any,
    *,
    reference_date: date | None = None,
) -> bool:
    """Return True strictly when `expiry_date` parses to a calendar date in the past."""
    parsed = parse_certificate_expiry_date(expiry_date)
    if parsed is None:
        return False
    today = reference_date or datetime.now(timezone.utc).date()
    return parsed < today


def _normalize_company_tokens(name: str) -> list[str]:
    cleaned = str(name or "").lower().strip()
    cleaned = re.sub(r"\bm\s*/\s*s\.?\b", " ", cleaned)
    cleaned = cleaned.replace("&", " and ")
    cleaned = re.sub(r"[^a-z0-9\s]", " ", cleaned)
    tokens = [tok for tok in cleaned.split() if tok and tok not in _LEGAL_ENTITY_SUFFIXES]
    return tokens


def certificate_entity_matches(entity_name_on_cert: Any, supplier_name: str) -> bool:
    """
    Deterministically compare `entity_name_on_cert` against `supplier_name`,
    normalizing punctuation, case, and corporate suffixes (Pvt. Ltd., Co., LLP)
    while catching unrelated third-party/subcontractor factory names.
    """
    if _is_missing(entity_name_on_cert) or _is_missing(supplier_name):
        return False

    cert_tokens = _normalize_company_tokens(str(entity_name_on_cert))
    sup_tokens = _normalize_company_tokens(supplier_name)
    if not cert_tokens or not sup_tokens:
        return False

    if cert_tokens == sup_tokens:
        return True

    cert_set = set(cert_tokens)
    sup_set = set(sup_tokens)

    # Allow clean parent/short-form subset only when >=2 distinctive tokens overlap
    # and cover at least 60% of the longer name's meaningful tokens.
    if cert_set.issubset(sup_set) or sup_set.issubset(cert_set):
        overlap = len(cert_set & sup_set)
        longer = max(len(cert_set), len(sup_set))
        if overlap >= 2 and (overlap / longer) >= 0.6:
            return True
        if longer == 1 and overlap == 1:
            return True

    return False


def evaluate_certificates(
    *,
    supplier_name: str,
    cert_artifacts: list[dict[str, Any]],
    credibility_profile: dict[str, Any] | None = None,
    reference_date: date | None = None,
) -> list[ComplianceDeviation]:
    """
    Deterministic certificate verification rules:
    1. `CERT_EXPIRED`: `expiry_date` is in the past.
    2. `CERT_ENTITY_MISMATCH`: `entity_name_on_cert` does not match supplier's legal name.
    """
    deviations: list[ComplianceDeviation] = []
    ref_day = reference_date or datetime.now(timezone.utc).date()

    records: list[dict[str, Any]] = []
    seen_artifact_ids: set[str] = set()

    for art in cert_artifacts:
        art_id = str(art.get("id") or "")
        if art_id:
            seen_artifact_ids.add(art_id)
        fields = art.get("extracted_fields") or {}
        refs = art.get("evidence_refs") or {}
        records.append(
            {
                "cert_type": fields.get("cert_type", MISSING_VALUE),
                "cert_number": fields.get("cert_number", MISSING_VALUE),
                "issuer": fields.get("issuer", MISSING_VALUE),
                "entity_name_on_cert": fields.get("entity_name_on_cert", MISSING_VALUE),
                "expiry_date": fields.get("expiry_date", MISSING_VALUE),
                "status": None,
                "filename": art.get("filename", "certificate.pdf"),
                "evidence_refs": refs,
                "raw_fields": fields,
            }
        )

    for cert in (credibility_profile or {}).get("certifications") or []:
        if not isinstance(cert, dict):
            continue
        src_id = str(cert.get("source_artifact_id") or "")
        if src_id and src_id in seen_artifact_ids:
            continue
        records.append(
            {
                "cert_type": cert.get("cert_type", MISSING_VALUE),
                "cert_number": cert.get("cert_number", MISSING_VALUE),
                "issuer": cert.get("issuer", MISSING_VALUE),
                "entity_name_on_cert": cert.get("entity_name_on_cert", MISSING_VALUE),
                "expiry_date": cert.get("expiry_date", MISSING_VALUE),
                "status": cert.get("status"),
                "filename": cert.get("filename") or "credibility_dossier",
                "evidence_refs": {},
                "raw_fields": cert,
            }
        )

    for rec in records:
        if str(rec.get("status") or "").lower() == "pending":
            continue

        cert_type = str(rec.get("cert_type") or "Certificate")
        if _is_missing(cert_type):
            cert_type = "Compliance Certificate"
        cert_num = rec.get("cert_number")
        cert_label = (
            f"{cert_type} #{cert_num}"
            if not _is_missing(cert_num)
            else cert_type
        )
        filename = str(rec.get("filename") or "certificate.pdf")
        refs = rec.get("evidence_refs") or {}

        expiry_raw = rec.get("expiry_date")
        if not _is_missing(expiry_raw) and is_certificate_expired(
            expiry_raw, reference_date=ref_day
        ):
            ev = (
                [refs["expiry_date"]]
                if isinstance(refs, dict) and isinstance(refs.get("expiry_date"), dict)
                else (
                    [
                        {
                            "document_name": filename,
                            "page": 1,
                            "audio_timestamp": None,
                            "bbox": None,
                            "raw_snippet": f"{cert_label} expiry: {expiry_raw}",
                            "confidence": 0.9,
                        }
                    ]
                    if filename != "credibility_dossier"
                    else []
                )
            )
            deviations.append(
                ComplianceDeviation(
                    axis="credibility",
                    field_name="cert_expiry",
                    severity="warning",
                    expected_value=f"Valid after {ref_day.isoformat()}",
                    observed_value=f"{cert_type}: expired {expiry_raw}"[:255],
                    rule_code="CERT_EXPIRED",
                    explanation=(
                        f"Compliance certificate `{cert_label}` expired on "
                        f"`{expiry_raw}` (checked against {ref_day.isoformat()})."
                    ),
                    evidence=ev,
                )
            )

        entity_raw = rec.get("entity_name_on_cert")
        if not _is_missing(entity_raw) and not certificate_entity_matches(
            entity_raw, supplier_name
        ):
            ev = (
                [refs["entity_name_on_cert"]]
                if isinstance(refs, dict)
                and isinstance(refs.get("entity_name_on_cert"), dict)
                else (
                    [
                        {
                            "document_name": filename,
                            "page": 1,
                            "audio_timestamp": None,
                            "bbox": None,
                            "raw_snippet": f"Certificate holder: {entity_raw}",
                            "confidence": 0.9,
                        }
                    ]
                    if filename != "credibility_dossier"
                    else []
                )
            )
            deviations.append(
                ComplianceDeviation(
                    axis="credibility",
                    field_name="cert_entity_name",
                    severity="warning",
                    expected_value=supplier_name[:255],
                    observed_value=str(entity_raw)[:255],
                    rule_code="CERT_ENTITY_MISMATCH",
                    explanation=(
                        f"Certificate `{cert_label}` is issued to `{entity_raw}`, "
                        f"which does not match supplier legal name `{supplier_name}` "
                        "(possible third-party or subcontractor certificate reuse)."
                    ),
                    evidence=ev,
                )
            )

    return deviations


def evaluate_supplier_compliance(
    *,
    supplier_id: str,
    supplier_name: str,
    supplier_type: str,
    spec_version: int,
    spec_data: dict[str, Any],
    artifacts: list[dict[str, Any]],
    fx_rates: dict[str, float] | None = None,
    credibility_profile: dict[str, Any] | None = None,
    reference_date: date | None = None,
) -> SupplierComplianceReport:
    """
    Evaluate one supplier deterministically with strict 3-state status semantics:
    `compliant` | `insufficient_data` | `non_compliant`.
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
    active_safe_artifacts = [
        a for a in safe_artifacts if not a.get("superseded_by_id")
    ]
    active_cert_artifacts = [
        a for a in active_safe_artifacts if a.get("artifact_type") == "certificate"
    ]
    active_quote_artifacts = [
        a for a in active_safe_artifacts if a.get("artifact_type") != "certificate"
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

    # Deterministic certificate verification (CERT_EXPIRED / CERT_ENTITY_MISMATCH)
    deviations.extend(
        evaluate_certificates(
            supplier_name=supplier_name,
            cert_artifacts=active_cert_artifacts,
            credibility_profile=credibility_profile,
            reference_date=reference_date,
        )
    )

    merged_comm, merged_tech, evidence_map = _merge_latest_fields(
        active_quote_artifacts, technical_keys
    )

    quoted_versions = sorted(
        {int(a.get("spec_version") or 1) for a in active_quote_artifacts}
    )
    is_stale_spec = bool(active_quote_artifacts) and all(
        v < spec_version for v in quoted_versions
    )

    # 1. Cross-source contradictions across active (non-superseded) safe quote artifacts
    contradictions = detect_cross_artifact_contradictions(
        active_quote_artifacts, technical_specs
    )
    deviations.extend(contradictions)

    if not active_quote_artifacts:
        all_expected = list(UNIVERSAL_COMMERCIAL_FIELDS) + technical_keys
        critical_count = sum(1 for d in deviations if d.severity == "critical")
        status_str = (
            "non_compliant"
            if (critical_count > 0 or flagged_artifacts)
            else "insufficient_data"
        )
        return SupplierComplianceReport(
            supplier_id=supplier_id,
            supplier_name=supplier_name,
            supplier_type=supplier_type,
            spec_version=spec_version,
            technical_status=status_str,
            commercial_summary={
                **{f: MISSING_VALUE for f in UNIVERSAL_COMMERCIAL_FIELDS},
                "exclusions": [],
                "commercial_issues": 0,
            },
            technical_values={k: MISSING_VALUE for k in technical_keys},
            evidence_summary={
                "artifact_count": len(artifacts),
                "safe_artifact_count": len(active_safe_artifacts),
                "fields_verified_count": 0,
                "fields_missing_count": len(all_expected),
                "missing_field_names": all_expected,
            },
            contradictions_count=0,
            guardrail_flags_count=len(flagged_artifacts),
            quoted_spec_versions=quoted_versions,
            is_stale_spec=False,
            critical_count=critical_count,
            deviations=deviations,
        )

    # 2. Dynamic technical_specs[] checks
    missing_field_names: list[str] = []
    unverified_count = 0
    for item in technical_specs:
        key = str(item.get("key", ""))
        if not key:
            continue
        dev, is_missing, is_unverified = _evaluate_technical_item(
            item, merged_tech.get(key, MISSING_VALUE), evidence_map.get(key, [])
        )
        if is_missing:
            missing_field_names.append(key)
        if is_unverified:
            unverified_count += 1
        if dev is not None:
            deviations.append(dev)

    # 3. Deterministic Currency & Universal Commercial Checks
    raw_price = merged_comm.get("unit_price_usd")
    raw_currency = merged_comm.get("currency")
    usd_price, fx_note, currency_err = _resolve_price_to_usd(
        raw_price, raw_currency, fx_rates=fx_rates
    )
    if currency_err is not None:
        unverified_count += 1
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="unit_price_usd",
                severity="warning",
                expected_value="USD (or supported currency INR/EUR/GBP)",
                observed_value=f"{raw_price} ({raw_currency})",
                rule_code="UNIT_OR_CURRENCY_UNVERIFIED",
                explanation=currency_err,
                evidence=evidence_map.get("unit_price_usd", []),
            )
        )
    elif usd_price is not None:
        merged_comm["unit_price_usd"] = usd_price
        if fx_note:
            merged_comm["fx_note"] = fx_note
            merged_comm["original_price"] = raw_price
            merged_comm["original_currency"] = _normalize_currency(raw_currency)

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
    if target_price is not None and usd_price is not None and usd_price > target_price:
        deviations.append(
            ComplianceDeviation(
                axis="commercial",
                field_name="unit_price_usd",
                severity="warning",
                expected_value=f"<= ${target_price:.2f}/unit",
                observed_value=f"${usd_price:.2f}/unit" + (f" [{fx_note}]" if fx_note else ""),
                rule_code="UNIT_PRICE_OVER_TARGET",
                explanation=(
                    f"Quoted unit price ${usd_price:.2f} exceeds target "
                    f"${target_price:.2f} by ${usd_price - target_price:.2f}/unit."
                    + (f" ({fx_note})" if fx_note else "")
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

    comm_issues = [d for d in deviations if d.axis == "commercial"]
    populated_tech_keys = [
        str(s.get("key"))
        for s in technical_specs
        if s.get("key") and not _is_missing(s.get("value"))
    ]
    total_expected = len(UNIVERSAL_COMMERCIAL_FIELDS) + len(populated_tech_keys)
    fields_verified_count = max(0, total_expected - len(missing_field_names))
    critical_count = sum(1 for d in deviations if d.severity == "critical")

    # Strict 3-state overall status enforcement:
    if critical_count > 0 or len(contradictions) > 0 or len(flagged_artifacts) > 0:
        overall_status = "non_compliant"
    elif (
        fields_verified_count == 0
        or len(missing_field_names) > 0
        or unverified_count > 0
    ):
        overall_status = "insufficient_data"
    else:
        overall_status = "compliant"

    return SupplierComplianceReport(
        supplier_id=supplier_id,
        supplier_name=supplier_name,
        supplier_type=supplier_type,
        spec_version=spec_version,
        technical_status=overall_status,
        commercial_summary={
            **merged_comm,
            "commercial_issues": len(comm_issues),
        },
        technical_values=merged_tech,
        evidence_summary={
            "artifact_count": len(artifacts),
            "safe_artifact_count": len(active_safe_artifacts),
            "fields_verified_count": fields_verified_count,
            "fields_missing_count": len(missing_field_names),
            "missing_field_names": missing_field_names,
        },
        contradictions_count=len(contradictions),
        guardrail_flags_count=len(flagged_artifacts),
        quoted_spec_versions=quoted_versions,
        is_stale_spec=is_stale_spec,
        critical_count=critical_count,
        deviations=deviations,
    )
