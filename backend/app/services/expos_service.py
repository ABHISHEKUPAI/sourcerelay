"""
Daily-cached Indian Trade Expos & Buyer-Seller Meet service.

Cost & Reliability Guardrails:
1. Serves cached PostgreSQL `trade_expos` rows (< 24h old) in ~20 ms at 0 tokens.
2. When stale or `force_refresh=True`, runs 1 lightweight Tavily/ddgs search
   (max 5 snippets <= 250 chars) + 1 batched `sarvam-105b` JSON extraction.
3. Falls back gracefully to curated recurring official Indian trade expos if
   search is unavailable or returns no valid URLs.
"""

from datetime import datetime, timedelta, timezone
import logging
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db.models import TradeExpo
from app.sarvam.reasoning import extract_trade_expos_batch
from app.services.supplier_discovery import MAX_SEARCH_RESULTS, search_indian_suppliers_web

logger = logging.getLogger(__name__)

ALLOWED_EXPO_CATEGORIES: set[str] = {
    "all",
    "apparel",
    "packaging",
    "engineering",
    "handicrafts",
}

EXPO_CACHE_TTL = timedelta(hours=24)

FALLBACK_EXPOS: list[dict[str, Any]] = [
    {
        "categories": {"all", "apparel"},
        "name": "Bharat Tex",
        "dates_text": "Check official site (Annual Feb edition)",
        "city": "New Delhi (Bharat Mandapam)",
        "organizer": "Ministry of Textiles & Textile EPCs (AEPC / TEXPROCIL)",
        "summary": "India's flagship global textile & apparel mega-expo connecting Tiruppur, Surat, and Ludhiana mills with international buyers.",
        "source_url": "https://www.bharat-tex.com",
    },
    {
        "categories": {"all", "handicrafts"},
        "name": "IHGF Delhi Fair",
        "dates_text": "Check official site (Spring & Autumn editions)",
        "city": "Greater Noida, Delhi NCR",
        "organizer": "EPCH (Export Promotion Council for Handicrafts)",
        "summary": "Asia's premier home, lifestyle, metalware, and handicraft sourcing fair featuring Moradabad and Jaipur exporters.",
        "source_url": "https://www.ihgfdelhifair.in",
    },
    {
        "categories": {"all", "packaging"},
        "name": "India Packaging Show / PackPlus",
        "dates_text": "Check official site",
        "city": "New Delhi / Mumbai",
        "organizer": "RX India / Packaging Industry Partners",
        "summary": "Corrugated boxes, sustainable mailers, flexible laminates, and automated packaging machinery showcase.",
        "source_url": "https://www.packplus.in",
    },
    {
        "categories": {"all", "engineering"},
        "name": "ENGIMACH",
        "dates_text": "Check official site",
        "city": "Gandhinagar, Gujarat",
        "organizer": "K And D Communication / Engineering Clusters",
        "summary": "Precision CNC machining, industrial hardware, tooling, and automation trade show across Indian MSME clusters.",
        "source_url": "https://www.engimach.com",
    },
    {
        "categories": {"all", "apparel", "packaging", "engineering", "handicrafts"},
        "name": "FIEO Buyer-Seller Meets & Trade Fairs",
        "dates_text": "Check official site (Monthly calendar)",
        "city": "Pan-India Export Hubs",
        "organizer": "FIEO (Federation of Indian Export Organisations)",
        "summary": "Apex government-backed B2B matchmaking connecting verified Indian MSME exporters with global importers.",
        "source_url": "https://www.fieo.org",
    },
]


def _normalize_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def build_expo_search_query(category: str) -> str:
    label = "Indian manufacturing B2B" if category == "all" else category
    return f"{label} trade expo exhibition India 2027 dates registration"


def _fallback_rows_for_category(category: str) -> list[dict[str, str]]:
    matched = [
        {
            "name": item["name"],
            "dates_text": item["dates_text"],
            "city": item["city"],
            "organizer": item["organizer"],
            "summary": item["summary"],
            "source_url": item["source_url"],
        }
        for item in FALLBACK_EXPOS
        if category in item["categories"]
    ]
    return matched or [
        {
            "name": item["name"],
            "dates_text": item["dates_text"],
            "city": item["city"],
            "organizer": item["organizer"],
            "summary": item["summary"],
            "source_url": item["source_url"],
        }
        for item in FALLBACK_EXPOS[:3]
    ]


def get_trade_expos(
    db: Session,
    *,
    category: str = "all",
    force_refresh: bool = False,
) -> dict[str, Any]:
    """
    Return daily-cached Indian trade expos for `category` from PostgreSQL,
    refreshing via Tavily/ddgs + single-batch `sarvam-105b` only when cache
    is missing, >= 24h old, or `force_refresh=True`.
    """
    normalized_cat = str(category or "all").strip().lower()
    if normalized_cat not in ALLOWED_EXPO_CATEGORIES:
        raise ValueError(
            f"Unsupported category '{category}'. Choose from: {', '.join(sorted(ALLOWED_EXPO_CATEGORIES))}."
        )

    existing = list(
        db.scalars(
            select(TradeExpo)
            .where(TradeExpo.category == normalized_cat)
            .order_by(TradeExpo.fetched_at.desc(), TradeExpo.name.asc())
        ).all()
    )

    now = datetime.now(timezone.utc)
    if existing and not force_refresh:
        latest_fetched = max(_normalize_utc(row.fetched_at) for row in existing)
        if (now - latest_fetched) < EXPO_CACHE_TTL:
            return {
                "category": normalized_cat,
                "cached": True,
                "is_fallback": any(row.is_fallback for row in existing),
                "fetched_at": latest_fetched,
                "expos": existing,
            }

    query = build_expo_search_query(normalized_cat)
    extracted_expos: list[dict[str, str]] = []
    try:
        search_results, _provider = search_indian_suppliers_web(
            query, max_results=MAX_SEARCH_RESULTS
        )
        if search_results:
            extracted_expos = extract_trade_expos_batch(
                search_results, category=normalized_cat
            )
    except Exception as exc:
        logger.warning("Live expo refresh failed (%s); serving fallback expos.", exc)
        extracted_expos = []

    is_fallback = False
    if not extracted_expos:
        extracted_expos = _fallback_rows_for_category(normalized_cat)
        is_fallback = True

    db.execute(delete(TradeExpo).where(TradeExpo.category == normalized_cat))
    new_rows: list[TradeExpo] = []
    for item in extracted_expos:
        row = TradeExpo(
            category=normalized_cat,
            name=item["name"],
            dates_text=item["dates_text"],
            city=item["city"],
            organizer=item["organizer"],
            summary=item["summary"],
            source_url=item["source_url"],
            is_fallback=is_fallback,
            fetched_at=now,
        )
        db.add(row)
        new_rows.append(row)

    db.flush()
    return {
        "category": normalized_cat,
        "cached": False,
        "is_fallback": is_fallback,
        "fetched_at": now,
        "expos": new_rows,
    }
