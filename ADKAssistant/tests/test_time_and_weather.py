import httpx
import pytest

from assistant.tools import clock, places, weather

# Trimmed copies of real Open-Meteo responses.
DELHI_SEARCH = {
    "results": [
        {"name": "Delhi", "latitude": 28.65195, "longitude": 77.23149, "country_code": "IN",
         "timezone": "Asia/Kolkata", "country": "India", "admin1": "National Capital Territory of Delhi"},
        {"name": "Delhi", "latitude": 42.27814, "longitude": -74.91599, "country_code": "US",
         "timezone": "America/New_York", "country": "United States", "admin1": "New York"},
    ]
}
DELHI_FORECAST = {
    "current": {"time": "2026-12-11T14:15", "temperature_2m": 24.1, "apparent_temperature": 25.4,
                "relative_humidity_2m": 60, "precipitation": 0.05, "weather_code": 51, "wind_speed_10m": 4.5},
    "daily": {"time": ["2026-12-11", "2026-12-12"], "weather_code": [51, 61],
              "temperature_2m_max": [24.5, 21.8], "temperature_2m_min": [15.7, 14.9],
              "precipitation_probability_max": [25, 47]},
}


@pytest.fixture
def fake_open_meteo(monkeypatch):
    calls = []

    def get_json(url, params):
        calls.append((url, params))
        if url == places.GEOCODE_URL:
            return DELHI_SEARCH if params["name"].lower() == "delhi" else {"generationtime_ms": 0.1}
        if url == weather.FORECAST_URL:
            return DELHI_FORECAST
        raise AssertionError(f"unexpected URL {url}")

    monkeypatch.setattr(places, "get_json", get_json)
    return calls


def test_time_for_a_city_uses_its_time_zone(fake_open_meteo):
    result = clock.get_current_time("Delhi")
    assert result["status"] == "success"
    assert result["timezone"] == "Asia/Kolkata" and result["utc_offset"] == "+05:30"
    assert result["place"].endswith("India")
    assert "Delhi, New York, United States" in result["other_places_with_this_name"]


def test_country_picks_the_right_city(fake_open_meteo):
    result = clock.get_current_time("Delhi", country="US")
    assert result["timezone"] == "America/New_York"


def test_time_zone_names_and_local_time_need_no_lookup(fake_open_meteo):
    assert clock.get_current_time("Asia/Tokyo")["utc_offset"] == "+09:00"
    assert clock.get_current_time()["status"] == "success"
    assert clock.get_current_time("Mars/Olympus")["status"] == "error"
    assert fake_open_meteo == []


def test_unknown_city_is_an_error_not_an_exception(fake_open_meteo):
    result = weather.get_weather("Xqzzyplorf")
    assert result["status"] == "error" and "No place called" in result["error_message"]


def test_weather_translates_codes_and_builds_the_forecast(fake_open_meteo):
    result = weather.get_weather("Delhi", days=2)
    assert result["status"] == "success"
    assert result["current"]["condition"] == "light drizzle"
    assert result["current"]["temperature_c"] == 24.1
    assert [d["condition"] for d in result["forecast"]] == ["light drizzle", "light rain"]
    assert result["forecast"][1]["chance_of_rain_percent"] == 47
    forecast_params = fake_open_meteo[-1][1]
    assert forecast_params["forecast_days"] == 2 and forecast_params["latitude"] == 28.65195


def test_weather_validates_days_and_reports_outages(monkeypatch):
    assert weather.get_weather("Delhi", days=9)["status"] == "error"

    def unreachable(url, params):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(places, "get_json", unreachable)
    result = weather.get_weather("Delhi")
    assert result["status"] == "error" and "could not be reached" in result["error_message"]
