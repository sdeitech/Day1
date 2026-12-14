"""Health and readiness probes."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.agent.llm import active_provider
from app.db import get_db
from app.schemas import HealthOut

router = APIRouter(tags=["health"])

VERSION = "1.0.0"


@router.get("/healthz", response_model=HealthOut, summary="Liveness + database check")
def healthz(db: Session = Depends(get_db)) -> HealthOut:
    try:
        db.execute(text("SELECT 1"))
        database = "ok"
    except Exception:  # noqa: BLE001 - the probe must always answer
        database = "unavailable"
    return HealthOut(
        status="ok" if database == "ok" else "degraded",
        database=database,
        ai_mode=active_provider() or "offline",
        version=VERSION,
    )


@router.get("/readyz", response_model=HealthOut, summary="Readiness probe")
def readyz(db: Session = Depends(get_db)) -> HealthOut:
    return healthz(db)
