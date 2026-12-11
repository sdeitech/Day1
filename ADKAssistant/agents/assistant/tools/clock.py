"""The get_current_time tool."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from . import places


def _describe(now: datetime, place: str, timezone: str) -> dict:
    offset = now.strftime("%z")
    return {
        "status": "success",
        "place": place,
        "timezone": timezone,
        "date": now.date().isoformat(),
        "weekday": now.strftime("%A"),
        "time": now.strftime("%H:%M"),
        "utc_offset": f"{offset[:3]}:{offset[3:]}",
    }


def get_current_time(city: str = "", country: str = "") -> dict:
    """Gets the current date, weekday and time, for the user or for any city.

    Use it to answer time questions, and to work out what "today", "tonight" or "this Saturday"
    mean before searching for showtimes.

    Args:
        city: A city name such as "Tokyo", or an IANA time zone such as "Asia/Tokyo".
            Leave empty for the user's own local time.
        country: Optional country name or two-letter code to pick the right city, such as "US".

    Returns:
        A dict with status, place, timezone, date (YYYY-MM-DD), weekday, time (24-hour HH:MM)
        and utc_offset, or status "error" with an error_message.
    """
    city = city.strip()
    if not city:
        now = datetime.now().astimezone()
        return _describe(now, "the user's location", now.tzname() or "local")

    if "/" in city:  # looks like an IANA time zone
        try:
            return _describe(datetime.now(ZoneInfo(city)), city, city)
        except (ZoneInfoNotFoundError, ValueError):
            return {"status": "error", "error_message": f'"{city}" is not a known time zone.'}

    try:
        place, others = places.find_place(city, country)
    except places.PlaceNotFound as error:
        return {"status": "error", "error_message": str(error)}
    except httpx.HTTPError:
        return {"status": "error", "error_message": "The place lookup service could not be reached. Try again later."}

    result = _describe(datetime.now(ZoneInfo(place.timezone)), place.label, place.timezone)
    if others:
        result["other_places_with_this_name"] = others
    return result
