"""Idempotency key generation and result caching."""

from __future__ import annotations

import hashlib
import json
from typing import Any


class IdempotencyManager:
    """Generates deterministic idempotency keys and caches completed sensitive operations."""

    def __init__(self) -> None:
        self._cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    def build_key(execution_id: str, tool_name: str, payload: dict[str, Any]) -> str:
        filtered = {k: v for k, v in payload.items() if k != "idempotency_key"}
        digest = hashlib.sha256(json.dumps(filtered, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:16]
        return f"idem-{execution_id}-{tool_name}-{digest}"

    def get(self, key: str) -> dict[str, Any] | None:
        val = self._cache.get(key)
        return dict(val) if val is not None else None

    def set(self, key: str, result: dict[str, Any]) -> None:
        self._cache[key] = dict(result)
