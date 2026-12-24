"""Correlation IDs, structured JSON logs and redaction.

Logs carry what happened (provider, step, status, timing, error codes) and never what the document says.
Anything that still looks like a secret or personal data is masked before it is written.
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time
import uuid
from datetime import datetime, timezone

SECRETS = [
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}"), "[secret]"),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}"), "[secret]"),
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{8,}"), "Bearer [secret]"),
    (re.compile(r"(?i)\b(api[_-]?key|x-api-key|subscription-key|password|token)(\s*[=:]\s*)\S+"), r"\1\2[secret]"),
    (re.compile(r"\b[0-9a-f]{32}\b"), "[secret]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email]"),
    (re.compile(r"(?<![\w-])(?:\+\d{1,3}[\s-]?)?\d{5}[\s-]?\d{5}(?![\w-])"), "[number]"),  # phone numbers
    (re.compile(r"(?<![\w-])\d{11,}(?![\w-])"), "[number]"),                              # long ID or account numbers
]
ID_PATTERN = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def redact(value):
    if isinstance(value, str):
        for pattern, mask in SECRETS:
            value = pattern.sub(mask, value)
        return value
    if isinstance(value, dict):
        return {k: ("[secret]" if re.search(r"(?i)key|token|secret|password|authorization", str(k)) else redact(v)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact(v) for v in value]
    return value


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {"time": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "level": record.levelname, "event": redact(record.getMessage())}
        entry.update(redact(getattr(record, "fields", {})))
        return json.dumps(entry, default=str)


def logger(name: str = "extraction") -> logging.Logger:
    log = logging.getLogger(name)
    if not log.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        log.addHandler(handler)
        log.setLevel(logging.INFO)
        log.propagate = True
    return log


def new_id(given: str | None = None) -> str:
    """Use the caller's correlation ID if it is safe, otherwise make one."""
    return given if given and ID_PATTERN.fullmatch(given) else str(uuid.uuid4())


class Trace:
    """Everything about one request, kept for the audit trail and written as log events on the way."""

    def __init__(self, correlation_id: str, operation: str, log: logging.Logger | None = None):
        self.correlation_id, self.operation = correlation_id, operation
        self.log = log or logger()
        self.started = time.perf_counter()
        self.steps: list[dict] = []
        self.record: dict = {"correlation_id": correlation_id, "operation": operation, "status": "started"}

    def step(self, name: str, **fields) -> None:
        entry = {"step": name, "at_ms": int((time.perf_counter() - self.started) * 1000)} | redact(fields)
        self.steps.append(entry)
        self.log.info(name, extra={"fields": {"correlation_id": self.correlation_id, "operation": self.operation} | entry})

    def set(self, **fields) -> None:
        self.record.update(redact(fields))

    def finish(self, status: str) -> dict:
        self.record.update(status=status, duration_ms=int((time.perf_counter() - self.started) * 1000), steps=self.steps)
        self.step("finished", status=status, duration_ms=self.record["duration_ms"])
        return self.record
