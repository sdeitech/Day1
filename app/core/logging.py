"""Structured JSON audit logger with automatic secret and sensitive-field redaction."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

SECRET_KEYS = {"api_key", "gemini_api_key", "authorization", "password", "token", "secret"}
PHONE_RE = re.compile(r"\b(\+?\d[\d\s-]{6,}\d)\b")


def redact_value(key: str, value: Any) -> Any:
    """Redact secrets and mask phone/contact patterns in logs."""
    if key.lower() in SECRET_KEYS:
        return "***REDACTED***"
    if isinstance(value, dict):
        return {k: redact_value(k, v) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_value(key, v) for v in value]
    if isinstance(value, str) and key.lower() in {"contact", "phone", "patient_contact", "customer_contact"}:
        return PHONE_RE.sub("***MASKED***", value)
    return value


class AuditLogger:
    """Structured event logger for agent lifecycle, guardrails, and tool invocations."""

    def __init__(self, name: str = "agent_framework") -> None:
        self._logger = logging.getLogger(name)
        if not self._logger.handlers:
            handler = logging.StreamHandler()
            handler.setFormatter(logging.Formatter("%(message)s"))
            self._logger.addHandler(handler)
            self._logger.setLevel(logging.INFO)
        self.events: list[dict[str, Any]] = []

    def log(self, event: str, **fields: Any) -> dict[str, Any]:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "event": event,
            **{k: redact_value(k, v) for k, v in fields.items()},
        }
        self.events.append(payload)
        self._logger.info(json.dumps(payload, default=str))
        return payload
