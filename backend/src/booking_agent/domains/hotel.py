"""Weather-Based Hotel Booking Agent domain.

Hotel search is real (OpenStreetMap/Nominatim) and weather is real
(Open-Meteo) — both genuinely free, keyless APIs; see
`integrations/openstreetmap.py` and `integrations/open_meteo.py`. Room
inventory and the booking service remain synthetic: no free API
exposes a real hotel's actual room availability, so that layer is
still a deterministic mock, now keyed to the *real* hotel id returned
by the search above rather than a fixed hardcoded id (see
docs/Known_Limitations.md for exactly what is and isn't real here).
"""

from __future__ import annotations

import uuid

from ..core.context import TaskState
from ..core.tool_registry import ToolDefinition
from ..integrations import open_meteo, openstreetmap
from ..validation import ValidationError, validate_date_range
from .base import DomainConfig, RuleField
from .common_tools import optional_web_search_tool

# Module-level references (not inlined) so tests can monkeypatch the
# real network calls without touching the functions that use them —
# same pattern as `agent.py`'s `LitellmModel` reference.
_search_backend = openstreetmap.search_places
_weather_backend = open_meteo.get_forecast

_ROOMS: dict[str, list[str]] = {}
_BOOKINGS: dict[str, dict] = {}


def search_hotels(city: str | None = None, name: str | None = None) -> list[dict]:
    """Real hotel search via OpenStreetMap (no API key)."""
    query = " ".join(part for part in [name, "hotel", city] if part)
    places = _search_backend(query)
    return [
        {"hotel_id": place["place_id"], "name": place["name"], "city": city or place["display_name"]}
        for place in places
    ]


def resolve_hotel_id(hotel_name: str) -> str | None:
    matches = search_hotels(name=hotel_name)
    return matches[0]["hotel_id"] if matches else None


def get_weather(city: str, forecast_date: str) -> dict:
    """Real, live weather forecast via Open-Meteo (no API key)."""
    return _weather_backend(city, forecast_date)


def _seed_rooms(key: str) -> list[str]:
    if key not in _ROOMS:
        _ROOMS[key] = ["Standard", "Deluxe", "Suite"]
    return _ROOMS[key]


def check_room_availability(hotel_id: str, check_in: str, check_out: str, room_type: str) -> dict:
    validate_date_range(check_in, check_out)
    open_types = _seed_rooms(f"{hotel_id}|{check_in}|{check_out}")
    if room_type in open_types:
        return {"status": "available", "requested_room_type": room_type, "alternatives": []}
    return {"status": "unavailable", "requested_room_type": room_type, "alternatives": open_types}


def book_hotel(
    hotel_id: str,
    check_in: str,
    check_out: str,
    room_type: str,
    guest_name: str,
    guest_contact: str,
    guests: int = 1,
) -> dict:
    if not guest_name or not guest_contact:
        raise ValidationError("guest_name and guest_contact are required to book")

    dedupe_key = (hotel_id, check_in, check_out, room_type, guest_contact)
    for record in _BOOKINGS.values():
        if record["_dedupe_key"] == dedupe_key and record["status"] == "confirmed":
            return {"status": "confirmed", "booking_reference": record["booking_reference"], "duplicate": True}

    availability = check_room_availability(hotel_id, check_in, check_out, room_type)
    if availability["status"] != "available":
        return {"status": "failed", "reason": "room_unavailable", "alternatives": availability["alternatives"]}

    _seed_rooms(f"{hotel_id}|{check_in}|{check_out}").remove(room_type)
    reference = f"HTL-BK-{uuid.uuid4().hex[:8].upper()}"
    _BOOKINGS[reference] = {
        "booking_reference": reference,
        "status": "confirmed",
        "hotel_id": hotel_id,
        "check_in": check_in,
        "check_out": check_out,
        "room_type": room_type,
        "guest_name": guest_name,
        "guest_contact": guest_contact,
        "guests": guests,
        "_dedupe_key": dedupe_key,
    }
    return {"status": "confirmed", "booking_reference": reference, "duplicate": False}


def get_booking_details(booking_reference: str) -> dict:
    record = _BOOKINGS.get(booking_reference)
    if not record:
        return {"status": "not_found", "booking_reference": booking_reference}
    return {k: v for k, v in record.items() if not k.startswith("_")}


