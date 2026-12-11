"""Deterministic date/time resolution in the user's timezone. Never done by the LLM."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

WEEKDAYS = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6,
            "mon": 0, "tue": 1, "tues": 1, "wed": 2, "thu": 3, "thur": 3, "thurs": 3, "fri": 4, "sat": 5, "sun": 6}
MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10,
          "nov": 11, "dec": 12}

_MONTH_RE = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*"
_WD_RE = r"(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)"

DATE_PATTERNS = [
    r"\bday after tomorrow\b", r"\btomorrow\b", r"\btoday\b", r"\btonight\b",
    r"\b(?:this|next|coming)?\s*weekend\b",
    r"\b\d{4}-\d{1,2}-\d{1,2}\b",
    rf"\b\d{{1,2}}(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH_RE}(?:\s+\d{{4}})?\b",
    rf"\b{_MONTH_RE}\s+\d{{1,2}}(?:st|nd|rd|th)?(?:,?\s+\d{{4}})?\b",
    r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b",
    rf"\b(?:next|this|coming|on)?\s*{_WD_RE}\b",
]
TIME_PATTERN = re.compile(
    r"\b(?:(before|after|by|at|around)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(morning|afternoon|evening)\b",
    re.IGNORECASE)


@dataclass
class ResolvedDate:
    value: date | None = None
    ambiguous: bool = False
    candidates: list[date] = field(default_factory=list)
    error: str | None = None


def today_in(tz: str, now_utc: datetime) -> date:
    return now_utc.astimezone(ZoneInfo(tz)).date()


def extract_date_text(text: str) -> str | None:
    lowered = text.lower()
    for p in DATE_PATTERNS:
        m = re.search(p, lowered)
        if m and m.group(0).strip():
            return m.group(0).strip()
    return None


def extract_time_text(text: str) -> str | None:
    m = TIME_PATTERN.search(text)
    return m.group(0).strip() if m else None


def _future_year(d_month: int, d_day: int, today: date, year: int | None) -> date:
    y = year or today.year
    d = date(y, d_month, d_day)
    if year is None and d < today:
        d = date(y + 1, d_month, d_day)
    return d


def resolve_date(text: str, tz: str, now_utc: datetime) -> ResolvedDate:
    t = text.lower().strip()
    today = today_in(tz, now_utc)
    try:
        result = _resolve(t, today)
    except ValueError:
        return ResolvedDate(error="That date does not exist. Please check it.")
    if result.value and result.value < today:
        return ResolvedDate(error=f"{result.value.isoformat()} is in the past. Please choose a future date.")
    return result


def _resolve(t: str, today: date) -> ResolvedDate:
    if "day after tomorrow" in t:
        return ResolvedDate(value=today + timedelta(days=2))
    if "tomorrow" in t:
        return ResolvedDate(value=today + timedelta(days=1))
    if "today" in t or "tonight" in t:
        return ResolvedDate(value=today)
    if "weekend" in t:
        days_to_sat = (5 - today.weekday()) % 7
        if today.weekday() == 6:
            return ResolvedDate(ambiguous=True, candidates=[today, today + timedelta(days=6)])
        sat = today + timedelta(days=days_to_sat)
        return ResolvedDate(ambiguous=True, candidates=[sat, sat + timedelta(days=1)])
    m = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", t)
    if m:
        return ResolvedDate(value=date(int(m.group(1)), int(m.group(2)), int(m.group(3))))
    m = re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH_RE}(?:\s+(\d{{4}}))?\b", t)
    if m:
        return ResolvedDate(value=_future_year(MONTHS[m.group(2)[:3]], int(m.group(1)), today,
                                               int(m.group(3)) if m.group(3) else None))
    m = re.search(rf"\b{_MONTH_RE}\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(\d{{4}}))?\b", t)
    if m:
        return ResolvedDate(value=_future_year(MONTHS[m.group(1)[:3]], int(m.group(2)), today,
                                               int(m.group(3)) if m.group(3) else None))
    m = re.search(r"\b(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\b", t)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        year = int(m.group(3)) if m.group(3) else None
        if year is not None and year < 100:
            year += 2000
        if a <= 12 and b <= 12 and a != b:
            # Day/month order is unclear: ask.
            return ResolvedDate(ambiguous=True, candidates=[_future_year(b, a, today, year), _future_year(a, b, today, year)])
        if a > 12:
            return ResolvedDate(value=_future_year(b, a, today, year))
        return ResolvedDate(value=_future_year(a, b, today, year))
    m = re.search(rf"\b(next|this|coming|on)?\s*{_WD_RE}\b", t)
    if m:
        prefix = (m.group(1) or "").strip()
        wd = WEEKDAYS[m.group(2)]
        days = (wd - today.weekday()) % 7
        if days == 0 and prefix != "this":
            days = 7
        return ResolvedDate(value=today + timedelta(days=days))
    return ResolvedDate()


def parse_time_pref(text: str | None) -> dict | None:
    """Returns a local time window {label, start, end} (HH:MM) or None."""
    if not text:
        return None
    m = TIME_PATTERN.search(text)
    if not m:
        return None
    if m.group(5):
        part = m.group(5).lower()
        windows = {"morning": ("08:00", "12:00"), "afternoon": ("12:00", "16:00"), "evening": ("16:00", "20:00")}
        start, end = windows[part]
        return {"label": part, "start": start, "end": end}
    qualifier = (m.group(1) or "at").lower()
    hour = int(m.group(2)) % 12 + (12 if m.group(4).lower() == "pm" else 0)
    minute = int(m.group(3) or 0)
    if hour > 23 or minute > 59:
        return None
    t = time(hour, minute)
    hhmm = t.strftime("%H:%M")
    if qualifier in ("before", "by"):
        return {"label": f"before {t.strftime('%I:%M %p')}", "start": "00:00", "end": hhmm}
    if qualifier == "after":
        return {"label": f"after {t.strftime('%I:%M %p')}", "start": hhmm, "end": "23:59"}
    end = (datetime.combine(date.today(), t) + timedelta(hours=1)).time().strftime("%H:%M")
    return {"label": f"around {t.strftime('%I:%M %p')}", "start": hhmm, "end": end}


def fmt_local(dt_utc: datetime, tz: str) -> str:
    local = dt_utc.astimezone(ZoneInfo(tz))
    return local.strftime("%a %d %b %Y, %I:%M %p ") + local.tzname()


def fmt_date(d: date) -> str:
    return d.strftime("%a %d %b %Y")


def fmt_money(minor: int | None, currency: str | None) -> str:
    if minor is None or currency is None:
        return "-"
    symbol = {"INR": "₹", "USD": "$", "EUR": "€"}.get(currency, currency + " ")
    return f"{symbol}{minor / 100:,.2f}"
