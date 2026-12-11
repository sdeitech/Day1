"""The get_weather tool, using Open-Meteo's free forecast API (no key needed)."""

from __future__ import annotations

import httpx

from . import places

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

# WMO weather interpretation codes, as used by Open-Meteo.
WEATHER_CODES = {
    0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast",
    45: "fog", 48: "freezing fog",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "heavy freezing drizzle",
    61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain",
    71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
    80: "light rain showers", 81: "rain showers", 82: "violent rain showers",
    85: "light snow showers", 86: "heavy snow showers",
    95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
}


def _condition(code: int | None) -> str:
    return WEATHER_CODES.get(code, "unknown") if code is not None else "unknown"


def get_weather(city: str, country: str = "", days: int = 1) -> dict:
    """Gets the current weather and a daily forecast for a city.

    Args:
        city: A city name, such as "Delhi" or "London".
        country: Optional country name or two-letter code to pick the right city, such as "India" or "IN".
        days: How many days of forecast to return, from 1 to 7, starting with today.

    Returns:
        A dict with status, place, current conditions (temperatures in Celsius, wind in km/h) and
        a forecast list with each day's condition, high, low and chance of rain, or status "error"
        with an error_message.
    """
    if not 1 <= days <= 7:
        return {"status": "error", "error_message": "days must be between 1 and 7."}
    try:
        place, others = places.find_place(city, country)
        data = places.get_json(
            FORECAST_URL,
            {
                "latitude": place.latitude,
                "longitude": place.longitude,
                "current": "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
                "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
                "timezone": "auto",
                "forecast_days": days,
            },
        )
    except places.PlaceNotFound as error:
        return {"status": "error", "error_message": str(error)}
    except httpx.HTTPError:
        return {"status": "error", "error_message": "The weather service could not be reached. Try again later."}

    current = data.get("current", {})
    daily = data.get("daily", {})
    forecast = [
        {
            "date": day,
            "condition": _condition(daily["weather_code"][i]),
            "high_c": daily["temperature_2m_max"][i],
            "low_c": daily["temperature_2m_min"][i],
            "chance_of_rain_percent": daily["precipitation_probability_max"][i],
        }
        for i, day in enumerate(daily.get("time", []))
    ]
    result = {
        "status": "success",
        "place": place.label,
        "local_time": current.get("time"),
        "current": {
            "condition": _condition(current.get("weather_code")),
            "temperature_c": current.get("temperature_2m"),
            "feels_like_c": current.get("apparent_temperature"),
            "humidity_percent": current.get("relative_humidity_2m"),
            "precipitation_mm": current.get("precipitation"),
            "wind_kmh": current.get("wind_speed_10m"),
        },
        "forecast": forecast,
        "source": "Open-Meteo",
    }
    if others:
        result["other_places_with_this_name"] = others
    return result
