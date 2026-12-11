from datetime import date, timedelta

import pytest

from booking_agent.domains import florist
from booking_agent.domains.florist import (
    check_delivery_slot,
    get_bouquets,
    get_order_details,
    place_order,
    resolve_florist_id,
    search_florists,
)
from booking_agent.validation import ValidationError


def _fake_places(*records):
    def _backend(query: str):
        return list(records)

    return _backend


def test_search_florists_calls_real_backend_and_maps_fields(monkeypatch):
    monkeypatch.setattr(
        florist,
        "_search_backend",
        _fake_places({"place_id": "osm:321", "name": "Rosewood Florist", "display_name": "Rosewood Florist, Bengaluru"}),
    )
    results = search_florists(city="Bengaluru")
    assert results == [{"florist_id": "osm:321", "name": "Rosewood Florist", "city": "Bengaluru"}]


def test_search_florists_returns_empty_when_backend_finds_nothing(monkeypatch):
    monkeypatch.setattr(florist, "_search_backend", _fake_places())
    assert search_florists(city="Nowhere") == []


def test_resolve_florist_id_uses_search(monkeypatch):
    monkeypatch.setattr(
        florist, "_search_backend", _fake_places({"place_id": "osm:1", "name": "Petal & Bloom", "display_name": "x"})
    )
    assert resolve_florist_id("Petal & Bloom") == "osm:1"


def test_get_bouquets_requires_occasion_no_fixed_catalog():
    assert get_bouquets(florist_id="", occasion="") == []
    assert get_bouquets(florist_id="osm:1", occasion="") == []


def test_get_bouquets_returns_disclosed_placeholder_not_a_fabricated_product():
    bouquets = get_bouquets(florist_id="osm:1", occasion="birthday")
    assert len(bouquets) == 1
    bouquet = bouquets[0]
    assert bouquet["occasion"] == "birthday"
    assert bouquet["florist_id"] == "osm:1"
    assert bouquet["name"] == "Birthday Bouquet"


def test_check_delivery_slot_known_slot_is_available():
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    result = check_delivery_slot("osm:1", tomorrow, "11:00")
    assert result["status"] == "available"


def test_check_delivery_slot_rejects_bad_time():
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    with pytest.raises(ValidationError):
        check_delivery_slot("osm:1", tomorrow, "99:99")


def test_place_order_success_and_duplicate_prevention():
    delivery_date = (date.today() + timedelta(days=4)).isoformat()
    first = place_order(
        florist_id="osm:1",
        bouquet_id="osm:1:birthday",
        delivery_date=delivery_date,
        delivery_time="13:00",
        recipient_name="Alice",
        recipient_address="123 Lane",
        sender_contact="sender@example.com",
    )
    second = place_order(
        florist_id="osm:1",
        bouquet_id="osm:1:birthday",
        delivery_date=delivery_date,
        delivery_time="13:00",
        recipient_name="Alice",
        recipient_address="123 Lane",
        sender_contact="sender@example.com",
    )
    assert first["status"] == "confirmed"
    assert second["duplicate"] is True
    assert second["booking_reference"] == first["booking_reference"]

    details = get_order_details(first["booking_reference"])
    assert details["status"] == "confirmed"
    assert details["recipient_name"] == "Alice"
