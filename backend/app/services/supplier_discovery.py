"""
Live Indian supplier web discovery, deterministic regional language mapping,
zero-token query building, and Indian GSTIN checksum validation.

Cost & Reliability Guardrails:
1. Search queries are built deterministically in Python (0 LLM tokens).
2. At most 5 search results are fetched (`title`, `url`, `snippet` <= 250 chars);
   full HTML pages are NEVER scraped.
3. All 5 snippets are parsed in ONE single `sarvam-105b` JSON batch call
   (`max_tokens=1200`).
4. Results are cached per project in PostgreSQL `suppliers` (`force_refresh=False`
   by default) so repeat clicks burn 0 tokens.
"""

from datetime import datetime, timezone
import logging
import re
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

import httpx
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Artifact, AuditEvent, ClarificationDraft, Project, Supplier
from app.sarvam.reasoning import (
    PublicCredibilityExtractionResult,
    extract_credibility_signals_batch,
    extract_supplier_candidates_batch,
)
from app.schemas.sourcing import MISSING_VALUE, SupplierCandidate
from app.services.project_service import get_active_spec

logger = logging.getLogger(__name__)

TAVILY_SEARCH_URL = "https://api.tavily.com/search"
MAX_SNIPPET_CHARS = 250
MAX_SEARCH_RESULTS = 5

MATERIAL_KEYWORDS: tuple[str, ...] = (
    "material",
    "fabric",
    "grade",
    "alloy",
    "flute",
    "board",
    "paper",
    "leather",
    "cotton",
    "polymer",
    "resin",
    "metal",
    "steel",
    "aluminum",
    "aluminium",
    "wood",
    "substrate",
    "composition",
    "finish",
    "yarn",
)

GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")

GST_STATE_CODES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "25": "Daman and Diu",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (Old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}


class GstinValidationResult(BaseModel):
    valid: bool
    gstin: str
    state_code: str | None = None
    state_name: str | None = None
    error: str | None = None


def validate_gstin(gstin: str) -> GstinValidationResult:
    """
    Validate a 15-character Indian GSTIN deterministically:
    1. Exact 15-char alphanumeric structure (`2-digit state + 10-char PAN + entity + Z + check`).
    2. Valid Indian GST state/jurisdiction code (`01`-`38`, `97`, `99`).
    3. Official base-36 modulus-36 checksum on the 15th character.
    """
    normalized = str(gstin or "").strip().upper()
    if not normalized:
        return GstinValidationResult(
            valid=False,
            gstin=normalized,
            error="GSTIN cannot be empty.",
        )

    if len(normalized) != 15:
        return GstinValidationResult(
            valid=False,
            gstin=normalized,
            error=f"GSTIN must be exactly 15 characters (got {len(normalized)}).",
        )

    state_code = normalized[:2]
    state_name = GST_STATE_CODES.get(state_code)
    if state_name is None:
        return GstinValidationResult(
            valid=False,
            gstin=normalized,
            state_code=state_code,
            error=f"Invalid GST state code '{state_code}'.",
        )

    if not GSTIN_PATTERN.match(normalized):
        return GstinValidationResult(
            valid=False,
            gstin=normalized,
            state_code=state_code,
            state_name=state_name,
            error="GSTIN format is invalid (expected 2-digit state + 10-char PAN + entity + Z + check digit).",
        )

    total = 0
    for idx, ch in enumerate(normalized[:14]):
        code_point = GSTIN_CHARS.index(ch)
        factor = 2 if (idx % 2 == 1) else 1
        product = code_point * factor
        total += (product // 36) + (product % 36)

    expected_check = GSTIN_CHARS[(36 - (total % 36)) % 36]
    if normalized[14] != expected_check:
        return GstinValidationResult(
            valid=False,
            gstin=normalized,
            state_code=state_code,
            state_name=state_name,
            error=f"GSTIN checksum mismatch (expected '{expected_check}', got '{normalized[14]}').",
        )

    return GstinValidationResult(
        valid=True,
        gstin=normalized,
        state_code=state_code,
        state_name=state_name,
        error=None,
    )


def _is_missing_text(value: Any) -> bool:
    if value is None or isinstance(value, bool):
        return True
    cleaned = str(value).strip().lower()
    return not cleaned or cleaned in {MISSING_VALUE, "null", "none", "n/a"}


def _extract_key_material(spec_data: dict[str, Any]) -> str:
    tech_specs = spec_data.get("technical_specs") or []
    if not isinstance(tech_specs, list):
        return ""

    for item in tech_specs:
        if not isinstance(item, dict):
            continue
        val = item.get("value")
        if _is_missing_text(val) or not isinstance(val, str):
            continue
        key_text = f"{item.get('key', '')} {item.get('label', '')}".lower()
        if any(kw in key_text for kw in MATERIAL_KEYWORDS):
            return val.strip()
    return ""


def build_supplier_search_query(spec_data: dict[str, Any]) -> str:
    """
    Zero-token deterministic query builder from active `ProductSpec` data.
    Combines `product_name`, `category`, and the primary material/grade from
    `technical_specs[]` into a focused Indian manufacturing search query.
    """
    raw_name = spec_data.get("product_name")
    product_name = "" if _is_missing_text(raw_name) else str(raw_name).strip()

    raw_category = spec_data.get("category")
    category = "" if _is_missing_text(raw_category) else str(raw_category).strip()
    if category.lower() == "general manufacturing" and product_name:
        category = ""

    material = _extract_key_material(spec_data)

    parts: list[str] = []
    seen_lower = ""
    for candidate in (product_name, category, material):
        if not candidate:
            continue
        cand_lower = candidate.lower()
        if cand_lower in seen_lower:
            continue
        parts.append(candidate)
        seen_lower = f"{seen_lower} {cand_lower}".strip()

    if not parts:
        parts.append("contract manufacturing")

    return f"{' '.join(parts)} manufacturer factory exporter India"


def truncate_snippet(text: str, max_chars: int = MAX_SNIPPET_CHARS) -> str:
    cleaned = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 1].rstrip() + "…"


