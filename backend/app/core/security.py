"""Session tokens (HMAC-signed) and staff API-key authentication."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _sign(secret: str, payload: str) -> str:
    return _b64(hmac.new(secret.encode(), payload.encode(), hashlib.sha256).digest())


def create_session_token(session_id: str, settings: Settings | None = None) -> str:
    settings = settings or get_settings()
    expires = int(time.time()) + settings.session_token_ttl_seconds
    payload = f"{session_id}.{expires}"
    return f"{payload}.{_sign(settings.secret_key, payload)}"


def verify_session_token(token: str | None, settings: Settings | None = None) -> str | None:
    """Return the session id if the token is authentic and unexpired, else None."""
    if not token:
        return None
    settings = settings or get_settings()
    try:
        session_id, expires, signature = token.rsplit(".", 2)
    except ValueError:
        return None
    expected = _sign(settings.secret_key, f"{session_id}.{expires}")
    if not hmac.compare_digest(expected, signature):
        return None
    if not expires.isdigit() or int(expires) < time.time():
        return None
    return session_id


_bearer = HTTPBearer(auto_error=False)


async def require_session(
    x_session_token: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> str:
    session_id = verify_session_token(x_session_token, settings)
    if not session_id:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token")
    return session_id


async def require_staff(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    settings: Settings = Depends(get_settings),
) -> str:
    if not creds or not secrets.compare_digest(creds.credentials, settings.staff_api_key):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Staff API key required")
    return "staff"
