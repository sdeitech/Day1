"""Natural-language date and time parsing for the offline intent parser."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

WEEKDAYS = {
    "monday": 0, "mon": 0, "tuesday": 1, "tue": 1, "tues": 1, "wednesday": 2, "wed": 2,
    "thursday": 3, "thu": 3, "thurs": 3, "friday": 4, "fri": 4, "saturday": 5, "sat": 5,
    "sunday": 6, "sun": 6,
}

MONTHS = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3, "april": 4,
    "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7, "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9, "october": 10, "oct": 10, "november": 11,
    "nov": 11, "december": 12, "dec": 12,
}


def today() -> date:
    return datetime.now(timezone.utc).date()


def _next_weekday(target: int, from_day: date) -> date:
    """The next occurrence of ``target`` strictly after ``from_day``.

    "next friday" and "this friday" both resolve to the upcoming Friday, which
    is the least surprising reading for a booking flow.
    """
    delta = (target - from_day.weekday()) % 7 or 7
    return from_day + timedelta(days=delta)


def parse_date(text: str, base: Optional[date] = None) -> Optional[date]:
    """Best-effort extraction of a single date from free text."""
    if not text:
        return None
    base = base or today()
    t = text.lower().strip()

    if re.search(r"\bday after tomorrow\b", t):
        return base + timedelta(days=2)
    if re.search(r"\btomorrow\b|\btmrw\b", t):
        return base + timedelta(days=1)
    if re.search(r"\btoday\b|\btonight\b", t):
        return base

    m = re.search(r"\bin (\d{1,2}) days?\b", t)
    if m:
        return base + timedelta(days=int(m.group(1)))

    m = re.search(r"\b(next|this|coming)\s+(" + "|".join(WEEKDAYS) + r")\b", t)
    if m:
        return _next_weekday(WEEKDAYS[m.group(2)], base)

    if re.search(r"\bnext week\b", t):
        return base + timedelta(days=7)

    # ISO: 2026-12-25
    m = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", t)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None

    # 25/12/2026 or 25-12 (day first)
    m = re.search(r"\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b", t)
    if m:
        day, month = int(m.group(1)), int(m.group(2))
        year = int(m.group(3)) if m.group(3) else base.year
        if year < 100:
            year += 2000
        try:
            candidate = date(year, month, day)
            if not m.group(3) and candidate < base:
                candidate = date(year + 1, month, day)
            return candidate
        except ValueError:
            return None

    # "25 dec", "dec 25", "25th of december"
    month_re = "|".join(MONTHS)
    m = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(" + month_re + r")\b", t)
    if not m:
        m2 = re.search(r"\b(" + month_re + r")\s+(\d{1,2})(?:st|nd|rd|th)?\b", t)
        if m2:
            month, day = MONTHS[m2.group(1)], int(m2.group(2))
        else:
            m3 = re.search(r"\b(" + "|".join(WEEKDAYS) + r")\b", t)
            if m3:
                return _next_weekday(WEEKDAYS[m3.group(1)], base)
            return None
    else:
        day, month = int(m.group(1)), MONTHS[m.group(2)]

    year = base.year
    ym = re.search(r"\b(20\d{2})\b", t)
    if ym:
        year = int(ym.group(1))
    try:
        candidate = date(year, month, day)
        if not ym and candidate < base:
            candidate = date(year + 1, month, day)
        return candidate
    except ValueError:
        return None


def parse_time_slot(text: str) -> Optional[str]:
    """Extract an HH:MM slot time from text like '4 pm', '16:30', 'at 10am'."""
    if not text:
        return None
    t = text.lower()
    m = re.search(r"\b(\d{1,2}):(\d{2})\s*(am|pm)?\b", t)
    if m:
        hour, minute = int(m.group(1)), int(m.group(2))
        ampm = m.group(3)
        if ampm == "pm" and hour < 12:
            hour += 12
        if ampm == "am" and hour == 12:
            hour = 0
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return f"{hour:02d}:{minute:02d}"
    m = re.search(r"\b(\d{1,2})\s*(am|pm)\b", t)
    if m:
        hour = int(m.group(1))
        if m.group(2) == "pm" and hour < 12:
            hour += 12
        if m.group(2) == "am" and hour == 12:
            hour = 0
        if 0 <= hour <= 23:
            return f"{hour:02d}:00"
    return None


def humanize(d: date) -> str:
    return d.strftime("%A, %d %B %Y")