def _extract_domain(url: str) -> str:
    netloc = urlparse(url).netloc.lower().strip()
    return netloc.removeprefix("www.") or "unknown"


def _search_tavily(query: str, api_key: str, max_results: int) -> list[dict[str, str]]:
    response = httpx.post(
        TAVILY_SEARCH_URL,
        json={
            "api_key": api_key,
            "query": query,
            "search_depth": "basic",
            "max_results": max_results,
            "include_answer": False,
            "include_raw_content": False,
        },
        timeout=15.0,
    )
    response.raise_for_status()
    payload = response.json()
    raw_results = payload.get("results") or []
    cleaned: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for item in raw_results:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)
        cleaned.append(
            {
                "title": str(item.get("title") or "").strip()[:140],
                "url": url,
                "snippet": truncate_snippet(str(item.get("content") or "")),
            }
        )
        if len(cleaned) >= max_results:
            break
    return cleaned


def _search_ddgs(query: str, max_results: int) -> list[dict[str, str]]:
    try:
        from ddgs import DDGS
    except ImportError:
        from duckduckgo_search import DDGS  # type: ignore[no-redef]

    try:
        raw_results = DDGS().text(query, region="in-en", max_results=max_results)
    except Exception as exc:
        if "no results found" in str(exc).lower():
            return []
        raise

    cleaned: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for item in raw_results or []:
        if not isinstance(item, dict):
            continue
        url = str(item.get("href") or item.get("url") or "").strip()
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)
        cleaned.append(
            {
                "title": str(item.get("title") or "").strip()[:140],
                "url": url,
                "snippet": truncate_snippet(
                    str(item.get("body") or item.get("snippet") or "")
                ),
            }
        )
        if len(cleaned) >= max_results:
            break
    return cleaned


def search_indian_suppliers_web(
    query: str,
    *,
    max_results: int = MAX_SEARCH_RESULTS,
) -> tuple[list[dict[str, str]], str]:
    """
    Search Indian manufacturing listings using Tavily if `TAVILY_API_KEY` is set,
    falling back cleanly to DuckDuckGo (`ddgs`) when unset or unavailable.
    Never fetches full HTML pages; returns truncated 250-char snippets only.
    """
    settings = get_settings()
    tavily_key = settings.tavily_api_key.strip()
    capped = min(max(1, max_results), MAX_SEARCH_RESULTS)

    if tavily_key:
        try:
            results = _search_tavily(query, tavily_key, capped)
            if results:
                return results, "tavily"
        except Exception as exc:
            logger.warning("Tavily search failed (%s); falling back to ddgs.", exc)

    results = _search_ddgs(query, capped)
    return results, "ddgs"


