"""
Daily-cached Indian Trade Expos REST endpoint (`GET /api/expos`).
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.schemas.sourcing import TradeExpoListResponse
from app.services.expos_service import get_trade_expos

router = APIRouter(prefix="/api", tags=["expos"])


@router.get("/expos", response_model=TradeExpoListResponse)
def list_trade_expos(
    category: str = Query(default="all"),
    force_refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    """
    Return Indian trade expos for the requested category, serving from the
    24-hour PostgreSQL cache whenever fresh (0 tokens).
    """
    try:
        result = get_trade_expos(
            db,
            category=category,
            force_refresh=force_refresh,
        )
        db.commit()
        for row in result["expos"]:
            db.refresh(row)
        return result
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(exc)) from exc
