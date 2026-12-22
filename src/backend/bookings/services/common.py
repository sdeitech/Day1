"""Helpers shared by provider services."""
from __future__ import annotations

import secrets
import string
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.utils import timezone

from utils.env import env_int
from utils.errors import BusinessRuleError

_ALPHABET = string.ascii_uppercase + string.digits
MAX_DAYS_AHEAD = 60


def new_reference(prefix: str) -> str:
    return f"{prefix}-" + "".join(secrets.choice(_ALPHABET) for _ in range(6))


def hold_expiry() -> datetime:
    return timezone.now() + timedelta(minutes=env_int("BOOKING_HOLD_MINUTES", 15, minimum=1))


def to_local(dt: datetime) -> datetime:
    return timezone.localtime(dt)


def iso_local(dt: datetime | None) -> str | None:
    return to_local(dt).isoformat(timespec="minutes") if dt else None


def money(value: Decimal) -> str:
    return f"{value:.2f}"


def ensure_aware(dt: datetime) -> datetime:
    """Interpret naive datetimes in the business timezone."""
    if timezone.is_naive(dt):
        return timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def validate_booking_window(day: date, *, what: str) -> None:
    today = timezone.localdate()
    if day < today:
        raise BusinessRuleError(f"{what} date {day.isoformat()} is in the past (today is "
                                f"{today.isoformat()}).")
    if day > today + timedelta(days=MAX_DAYS_AHEAD):
        raise BusinessRuleError(f"{what} date {day.isoformat()} is more than {MAX_DAYS_AHEAD} "
                                "days ahead; bookings open 60 days in advance.")
