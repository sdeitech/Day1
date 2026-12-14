"""Weather via Open-Meteo (no API key). Free tier is for non-commercial use;
commercial deployments need an Open-Meteo plan or a different provider behind the same interface."""
from __future__ import annotations

from .base_integration import BaseIntegration, IntegrationError

WMO_CODES = {
    0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "rime fog",
    51: "light drizzle", 53: "drizzle", 55: "dense drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
    71: "light snow", 73: "snow", 75: "heavy snow", 80: "rain showers", 81: "heavy rain showers",
    82: "violent rain showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "severe thunderstorm with hail",
}


class OpenMeteoWeather(BaseIntegration):
    provider_name = "open-meteo"
    GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
    FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

    def geocode(self, location: str) -> dict:
        data = self.get_json(self.GEO_URL, {"name": location, "count": 1, "format": "json"})
        results = data.get("results") or []
        if not results:
            raise IntegrationError(f"Location '{location}' not found")
        r = results[0]
        return {k: r.get(k) for k in ("name", "country", "admin1", "latitude", "longitude", "timezone")}

    def current(self, location: str) -> dict:
        place = self.geocode(location)
        data = self.get_json(
            self.FORECAST_URL,
            {
                "latitude": place["latitude"],
                "longitude": place["longitude"],
                "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation",
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
                "forecast_days": 1,
                "timezone": "auto",
            },
        )
        cur = data.get("current")
        if not cur or "temperature_2m" not in cur:
            raise IntegrationError("Weather provider returned no current conditions")
        daily = data.get("daily") or {}
        return {
            "location": place,
            "observed_at": cur.get("time"),
            "timezone": data.get("timezone"),
            "temperature_c": cur.get("temperature_2m"),
            "feels_like_c": cur.get("apparent_temperature"),
            "humidity_pct": cur.get("relative_humidity_2m"),
            "wind_kmh": cur.get("wind_speed_10m"),
            "precipitation_mm": cur.get("precipitation"),
            "conditions": WMO_CODES.get(cur.get("weather_code"), f"code {cur.get('weather_code')}"),
            "today_max_c": (daily.get("temperature_2m_max") or [None])[0],
            "today_min_c": (daily.get("temperature_2m_min") or [None])[0],
            "today_precip_probability_pct": (daily.get("precipitation_probability_max") or [None])[0],
        }
