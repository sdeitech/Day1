from datetime import date, timedelta

import pytest

from booking_agent.domains import hotel
from booking_agent.domains.hotel import (
    book_hotel,
    check_room_availability,
    get_booking_details,
    resolve_hotel_id,
    search_hotels,
)
from booking_agent.validation import ValidationError


def _fake_places(*records):
    def _backend(query: str):
        return list(records)

    return _backend


def test_search_hotels_calls_real_backend_and_maps_fields(monkeypatch):
    monkeypatch.setattr(
        hotel,
        "_search_backend",
        _fake_places({"place_id": "osm:42", "name": "Seaside Resort", "display_name": "Seaside Resort, Goa"}),
    )
    results = search_hotels(city="Goa")
    assert results == [{"hotel_id": "osm:42", "name": "Seaside Resort", "city": "Goa"}]


def test_search_hotels_returns_empty_when_backend_finds_nothing(monkeypatch):
    monkeypatch.setattr(hotel, "_search_backend", _fake_places())
    assert search_hotels(city="Nowhere") == []


def test_resolve_hotel_id_uses_search(monkeypatch):
    monkeypatch.setattr(
        hotel, "_search_backend", _fake_places({"place_id": "osm:7", "name": "Mountain View Inn", "display_name": "x"})
    )
    assert resolve_hotel_id("Mountain View Inn") == "osm:7"


def test_get_weather_calls_real_backend(monkeypatch):
    calls = []

    def fake_weather_backend(city, forecast_date):
        calls.append((city, forecast_date))
        return {"status": "ok", "city": city, "date": forecast_date, "condition": "Clear sky", "temp_c_min": 20, "temp_c_max": 28}

    monkeypatch.setattr(hotel, "_weather_backend", fake_weather_backend)
    result = hotel.get_weather("Mumbai", "2026-12-20")
    assert result["status"] == "ok"
    assert calls == [("Mumbai", "2026-12-20")]


def test_check_room_availability_known_slot_is_available():
    check_in = (date.today() + timedelta(days=1)).isoformat()
    check_out = (date.today() + timedelta(days=3)).isoformat()
    result = check_room_availability("osm:42", check_in, check_out, "Deluxe")
    assert result["status"] == "available"


def test_check_room_availability_rejects_bad_date_range():
    with pytest.raises(ValidationError):
        check_room_availability("osm:42", "2026-01-10", "2026-01-05", "Deluxe")


def test_book_hotel_success_and_duplicate_prevention():
    check_in = (date.today() + timedelta(days=10)).isoformat()
    check_out = (date.today() + timedelta(days=12)).isoformat()
    first = book_hotel(
        hotel_id="osm:900",
        check_in=check_in,
        check_out=check_out,
        room_type="Suite",
        guest_name="John Smith",
        guest_contact="john@example.com",
    )
    second = book_hotel(
        hotel_id="osm:900",
        check_in=check_in,
        check_out=check_out,
        room_type="Suite",
        guest_name="John Smith",
        guest_contact="john@example.com",
    )
    assert first["status"] == "confirmed"
    assert second["duplicate"] is True
    assert second["booking_reference"] == first["booking_reference"]

    details = get_booking_details(first["booking_reference"])
    assert details["status"] == "confirmed"
    assert details["guest_name"] == "John Smith"
