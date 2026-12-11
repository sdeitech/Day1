"""Redaction of sensitive values for logs and stored event data."""
from __future__ import annotations

import re

_PATTERNS = [
    (re.compile(r"\b(?:\d[ -]?){13,19}\b"), "[REDACTED_CARD]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"), "[REDACTED_EMAIL]"),
    (re.compile(r"(?<!\d)(?:\+?\d{1,3}[ -]?)?\d{10}(?!\d)"), "[REDACTED_PHONE]"),
    (re.compile(r"sk-ant-[A-Za-z0-9_-]+"), "[REDACTED_KEY]"),
]


def redact_text(text: str) -> str:
    for pattern, repl in _PATTERNS:
        text = pattern.sub(repl, text)
    return text


SENSITIVE_KEYS = {"address", "delivery_address", "recipient_name", "patient_name", "provider_token", "phone"}


def redact_dict(data: dict) -> dict:
    out: dict = {}
    for k, v in data.items():
        if k in SENSITIVE_KEYS:
            out[k] = "[REDACTED]"
        elif isinstance(v, dict):
            out[k] = redact_dict(v)
        elif isinstance(v, str):
            out[k] = redact_text(v)
        else:
            out[k] = v
    return out
