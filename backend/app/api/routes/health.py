from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import get_sessionmaker
from app.sessions.store import get_redis

router = APIRouter(tags=["health"])


@router.get("/api/health")
async def health():
    checks = {"database": "ok", "redis": "ok"}
    try:
        async with get_sessionmaker()() as db:
            await db.execute(text("SELECT 1"))
    except Exception as exc:  # pragma: no cover
        checks["database"] = f"error: {type(exc).__name__}"
    try:
        await get_redis().ping()
    except Exception as exc:  # pragma: no cover
        checks["redis"] = f"error: {type(exc).__name__}"
    settings = get_settings()
    checks["ai_configured"] = settings.ai_configured
    checks["providers"] = {"llm": settings.llm_provider, "stt": settings.stt_provider, "tts": settings.tts_provider}
    healthy = checks["database"] == "ok" and checks["redis"] == "ok"
    return JSONResponse({"status": "ok" if healthy else "degraded", **checks}, status_code=200 if healthy else 503)
