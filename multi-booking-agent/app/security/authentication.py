"""JWT authentication. Dev login issues tokens locally (dev/test only); production uses an external IdP."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from app.config import get_settings

ALGORITHM = "HS256"


def issue_token(user: dict[str, Any]) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    claims = {"sub": str(user["id"]), "tid": str(user["tenant_id"]), "roles": list(user["roles"]),
              "iat": now, "exp": now + timedelta(minutes=s.jwt_ttl_minutes), "iss": "booking-agent-dev"}
    return jwt.encode(claims, s.jwt_secret, algorithm=ALGORITHM)


def decode_token(token: str) -> dict[str, Any]:
    return jwt.decode(token, get_settings().jwt_secret, algorithms=[ALGORITHM], issuer="booking-agent-dev",
                      options={"require": ["sub", "tid", "exp"]})