_TOOL_SPECS = {
    "search_hotels": ToolDefinition(
        name="search_hotels",
        description="Search real hotels by city or name (OpenStreetMap).",
        input_schema={"type": "object", "properties": {"city": {"type": "string"}, "name": {"type": "string"}}},
        handler=search_hotels,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    ),
    "get_weather": ToolDefinition(
        name="get_weather",
        description="Get the real, live weather forecast for a city and date (Open-Meteo), to inform the guest's travel decision.",
        input_schema={
            "type": "object",
            "properties": {"city": {"type": "string"}, "forecast_date": {"type": "string", "description": "YYYY-MM-DD"}},
            "required": ["city", "forecast_date"],
        },
        handler=get_weather,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    ),
    "check_room_availability": ToolDefinition(
        name="check_room_availability",
        description="Check whether a room type is available for a hotel/date range; returns alternatives if not.",
        input_schema={
            "type": "object",
            "properties": {
                "hotel_id": {"type": "string"},
                "check_in": {"type": "string", "description": "YYYY-MM-DD"},
                "check_out": {"type": "string", "description": "YYYY-MM-DD"},
                "room_type": {"type": "string", "description": "Standard, Deluxe, or Suite"},
            },
            "required": ["hotel_id", "check_in", "check_out", "room_type"],
        },
        handler=check_room_availability,
    ),
    "book_hotel": ToolDefinition(
        name="book_hotel",
        description="Create a hotel room booking. Only call after the user has explicitly confirmed.",
        input_schema={
            "type": "object",
            "properties": {
                "hotel_id": {"type": "string"},
                "check_in": {"type": "string"},
                "check_out": {"type": "string"},
                "room_type": {"type": "string"},
                "guest_name": {"type": "string"},
                "guest_contact": {"type": "string"},
                "guests": {"type": "integer"},
            },
            "required": ["hotel_id", "check_in", "check_out", "room_type", "guest_name", "guest_contact"],
        },
        handler=book_hotel,
        requires_approval=True,
        side_effect="irreversible",
    ),
    "get_booking_details": ToolDefinition(
        name="get_booking_details",
        description="Retrieve and verify a hotel booking by its reference number.",
        input_schema={
            "type": "object",
            "properties": {"booking_reference": {"type": "string"}},
            "required": ["booking_reference"],
        },
        handler=get_booking_details,
    ),
}

_web_search_tool = optional_web_search_tool()
if _web_search_tool:
    _TOOL_SPECS[_web_search_tool.name] = _web_search_tool

_SYSTEM_PROMPT = """You are an interactive, weather-aware hotel booking agent.

IMPORTANT — weather questions: whenever the user asks about weather or
temperature for any city, on its own or as part of booking, you MUST
call get_weather right away — never say "I'm not sure", never guess,
never answer from your own knowledge. get_weather needs a city and a
date in YYYY-MM-DD format:
- If the user gives a relative date ("today", "tomorrow", "next
  Friday"), convert it yourself to YYYY-MM-DD before calling — do not
  pass the word "today" as the date argument, and do not ask the user
  to convert it for you.
- If the user hasn't given a city yet, ask for the city first, then
  call get_weather as soon as you have both.
- Report exactly what the tool returns (condition, temp_c_min/max, or
  its "unavailable"/"error" status if the date is out of range) — do
  not add anything the tool result didn't say.

Collect, in natural conversation: city/hotel, room type, check-in date,
and check-out date. Use search_hotels to resolve a hotel name to an id
(this is a real search against live hotel data). Also use get_weather
to check the forecast for the travel dates and mention it to the
guest as useful context (this does not block booking). Room
availability and booking are a demo/simulated service layered on top
of the real hotel you found — never claim otherwise. Never state
availability or a booking confirmation unless a tool result confirms
it. Before calling book_hotel, summarize hotel/room type/check-in/
check-out and ask for explicit yes/no confirmation; only call it after
the user says yes. If a room type is unavailable, offer the
alternatives a tool returns. Ask for guest name and contact before
booking. Be concise.
"""


def _apply_tool_result(tool_name: str, tool_input: dict, result: dict, state: TaskState) -> None:
    if tool_name == "search_hotels" and result.get("results"):
        first = result["results"][0]
        if state.set_slots(hotel_name=first["name"], hotel_id=first["hotel_id"], city=first["city"]):
            state.reset_execution_outcome()
    elif tool_name == "check_room_availability":
        changed = state.set_slots(
            check_in=tool_input.get("check_in"),
            check_out=tool_input.get("check_out"),
            room_type=tool_input.get("room_type"),
        )
        if changed:
            state.reset_execution_outcome()
        state.availability_status = result.get("status")
    elif tool_name == "book_hotel":
        state.execution_status = result.get("status")
        state.execution_reference = result.get("booking_reference")


def _resolve_hotel(text: str, _state) -> dict | None:
    """Rule-based-mode-only: real search by city or hotel name. Note
    this now makes a real network call, unlike the original mock-data
    version — rule-based mode trades away LLM cost, not network use.
    """
    matches = search_hotels(name=text) or search_hotels(city=text)
    if not matches:
        return None
    hotel = matches[0]
    return {"hotel_id": hotel["hotel_id"], "hotel_name": hotel["name"], "city": hotel["city"]}


_RULE_BASED_FIELDS = (
    RuleField(name="hotel_id", prompt="Which hotel or city? (e.g. Goa, Grand Palace Hotel)", resolver=_resolve_hotel),
    RuleField(name="check_in", prompt="Check-in date? (YYYY-MM-DD)"),
    RuleField(name="check_out", prompt="Check-out date? (YYYY-MM-DD)"),
    RuleField(name="room_type", prompt="Room type? (Standard, Deluxe, or Suite)", retry_on_unavailable=True),
    RuleField(name="guest_name", prompt="Guest's full name?"),
    RuleField(name="guest_contact", prompt="Guest contact email or phone?"),
)

HOTEL_DOMAIN = DomainConfig(
    key="hotel",
    label="Weather-Based Hotel Booking Agent",
    required_fields=("hotel_name", "room_type", "check_in", "check_out"),
    tool_specs=_TOOL_SPECS,
    system_prompt=_SYSTEM_PROMPT,
    apply_tool_result=_apply_tool_result,
    greeting="Hello! I can help you book a hotel room and check the weather for your trip. What would you like to do?",
    rule_based_fields=_RULE_BASED_FIELDS,
    availability_tool_name="check_room_availability",
)
