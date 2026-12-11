"""Clinic-timezone aware date/time helpers."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

TIME_WINDOWS: dict[str, tuple[time, time]] = {
    "morning": (time(0, 0), time(12, 0)),
    "afternoon": (time(12, 0), time(17, 0)),
    "evening": (time(17, 0), time(23, 59, 59)),
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def clinic_now(tz: str) -> datetime:
    return datetime.now(ZoneInfo(tz))


def local_day_bounds(day: date, tz: str) -> tuple[datetime, datetime]:
    zone = ZoneInfo(tz)
    start = datetime.combine(day, time.min, tzinfo=zone)
    return start, start + timedelta(days=1)


def to_local(dt: datetime, tz: str) -> datetime:
    return dt.astimezone(ZoneInfo(tz))


def spoken_time(dt: datetime) -> str:
    """10:30 AM style string."""
    return dt.strftime("%I:%M %p").lstrip("0")


def spoken_date(dt: datetime | date) -> str:
    """Friday, 12 December 2026."""
    return f"{dt.strftime('%A')}, {dt.day} {dt.strftime('%B %Y')}"


def parse_iso_date(value: str) -> date:
    return date.fromisoformat(value.strip()[:10])
