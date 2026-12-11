"""Structured JSON audit/event logging.

Logs operational events (session lifecycle, message handling outcomes,
auth/rate-limit rejections) as single-line JSON to a dedicated logger,
so they can be shipped to any log aggregator unchanged. Deliberately
logs only identifiers and status values, never conversation text or
booking slot contents (name, phone, dates, etc.) — see
Security_Considerations.md's data-protection section for why: this
project's domains only ever hold synthetic demo data today, but the
logging shape is written as if that were real PHI/PII, since that is
the bar a clinical deployment must meet regardless of what the demo
data actually is.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Any

logger = logging.getLogger("booking_agent.audit")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


def new_request_id() -> str:
    return uuid.uuid4().hex


def log_event(event: str, **fields: Any) -> None:
    """Emit one audit event as a single JSON line.

    `fields` must never include raw conversation text, slot values, or
    API key material — pass only ids, booleans, counts, and enum-like
    status strings.
    """
    record = {"ts": time.time(), "event": event, **fields}
    logger.info(json.dumps(record, default=str))
