"""Cryptographic binding between a confirmation card and booking details.

The hash covers every field the user was shown. If anything changes - price,
address, date, quantity, doctor - the hash changes, the Confirm click is
rejected, and a fresh confirmation card must be issued and clicked again.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from typing import Any

from app.config import get_settings


def _canonical(value: Any) -> Any:
    if isinstance(value, Decimal):
        return f"{value:.2f}"
    if isinstance(value, dict):
        return {str(k): _canonical(v) for k, v in sorted(value.items())}
    if isinstance(value, (list, tuple)):
        return [_canonical(v) for v in value]
    if isinstance(value, (datetime,)):
        return value.isoformat()
    return value


def compute_confirmation_hash(
    *,
    user_id: int,
    domain: str,
    details: dict[str, Any],
    items: list[dict[str, Any]],
    total_amount: Decimal,
    currency: str,
) -> str:
    """Deterministic SHA-256 over the canonical booking payload."""
    payload = _canonical(
        {
            "user_id": user_id,
            "domain": domain,
            "details": details,
            "items": [
                {
                    "sku": i["sku"],
                    "quantity": int(i["quantity"]),
                    "unit_price": Decimal(str(i["unit_price"])),
                }
                for i in items
            ],
            "total_amount": Decimal(str(total_amount)),
            "currency": currency,
        }
    )
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return sha256(blob.encode("utf-8")).hexdigest()


def confirmation_expiry() -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=get_settings().confirmation_ttl_seconds)