_LANGUAGE_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "ta-IN",
        (
            "tamil nadu",
            "tamilnadu",
            "tiruppur",
            "tirupur",
            "coimbatore",
            "chennai",
            "madurai",
            "karur",
            "erode",
            "salem",
            "hosur",
            "trichy",
            "tiruchirappalli",
            "vellore",
            "tuticorin",
            "thoothukudi",
            "sivakasi",
            "dindigul",
            "pollachi",
        ),
    ),
    (
        "gu-IN",
        (
            "gujarat",
            "ahmedabad",
            "surat",
            "vadodara",
            "baroda",
            "rajkot",
            "vapi",
            "morbi",
            "jamnagar",
            "bharuch",
            "ankleshwar",
            "gandhinagar",
            "bhavnagar",
            "navsari",
        ),
    ),
    (
        "mr-IN",
        (
            "maharashtra",
            "mumbai",
            "pune",
            "thane",
            "navi mumbai",
            "nashik",
            "nagpur",
            "bhiwandi",
            "aurangabad",
            "chhatrapati sambhajinagar",
            "kolhapur",
            "ichalkaranji",
            "solapur",
            "vasai",
            "kalyan",
            "ambernath",
            "pimpri",
            "chinchwad",
        ),
    ),
    (
        "ml-IN",
        (
            "kerala",
            "kochi",
            "cochin",
            "thiruvananthapuram",
            "trivandrum",
            "kozhikode",
            "calicut",
            "thrissur",
            "kollam",
            "kannur",
            "palakkad",
            "ernakulam",
            "alappuzha",
        ),
    ),
    (
        "hi-IN",
        (
            "punjab",
            "uttar pradesh",
            "up",
            "delhi",
            "new delhi",
            "ncr",
            "rajasthan",
            "haryana",
            "madhya pradesh",
            "mp",
            "bihar",
            "uttarakhand",
            "jharkhand",
            "himachal pradesh",
            "chhattisgarh",
            "ludhiana",
            "jalandhar",
            "amritsar",
            "mohali",
            "patiala",
            "panipat",
            "gurugram",
            "gurgaon",
            "faridabad",
            "noida",
            "greater noida",
            "ghaziabad",
            "kanpur",
            "agra",
            "meerut",
            "moradabad",
            "varanasi",
            "lucknow",
            "jaipur",
            "jodhpur",
            "udaipur",
            "bhilwara",
            "kota",
            "bikaner",
            "indore",
            "bhopal",
            "raipur",
            "patna",
            "dehradun",
            "haridwar",
        ),
    ),
)


def map_region_to_language(city: str | None = None, state: str | None = None) -> str:
    """
    Zero-token deterministic mapper from Indian city/state to Sarvam BCP-47
    language code (`ta-IN`, `gu-IN`, `mr-IN`, `ml-IN`, default `hi-IN`).
    """
    combined = " ".join(part.strip().lower() for part in (state, city) if part and part.strip())
    if not combined:
        return "hi-IN"

    for lang_code, keywords in _LANGUAGE_RULES:
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", combined):
                return lang_code

    return "hi-IN"


def _format_cluster(city: str | None, state: str | None) -> str:
    parts = [p.strip() for p in (city, state) if p and p.strip()]
    if parts:
        return ", ".join(parts)[:120]
    return "India (Location Unverified)"


def _build_discovery_badges(source_domain: str) -> list[dict[str, Any]]:
    return [
        {
            "label": "Public Listing Found",
            "status": "public_listing",
            "is_demo_data": False,
            "note": f"Discovered via live web search ({source_domain}).",
        },
        {
            "label": "GST Unverified",
            "status": "unverified",
            "is_demo_data": False,
            "note": "GSTIN not yet verified against government records.",
        },
        {
            "label": "Factory Audit Pending",
            "status": "pending",
            "is_demo_data": False,
            "note": "Physical factory audit has not been conducted.",
        },
    ]


