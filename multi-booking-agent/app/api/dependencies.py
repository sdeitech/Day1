"""FastAPI dependencies: authenticated user, dev-only guard."""
from __future__ import annotations

import jwt
from fastapi import Depends, Header, HTTPException

from app.config import get_settings
from app.db import conn, one
from app.security.authentication import decode_token


async def current_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, detail={"code": "UNAUTHENTICATED", "detail": "Missing bearer token."})
    try:
        claims = decode_token(authorization.split(" ", 1)[1])
    except jwt.PyJWTError:
        raise HTTPException(401, detail={"code": "UNAUTHENTICATED", "detail": "Invalid or expired token."})
    async with conn() as c:
        user = await one(c, "SELECT * FROM users WHERE id=%(id)s AND tenant_id=%(t)s",
                         {"id": claims["sub"], "t": claims["tid"]})
    if user is None:
        raise HTTPException(401, detail={"code": "UNAUTHENTICATED", "detail": "Unknown user."})
    return user


def dev_only() -> None:
    if not get_settings().is_dev:
        raise HTTPException(404, detail={"code": "NOT_FOUND", "detail": "Not found."})


CurrentUser = Depends(current_user)
DevOnly = Depends(dev_only)
