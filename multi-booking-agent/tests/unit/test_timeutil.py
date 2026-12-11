from datetime import date, datetime, timezone

from app.core.timeutil import parse_time_pref, resolve_date

TZ = "Asia/Kolkata"
# Wednesday 10 Dec 2025, 10:00 IST
NOW = datetime(2025, 12, 10, 4, 30, tzinfo=timezone.utc)


def test_relative_days():
    assert resolve_date("tomorrow", TZ, NOW).value == date(2025, 12, 11)
    assert resolve_date("day after tomorrow", TZ, NOW).value == date(2025, 12, 12)
    assert resolve_date("today", TZ, NOW).value == date(2025, 12, 10)


def test_weekdays():
    assert resolve_date("next monday", TZ, NOW).value == date(2025, 12, 15)
    assert resolve_date("friday", TZ, NOW).value == date(2025, 12, 12)
    assert resolve_date("wednesday", TZ, NOW).value == date(2025, 12, 17)  # bare same weekday = next week


def test_timezone_matters():
    late_utc = datetime(2025, 12, 10, 20, 0, tzinfo=timezone.utc)  # already 11 Dec in India
    assert resolve_date("tomorrow", TZ, late_utc).value == date(2025, 12, 12)
    assert resolve_date("tomorrow", "UTC", late_utc).value == date(2025, 12, 11)


def test_ambiguous_and_invalid():
    assert resolve_date("this weekend", TZ, NOW).ambiguous
    assert resolve_date("5/6", TZ, NOW).ambiguous
    assert resolve_date("2025-12-01", TZ, NOW).error  # past
    assert resolve_date("31 feb", TZ, NOW).error


def test_month_names_roll_to_next_year():
    assert resolve_date("15 dec", TZ, NOW).value == date(2025, 12, 15)
    assert resolve_date("Jan 3rd", TZ, NOW).value == date(2026, 1, 3)


def test_time_preferences():
    assert parse_time_pref("morning")["start"] == "08:00"
    assert parse_time_pref("before 10 am")["end"] == "10:00"
    assert parse_time_pref("at 4:30 pm")["start"] == "16:30"
    assert parse_time_pref(None) is None
