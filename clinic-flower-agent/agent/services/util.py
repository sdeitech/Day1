"""Shared helpers for the mock providers: clock, distance, failure injection."""

from __future__ import annotations

import math
import random
import threading
from datetime import date, datetime, timedelta, timezone, tzinfo
from typing import Callable

from .base import ServiceError, TransientServiceError

try:  # zoneinfo needs the `tzdata` package on Windows
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore


def resolve_tz(name: str | None) -> tzinfo:
    if name and ZoneInfo is not None:
        try:
            return ZoneInfo(name)
        except Exception:
            pass
    if name in (None, "", "Asia/Kolkata"):
        return timezone(timedelta(hours=5, minutes=30), "IST")
    return timezone.utc


class Clock:
    """Injectable clock so tests (and demos) can pin 'now'."""

    def __init__(self, tz_name: str = "Asia/Kolkata", fixed_now: datetime | None = None):
        self.tz_name = tz_name
        self.tz = resolve_tz(tz_name)
        self._fixed = fixed_now

    def now(self) -> datetime:
        if self._fixed is not None:
            return self._fixed.astimezone(self.tz) if self._fixed.tzinfo else self._fixed.replace(tzinfo=self.tz)
        return datetime.now(self.tz)

    def today(self) -> date:
        return self.now().date()


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 2)


def parse_date(value: str, field: str = "date") -> date:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ServiceError(f"Invalid {field} '{value}'. Use YYYY-MM-DD.", code="invalid_argument")


class FailureInjector:
    """Raises TransientServiceError on a fraction of calls, to exercise retry paths."""

    def __init__(self, rate: float = 0.0, seed: int | None = None):
        self.rate = max(0.0, min(rate, 1.0))
        self._rng = random.Random(seed)
        self._lock = threading.Lock()

    def maybe_fail(self, operation: str) -> None:
        if self.rate <= 0:
            return
        with self._lock:
            roll = self._rng.random()
        if roll < self.rate:
            raise TransientServiceError(f"Mock upstream timeout during {operation}")


def with_failures(op: str) -> Callable:
    """Decorator for provider methods: consult self.failures before running."""

    def deco(fn: Callable) -> Callable:
        def wrapper(self, *args, **kwargs):
            self.failures.maybe_fail(op)
            return fn(self, *args, **kwargs)

        wrapper.__name__ = fn.__name__
        wrapper.__doc__ = fn.__doc__
        return wrapper

    return deco