def _persist_candidate(
    project: Project,
    candidate: SupplierCandidate,
    *,
    category: str,
    search_provider: str,
    search_query: str,
    discovered_at: str,
) -> Supplier:
    preferred_lang = map_region_to_language(candidate.city, candidate.state)
    languages = [preferred_lang]
    if preferred_lang == "mr-IN":
        languages.append("hi-IN")
    languages.append("en-IN")

    slug_base = re.sub(r"[^a-z0-9]+", "-", candidate.name.lower()).strip("-") or "supplier"
    slug = f"{slug_base[:60]}-{uuid4().hex[:6]}"
    domain = candidate.source_domain or _extract_domain(candidate.source_url)

    disclaimer = (
        f"Live web discovery result from {domain} — public listing found; "
        "GST and factory audit remain unverified."
    )[:300]

    return Supplier(
        project_id=project.id,
        slug=slug,
        name=candidate.name.strip()[:200],
        cluster=_format_cluster(candidate.city, candidate.state),
        supplier_type=candidate.supplier_type,
        discovery_channel="Live Discovery",
        source_url=candidate.source_url,
        languages=languages,
        specialties=[candidate.claimed_capabilities] if candidate.claimed_capabilities else [category],
        stated_moq=candidate.estimated_moq,
        demo_disclaimer=disclaimer,
        verification_badges=_build_discovery_badges(domain),
        credibility_profile=default_credibility_profile(
            supplier_type=candidate.supplier_type,
            gstin=None,
            gstin_valid_checksum=False,
            iec_status="unverified",
        ),
        profile_metadata={
            "is_demo_data": False,
            "source_type": "live_web_discovery",
            "discovery_channel": "Live Discovery",
            "discovered_at": discovered_at,
            "source_url": candidate.source_url,
            "source_domain": domain,
            "city": candidate.city,
            "state": candidate.state,
            "claimed_capabilities": candidate.claimed_capabilities,
            "preferred_language": preferred_lang,
            "primary_contact_language": preferred_lang,
            "search_provider": search_provider,
            "search_query": search_query,
            "estimated_moq": candidate.estimated_moq,
        },
    )


