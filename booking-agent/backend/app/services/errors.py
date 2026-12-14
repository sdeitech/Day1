"""Domain errors mapped to structured HTTP responses."""
from __future__ import annotations

from typing import Any, Optional


class BookingError(Exception):
    """An error the client can act on, carrying a stable machine-readable code."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        data: Optional[dict[str, Any]] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.data = data or {}
