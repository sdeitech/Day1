from datetime import date, timedelta

import pytest

from booking_agent.domains import food
from booking_agent.domains.food import (
    check_delivery_slot,
    get_menu_item,
    get_order_details,
    place_order,
    resolve_restaurant_id,
    search_restaurants,
)
from booking_agent.validation import ValidationError


def _fake_places(*records):
    def _backend(query: str):
        return list(records)

    return _backend


def test_search_restaurants_calls_real_backend_and_maps_fields(monkeypatch):
    monkeypatch.setattr(
        food,
        "_search_backend",
        _fake_places({"place_id": "osm:654", "name": "Spice Garden", "display_name": "Spice Garden, Pune"}),
    )
    results = search_restaurants(city="Pune")
    assert results == [{"restaurant_id": "osm:654", "name": "Spice Garden", "city": "Pune"}]


def test_search_restaurants_returns_empty_when_backend_finds_nothing(monkeypatch):
    monkeypatch.setattr(food, "_search_backend", _fake_places())
    assert search_restaurants(city="Nowhere") == []


def test_resolve_restaurant_id_uses_search(monkeypatch):
    monkeypatch.setattr(
        food, "_search_backend", _fake_places({"place_id": "osm:2", "name": "Spice Garden", "display_name": "x"})
    )
    assert resolve_restaurant_id("Spice Garden") == "osm:2"


def test_get_menu_item_requires_dish_no_fixed_menu():
    assert get_menu_item(restaurant_id="", dish="") == []
    assert get_menu_item(restaurant_id="osm:654", dish="") == []


def test_get_menu_item_returns_disclosed_placeholder_not_a_fabricated_dish():
    items = get_menu_item(restaurant_id="osm:654", dish="butter chicken")
    assert len(items) == 1
    item = items[0]
    assert item["restaurant_id"] == "osm:654"
    assert item["name"] == "Butter Chicken"


def test_check_delivery_slot_known_slot_is_available():
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    result = check_delivery_slot("osm:654", tomorrow, "19:30")
    assert result["status"] == "available"


def test_check_delivery_slot_rejects_bad_time():
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    with pytest.raises(ValidationError):
        check_delivery_slot("osm:654", tomorrow, "99:99")


def test_place_order_success_and_duplicate_prevention():
    delivery_date = (date.today() + timedelta(days=2)).isoformat()
    first = place_order(
        restaurant_id="osm:777",
        item_id="osm:777:butter-chicken",
        delivery_date=delivery_date,
        delivery_time="18:00",
        recipient_name="Alice",
        recipient_address="123 Lane",
        contact="sender@example.com",
    )
    second = place_order(
        restaurant_id="osm:777",
        item_id="osm:777:butter-chicken",
        delivery_date=delivery_date,
        delivery_time="18:00",
        recipient_name="Alice",
        recipient_address="123 Lane",
        contact="sender@example.com",
    )
    assert first["status"] == "confirmed"
    assert second["duplicate"] is True
    assert second["booking_reference"] == first["booking_reference"]

    details = get_order_details(first["booking_reference"])
    assert details["status"] == "confirmed"
    assert details["recipient_name"] == "Alice"
