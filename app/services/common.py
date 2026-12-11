"""Helpers shared by the domain services."""
from __future__ import annotations

import re
import secrets
import sqlite3
import string
from datetime import date, datetime

_REF_ALPHABET = string.ascii_uppercase + string.digits


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def parse_iso_date(value: object) -> date | None:
    """Return a date for a strict `YYYY-MM-DD` string, else None."""
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip()):
        return None
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        return None


def normalize_time(value: object) -> str | None:
    """Normalise `14:30`, `2:30 pm`, `2pm`, `noon` ... to 24h `HH:MM`. Returns None if invalid."""
    if value is None:
        return None
    s = str(value).strip().lower().replace(".", "")
    if s in {"noon", "midday"}:
        return "12:00"
    m = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)?", s)
    if not m:
        return None
    hour, minute, meridiem = int(m.group(1)), int(m.group(2) or 0), m.group(3)
    if meridiem:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if meridiem == "pm" else 0)
    if hour > 23 or minute > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def new_reference(conn: sqlite3.Connection, table: str, column: str, prefix: str) -> str:
    """Generate a unique `<PREFIX>-XXXXXX` reference for `table.column`."""
    while True:
        ref = f"{prefix}-{''.join(secrets.choice(_REF_ALPHABET) for _ in range(6))}"
        if not conn.execute(f"SELECT 1 FROM {table} WHERE {column} = ?", (ref,)).fetchone():
            return ref


def clean(value: object) -> str | None:
    """Strip strings; turn blanks into None."""
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def error(message: str, field: str | None = None, **extra) -> dict:
    out = {"ok": False, "error": message}
    if field:
        out["field"] = field
    out.update(extra)
    return out
