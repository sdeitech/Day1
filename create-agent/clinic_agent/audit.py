"""Structured audit log (JSON lines) for every agent action.

Security: the audit log records *what happened* (tool, outcome, record IDs),
never protected health information (names, phone numbers, DOB, visit reasons).
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

_LOGGER_NAME = "clinic_agent.audit"


def get_audit_logger(path: Path) -> logging.Logger:
    logger = logging.getLogger(_LOGGER_NAME)
    if not logger.handlers:
        path.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(path, maxBytes=5_000_000, backupCount=5, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(message)s"))
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
    return logger


class AuditLog:
    def __init__(self, logger: logging.Logger | None) -> None:
        self._logger = logger

    def event(self, session_id: str, event: str, **fields: Any) -> None:
        if self._logger is None:
            return
        record = {"ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                  "session": session_id, "event": event, **fields}
        self._logger.info(json.dumps(record, sort_keys=True, default=str))