def discover_suppliers_for_project(
    db: Session,
    project: Project,
    *,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """
    Discover real Indian suppliers for `project` via Tavily/ddgs + single-batch
    `sarvam-105b` extraction, caching results in PostgreSQL unless `force_refresh=True`.
    """
    spec = get_active_spec(db, project)
    spec_data = spec.spec_data or {}

    project_suppliers = list(
        db.scalars(
            select(Supplier)
            .where(Supplier.project_id == project.id)
            .order_by(Supplier.created_at.asc(), Supplier.name.asc())
        ).all()
    )
    existing_live = [
        s
        for s in project_suppliers
        if (s.profile_metadata or {}).get("source_type") == "live_web_discovery"
    ]

    if existing_live and not force_refresh:
        first_meta = existing_live[0].profile_metadata or {}
        return {
            "project_id": project.id,
            "cached": True,
            "search_provider": first_meta.get("search_provider"),
            "search_query": first_meta.get("search_query"),
            "discovered_count": len(existing_live),
            "suppliers": existing_live,
        }

    query = build_supplier_search_query(spec_data)
    search_results, search_provider = search_indian_suppliers_web(
        query, max_results=MAX_SEARCH_RESULTS
    )

    product_name = str(spec_data.get("product_name") or project.title)
    category = str(spec_data.get("category") or "General Manufacturing")

    candidates = (
        extract_supplier_candidates_batch(
            search_results,
            product_name=product_name,
            category=category,
        )
        if search_results
        else []
    )

    # On force_refresh, remove stale unquoted live-discovered suppliers while
    # preserving any supplier that already has uploaded artifacts or drafts.
    kept_suppliers: list[Supplier] = []
    if force_refresh and existing_live:
        quoted_ids = set(
            db.scalars(
                select(Artifact.supplier_id).where(
                    Artifact.project_id == project.id,
                    Artifact.supplier_id.is_not(None),
                )
            ).all()
        )
        draft_ids = set(
            db.scalars(
                select(ClarificationDraft.supplier_id).where(
                    ClarificationDraft.project_id == project.id
                )
            ).all()
        )
        protected_ids = quoted_ids | draft_ids
        for sup in existing_live:
            if sup.id in protected_ids:
                kept_suppliers.append(sup)
            else:
                db.delete(sup)
        db.flush()

    existing_urls = {
        str((s.profile_metadata or {}).get("source_url") or "")
        for s in kept_suppliers
    }
    existing_names = {s.name.strip().lower() for s in kept_suppliers}

    discovered_at = datetime.now(timezone.utc).isoformat()
    created_suppliers: list[Supplier] = []
    for cand in candidates:
        if cand.source_url in existing_urls or cand.name.strip().lower() in existing_names:
            continue
        supplier = _persist_candidate(
            project,
            cand,
            category=category,
            search_provider=search_provider,
            search_query=query,
            discovered_at=discovered_at,
        )
        db.add(supplier)
        created_suppliers.append(supplier)
        existing_urls.add(cand.source_url)
        existing_names.add(cand.name.strip().lower())

    all_live = kept_suppliers + created_suppliers

    db.add(
        AuditEvent(
            project_id=project.id,
            event_type="suppliers_discovered",
            actor="system_discovery",
            summary=(
                f"Discovered {len(created_suppliers)} Indian supplier candidate(s) via "
                f"{search_provider} for \"{query}\"."
            ),
            payload={
                "search_provider": search_provider,
                "search_query": query,
                "force_refresh": force_refresh,
                "raw_results_count": len(search_results),
                "discovered_count": len(created_suppliers),
                "supplier_names": [s.name for s in created_suppliers],
            },
        )
    )
    db.flush()

    return {
        "project_id": project.id,
        "cached": False,
        "search_provider": search_provider,
        "search_query": query,
        "discovered_count": len(all_live),
        "suppliers": all_live,
    }


def default_credibility_profile(
    *,
    supplier_type: str = "unverified",
    gstin: str | None = None,
    gstin_valid_checksum: bool = False,
    iec_status: str = "unverified",
) -> dict[str, Any]:
    """Build a clean, evidence-tiered credibility_profile dictionary."""
    return {
        "legal_identity": {
            "gstin": gstin,
            "gstin_valid_checksum": gstin_valid_checksum,
            "iec_status": iec_status,
            "entity_type": supplier_type,
        },
        "expos_and_councils": [],
        "certifications": [],
        "physical_verification": {
            "factory_audit_status": "pending_third_party",
            "recommended_agencies": ["SGS", "Intertek", "QIMA"],
        },
        "public_check_cached_at": None,
        "public_check_provider": None,
        "public_check_query": None,
        "public_check_notes": None,
    }


def normalize_credibility_profile(
    raw: dict[str, Any] | None,
    *,
    supplier_type: str,
    gstin: str | None = None,
) -> dict[str, Any]:
    """Ensure all 4 credibility sections exist cleanly without mutating `raw`."""
    base = default_credibility_profile(supplier_type=supplier_type, gstin=gstin)
    src = dict(raw or {})
    legal = dict(base["legal_identity"])
    legal.update(dict(src.get("legal_identity") or {}))
    legal.setdefault("entity_type", supplier_type)
    if legal.get("gstin") and not legal.get("gstin_valid_checksum"):
        legal["gstin_valid_checksum"] = validate_gstin(str(legal["gstin"])).valid

    phys = dict(base["physical_verification"])
    phys.update(dict(src.get("physical_verification") or {}))

    return {
        "legal_identity": legal,
        "expos_and_councils": [dict(x) for x in (src.get("expos_and_councils") or []) if isinstance(x, dict)],
        "certifications": [dict(x) for x in (src.get("certifications") or []) if isinstance(x, dict)],
        "physical_verification": phys,
        "public_check_cached_at": src.get("public_check_cached_at"),
        "public_check_provider": src.get("public_check_provider"),
        "public_check_query": src.get("public_check_query"),
        "public_check_notes": src.get("public_check_notes"),
    }


def build_credibility_search_query(
    supplier_name: str,
    cluster: str | None = None,
) -> str:
    """
    Zero-token deterministic query builder for public trade expo & export
    council checks (AEPC, FIEO, EEPC, Bharat Tex, IHGF).
    """
    cleaned_name = re.sub(r"\s+", " ", str(supplier_name or "")).strip()
    city_hint = ""
    if cluster:
        first_part = str(cluster).split(",")[0].strip()
        if first_part and first_part.lower() not in cleaned_name.lower() and "unverified" not in first_part.lower():
            city_hint = first_part
    base = f"{cleaned_name} {city_hint}".strip()
    return f"{base} AEPC FIEO EEPC Bharat Tex export council certification"


def check_supplier_public_credibility(
    db: Session,
    supplier: Supplier,
    *,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """
    Run 1 focused Tavily/ddgs search (max 5 snippets) + 1 batched `sarvam-105b`
    extraction for trade expos, export councils, and certification claims.
    Cached in PostgreSQL `suppliers.credibility_profile` so repeat views cost 0 tokens.
    """
    meta = supplier.profile_metadata or {}
    profile = normalize_credibility_profile(
        supplier.credibility_profile,
        supplier_type=supplier.supplier_type,
        gstin=meta.get("gstin"),
    )

    if profile.get("public_check_cached_at") and not force_refresh:
        return {
            "supplier_id": supplier.id,
            "cached": True,
            "search_provider": profile.get("public_check_provider"),
            "search_query": profile.get("public_check_query"),
            "credibility_profile": profile,
            "supplier": supplier,
        }

    query = build_credibility_search_query(supplier.name, supplier.cluster)
    search_results, search_provider = search_indian_suppliers_web(
        query, max_results=MAX_SEARCH_RESULTS
    )

    extracted = (
        extract_credibility_signals_batch(
            search_results,
            supplier_name=supplier.name,
            cluster=supplier.cluster,
        )
        if search_results
        else PublicCredibilityExtractionResult()
    )

    # Preserve non-public_source entries (e.g., demo_preset / supplier_declared)
    kept_expos = [
        item
        for item in profile["expos_and_councils"]
        if item.get("verification_tier") != "public_source"
    ]
    seen_expo_keys = {
        (str(item.get("name", "")).lower(), str(item.get("source_url") or ""))
        for item in kept_expos
    }
    for item in extracted.expos_and_councils:
        key = (str(item.get("name", "")).lower(), str(item.get("source_url") or ""))
        if key not in seen_expo_keys:
            kept_expos.append(item)
            seen_expo_keys.add(key)

    kept_certs = [
        item
        for item in profile["certifications"]
        if item.get("verification_tier") != "public_source"
    ]
    existing_cert_types = {
        str(item.get("cert_type", "")).strip().lower() for item in kept_certs
    }
    for claim in extracted.claimed_certifications:
        ctype = str(claim.get("cert_type") or "").strip()
        if not ctype or ctype.lower() in existing_cert_types:
            continue
        existing_cert_types.add(ctype.lower())
        kept_certs.append(
            {
                "cert_type": ctype,
                "cert_number": claim.get("cert_number"),
                "issuer": claim.get("issuer"),
                "entity_name_on_cert": None,
                "expiry_date": None,
                "is_expired": False,
                "entity_name_matches_supplier": None,
                "source_artifact_id": None,
                "source_url": claim.get("source_url"),
                "verification_tier": "public_source",
                "status": "public_claim",
            }
        )

    legal = dict(profile["legal_identity"])
    if extracted.iec_status == "registered_public" and legal.get("iec_status") == "unverified":
        legal["iec_status"] = "registered_public"

    if extracted.gstin and not legal.get("gstin"):
        gst_res = validate_gstin(extracted.gstin)
        if gst_res.valid:
            legal["gstin"] = gst_res.gstin
            legal["gstin_valid_checksum"] = True

    now_iso = datetime.now(timezone.utc).isoformat()
    if not search_results:
        notes = "No public expo or export council listings returned in web search."
    elif not extracted.expos_and_councils and not extracted.claimed_certifications:
        notes = (
            f"Searched {len(search_results)} public result(s) via {search_provider}; "
            "no explicit AEPC/FIEO/Bharat Tex or certificate mentions found."
        )
    else:
        notes = (
            f"Found {len(extracted.expos_and_councils)} expo/council signal(s) "
            f"and {len(extracted.claimed_certifications)} public cert mention(s) via {search_provider}."
        )

    updated_profile = {
        "legal_identity": legal,
        "expos_and_councils": kept_expos,
        "certifications": kept_certs,
        "physical_verification": profile["physical_verification"],
        "public_check_cached_at": now_iso,
        "public_check_provider": search_provider,
        "public_check_query": query,
        "public_check_notes": notes,
    }

    supplier.credibility_profile = updated_profile
    if supplier.project_id is not None:
        db.add(
            AuditEvent(
                project_id=supplier.project_id,
                supplier_id=supplier.id,
                event_type="credibility_checked",
                actor="system_discovery",
                summary=f"Checked public trade expo & export council signals for {supplier.name}: {notes}",
                payload={
                    "search_provider": search_provider,
                    "search_query": query,
                    "expos_found": len(extracted.expos_and_councils),
                    "certs_mentioned": len(extracted.claimed_certifications),
                },
            )
        )
    db.flush()

    return {
        "supplier_id": supplier.id,
        "cached": False,
        "search_provider": search_provider,
        "search_query": query,
        "credibility_profile": updated_profile,
        "supplier": supplier,
    }
