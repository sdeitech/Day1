"""Real, live weather via the free Open-Meteo API (https://open-meteo.com).

No API key, no signup, no billing account — genuinely free and keyless,
unlike Google's weather/places APIs. Used by the hotel domain's
`get_weather` tool so the "Weather-Based Hotel Booking Agent" use case
is actually weather-based, not a fake deterministic-hash stand-in.

Two real HTTP calls: Open-Meteo's own geocoding API (city name -> lat/
lon) and its forecast API (lat/lon + date -> conditions). Both can fail
transiently (network, rate limit) — those raise `TransientToolError` so
`core/tool_registry.py`'s retry mechanism applies, exactly like the
Calendly integration.
"""

from __future__ import annotations

import httpx

from ..core.tool_registry import TransientToolError

_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
_TIMEOUT_SECONDS = 8.0

_WEATHER_CODE_DESCRIPTIONS = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm",
}


def _get(url: str, params: dict) -> dict:
    try:
        response = httpx.get(url, params=params, timeout=_TIMEOUT_SECONDS)
    except httpx.TimeoutException as exc:
        raise TransientToolError(f"Open-Meteo request timed out: {exc}") from exc
    except httpx.TransportError as exc:
        raise TransientToolError(f"Open-Meteo connection error: {exc}") from exc

    if response.status_code in (429, 500, 502, 503, 504):
        raise TransientToolError(f"Open-Meteo returned {response.status_code}: {response.text[:200]}")
    if response.status_code >= 400:
        raise RuntimeError(f"Open-Meteo error {response.status_code}: {response.text[:200]}")
    return response.json()


def geocode_city(city: str) -> dict | None:
    """Real geocoding lookup. Returns None if the city isn't found (not
    an error — a genuinely unknown/misspelled place name)."""
    body = _get(_GEOCODE_URL, {"name": city, "count": 1})
    results = body.get("results") or []
    if not results:
        return None
    first = results[0]
    return {
        "name": first["name"],
        "country": first.get("country"),
        "latitude": first["latitude"],
        "longitude": first["longitude"],
    }


def get_forecast(city: str, forecast_date: str) -> dict:
    """Real forecast for one city/date. Open-Meteo's free tier forecasts
    roughly 16 days ahead; a date outside that range returns
    `status: "unavailable"` with a clear reason, never a fabricated
    guess at the weather."""
    location = geocode_city(city)
    if location is None:
        return {"status": "error", "error": f"Could not find a location named {city!r}"}

    body = _get(
        _FORECAST_URL,
        {
            "latitude": location["latitude"],
            "longitude": location["longitude"],
            "daily": "weathercode,temperature_2m_max,temperature_2m_min",
            "timezone": "auto",
        },
    )
    daily = body.get("daily", {})
    dates = daily.get("time", [])
    if forecast_date not in dates:
        return {
            "status": "unavailable",
            "city": location["name"],
            "date": forecast_date,
            "error": (
                f"No forecast available for {forecast_date} — Open-Meteo's free "
                "forecast only covers a limited range ahead of today."
            ),
        }

    index = dates.index(forecast_date)
    code = daily["weathercode"][index]
    return {
        "status": "ok",
        "city": location["name"],
        "date": forecast_date,
        "condition": _WEATHER_CODE_DESCRIPTIONS.get(code, f"Weather code {code}"),
        "temp_c_min": daily["temperature_2m_min"][index],
        "temp_c_max": daily["temperature_2m_max"][index],
    }
