"""Shared validation helpers reused by every domain's mock service."""

from __future__ import annotations

import re
from datetime import date, datetime

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")


class ValidationError(ValueError):
    """Raised when a tool receives an invalid parameter."""


def validate_date(value: str, *, allow_past: bool = False) -> str:
    if not _DATE_RE.match(value):
        raise ValidationError(f"Date must be in YYYY-MM-DD format, got {value!r}")
    try:
        parsed = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError as exc:
        raise ValidationError(f"{value!r} is not a valid calendar date") from exc
    if not allow_past and parsed < date.today():
        raise ValidationError(f"{value!r} is in the past")
    return value


def validate_time(value: str) -> str:
    if not _TIME_RE.match(value):
        raise ValidationError(f"Time must be in 24-hour HH:MM format, got {value!r}")
    return value


def validate_date_range(check_in: str, check_out: str) -> tuple[str, str]:
    validate_date(check_in)
    validate_date(check_out, allow_past=False)
    if check_out <= check_in:
        raise ValidationError("check_out must be after check_in")
    return check_in, check_out
