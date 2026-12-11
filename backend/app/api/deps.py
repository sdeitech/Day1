from __future__ import annotations

import time

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.models import Clinic
from app.services.clinic_service import get_clinic
from app.sessions.store import get_redis


async def current_clinic(db: AsyncSession = Depends(get_db), settings: Settings = Depends(get_settings)) -> Clinic:
    return await get_clinic(db, settings.clinic_code)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


async def check_rate_limit(key: str, limit: int, window: int = 60) -> bool:
    """Fixed-window limiter in Redis. Returns True if the request is allowed."""
    bucket = f"clinic_voice:rl:{key}:{int(time.time() // window)}"
    redis = get_redis()
    count = await redis.incr(bucket)
    if count == 1:
        await redis.expire(bucket, window + 5)
    return count <= limit


async def rate_limited(request: Request, settings: Settings = Depends(get_settings)) -> None:
    if not await check_rate_limit(f"{request.url.path}:{client_ip(request)}", settings.rate_limit_per_minute):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many requests, please slow down.")
