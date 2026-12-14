"""Dev-only authentication helpers.

The MVP has no passwords: a display name is exchanged for an HMAC-SHA256 signed
bearer token. This is explicitly NOT production authentication, but it is
tamper-proof, so one user can never read another user's bookings by editing a
token payload.
"""
from __future__ import annotations

import base64
import hmac
import json
import time
from hashlib import sha256
from typing import Any, Optional

from app.config import get_settings


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _b64d(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def issue_token(user_id: int, display_name: str) -> str:
    settings = get_settings()
    payload = {
        "sub": user_id,
        "name": display_name,
        "exp": int(time.time()) + settings.token_ttl_seconds,
    }
    body = _b64e(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode())
    sig = hmac.new(settings.auth_secret.encode(), body.encode(), sha256).digest()
    return f"{body}.{_b64e(sig)}"


def verify_token(token: str) -> Optional[dict[str, Any]]:
    """Return the token payload, or None if it is malformed/forged/expired."""
    settings = get_settings()
    try:
        body, sig = token.split(".", 1)
        expected = hmac.new(settings.auth_secret.encode(), body.encode(), sha256).digest()
        if not hmac.compare_digest(_b64d(sig), expected):
            return None
        payload = json.loads(_b64d(body))
    except Exception:
        return None
    if not isinstance(payload, dict) or int(payload.get("exp", 0)) < int(time.time()):
        return None
    return payload
