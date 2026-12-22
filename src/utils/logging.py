"""Logging helpers: PII masking so phone numbers / emails never hit logs."""
from __future__ import annotations

import logging
import re

_EMAIL_RE = re.compile(r"([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")
_PHONE_RE = re.compile(r"(?<!\w)(\+?\d[\d\s().-]{6,}\d)(?!\w)")


def mask_pii(text: str) -> str:
    """Mask e-mail addresses and phone numbers in free text."""
    if not text:
        return text
    text = _EMAIL_RE.sub(r"\1***@\2", text)
    return _PHONE_RE.sub(lambda m: "***" + re.sub(r"\D", "", m.group(1))[-2:], text)


class PIIMaskingFilter(logging.Filter):
    """Logging filter that masks PII in the fully rendered message."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:  # pragma: no cover - never break logging
            return True
        record.msg = mask_pii(rendered)
        record.args = ()
        return True


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
