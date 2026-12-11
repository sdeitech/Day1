"""Food Order Booking Agent domain.

Restaurant search is real (OpenStreetMap/Nominatim, no key). There is
no free API that exposes a real restaurant's actual menu, so
`get_menu_item` returns one generic, disclosed menu-item placeholder
for whatever dish the user actually asked for — never a fabricated
dish name or price. Delivery-slot availability is generated
procedurally (standard delivery hours), not read from a fixed list.
See docs/Known_Limitations.md.
"""

from __future__ import annotations

import uuid

from ..core.context import TaskState
from ..core.tool_registry import ToolDefinition
from ..integrations import openstreetmap
from ..validation import ValidationError, validate_date, validate_time
from .base import DomainConfig, RuleField
from .common_tools import optional_web_search_tool

# Module-level reference (not inlined) so tests can monkeypatch the
# real network call — same pattern as `agent.py`'s `LitellmModel`.
_search_backend = openstreetmap.search_places

_DELIVERY_HOURS = ["11:00", "12:30", "14:00", "18:00", "19:30", "21:00"]
_SLOTS: dict[str, list[str]] = {}
_ORDERS: dict[str, dict] = {}


def search_restaurants(city: str | None = None, name: str | None = None) -> list[dict]:
    """Real restaurant search via OpenStreetMap (no API key)."""
    query = " ".join(part for part in [name, "restaurant", city] if part)
    places = _search_backend(query)
    return [
        {"restaurant_id": place["place_id"], "name": place["name"], "city": city or place["display_name"]}
        for place in places
    ]


def resolve_restaurant_id(restaurant_name: str) -> str | None:
    matches = search_restaurants(name=restaurant_name)
    return matches[0]["restaurant_id"] if matches else None


def get_menu_item(restaurant_id: str, dish: str) -> list[dict]:
    """No free API exposes a real restaurant's actual menu, so this
    returns one generic, disclosed item placeholder for exactly the
    dish the user asked for — never a fabricated name or price.
    `dish` is required; there is no default menu.
    """
    if not restaurant_id or not dish:
        return []
    slug = dish.strip().lower().replace(" ", "-")
    return [
        {
            "item_id": f"{restaurant_id}:{slug}",
            "name": dish.strip().title(),
            "restaurant_id": restaurant_id,
        }
    ]


def _seed_slots(key: str) -> list[str]:
    if key not in _SLOTS:
        _SLOTS[key] = list(_DELIVERY_HOURS)
    return _SLOTS[key]


def check_delivery_slot(restaurant_id: str, delivery_date: str, delivery_time: str) -> dict:
    validate_date(delivery_date)
    validate_time(delivery_time)
    open_slots = _seed_slots(f"{restaurant_id}|{delivery_date}")
    if delivery_time in open_slots:
        return {"status": "available", "requested_time": delivery_time, "alternatives": []}
    return {"status": "unavailable", "requested_time": delivery_time, "alternatives": open_slots}


def place_order(
    restaurant_id: str,
    item_id: str,
    delivery_date: str,
    delivery_time: str,
    recipient_name: str,
    recipient_address: str,
    contact: str,
) -> dict:
    if not recipient_name or not recipient_address or not contact:
        raise ValidationError("recipient_name, recipient_address, and contact are required to place an order")

    dedupe_key = (restaurant_id, item_id, delivery_date, delivery_time, recipient_address, contact)
    for record in _ORDERS.values():
        if record["_dedupe_key"] == dedupe_key and record["status"] == "confirmed":
            return {"status": "confirmed", "booking_reference": record["booking_reference"], "duplicate": True}

    availability = check_delivery_slot(restaurant_id, delivery_date, delivery_time)
    if availability["status"] != "available":
        return {"status": "failed", "reason": "slot_unavailable", "alternatives": availability["alternatives"]}

    _seed_slots(f"{restaurant_id}|{delivery_date}").remove(delivery_time)
    reference = f"FOOD-{uuid.uuid4().hex[:8].upper()}"
    _ORDERS[reference] = {
        "booking_reference": reference,
        "status": "confirmed",
        "restaurant_id": restaurant_id,
        "item_id": item_id,
        "delivery_date": delivery_date,
        "delivery_time": delivery_time,
        "recipient_name": recipient_name,
        "recipient_address": recipient_address,
        "contact": contact,
        "_dedupe_key": dedupe_key,
    }
    return {"status": "confirmed", "booking_reference": reference, "duplicate": False}


def get_order_details(booking_reference: str) -> dict:
    record = _ORDERS.get(booking_reference)
    if not record:
        return {"status": "not_found", "booking_reference": booking_reference}
    return {k: v for k, v in record.items() if not k.startswith("_")}


_TOOL_SPECS = {
    "search_restaurants": ToolDefinition(
        name="search_restaurants",
        description="Search real restaurants by city or name (OpenStreetMap).",
        input_schema={"type": "object", "properties": {"city": {"type": "string"}, "name": {"type": "string"}}},
        handler=search_restaurants,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    ),
    "get_menu_item": ToolDefinition(
        name="get_menu_item",
        description=(
            "Get a menu-item placeholder for a specific dish at a restaurant. No real menu data "
            "exists for arbitrary restaurants; this is a disclosed simulation, never a "
            "fabricated dish name or price."
        ),
        input_schema={
            "type": "object",
            "properties": {"restaurant_id": {"type": "string"}, "dish": {"type": "string"}},
            "required": ["restaurant_id", "dish"],
        },
        handler=get_menu_item,
    ),
    "check_delivery_slot": ToolDefinition(
        name="check_delivery_slot",
        description="Check whether a delivery date/time slot is open; returns alternatives if not.",
        input_schema={
            "type": "object",
            "properties": {
                "restaurant_id": {"type": "string"},
                "delivery_date": {"type": "string", "description": "YYYY-MM-DD"},
                "delivery_time": {"type": "string", "description": "24-hour HH:MM"},
            },
            "required": ["restaurant_id", "delivery_date", "delivery_time"],
        },
        handler=check_delivery_slot,
    ),
    "place_order": ToolDefinition(
        name="place_order",
        description="Place a food delivery order. Only call after the user has explicitly confirmed.",
        input_schema={
            "type": "object",
            "properties": {
                "restaurant_id": {"type": "string"},
                "item_id": {"type": "string"},
                "delivery_date": {"type": "string"},
                "delivery_time": {"type": "string"},
                "recipient_name": {"type": "string"},
                "recipient_address": {"type": "string"},
                "contact": {"type": "string"},
            },
            "required": [
                "restaurant_id",
                "item_id",
                "delivery_date",
                "delivery_time",
                "recipient_name",
                "recipient_address",
                "contact",
            ],
        },
        handler=place_order,
        requires_approval=True,
        side_effect="irreversible",
    ),
    "get_order_details": ToolDefinition(
        name="get_order_details",
        description="Retrieve and verify a placed food order by its reference number.",
        input_schema={
            "type": "object",
            "properties": {"booking_reference": {"type": "string"}},
            "required": ["booking_reference"],
        },
        handler=get_order_details,
    ),
}

_web_search_tool = optional_web_search_tool()
if _web_search_tool:
    _TOOL_SPECS[_web_search_tool.name] = _web_search_tool

_SYSTEM_PROMPT = """You are an interactive food order booking agent.

Collect, in natural conversation: restaurant, dish, delivery date, and
delivery time. Use search_restaurants to find a real restaurant
(OpenStreetMap data) and get_menu_item to get a dish placeholder —
there is no real menu data available, so never invent a dish name or
price; only use exactly what get_menu_item returns. Never state
availability or an order confirmation unless a tool result confirms
it; delivery slots and the order itself are a disclosed simulation,
since no public API exposes a real restaurant's actual ordering
system. Before calling place_order, summarize restaurant/dish/delivery
date/time and ask for explicit yes/no confirmation; only call it after
the user says yes. If a slot is unavailable, offer the alternatives a
tool returns. Ask for recipient name, recipient address, and contact
before ordering. Be concise.
"""


def _apply_tool_result(tool_name: str, tool_input: dict, result: dict, state: TaskState) -> None:
    if tool_name == "search_restaurants" and result.get("results"):
        first = result["results"][0]
        if state.set_slots(restaurant_name=first["name"], restaurant_id=first["restaurant_id"]):
            state.reset_execution_outcome()
    elif tool_name == "get_menu_item" and result.get("results"):
        first = result["results"][0]
        state.set_slots(item_name=first["name"], item_id=first["item_id"])
    elif tool_name == "check_delivery_slot":
        changed = state.set_slots(
            delivery_date=tool_input.get("delivery_date"), delivery_time=tool_input.get("delivery_time")
        )
        if changed:
            state.reset_execution_outcome()
        state.availability_status = result.get("status")
    elif tool_name == "place_order":
        state.execution_status = result.get("status")
        state.execution_reference = result.get("booking_reference")


def _resolve_restaurant(text: str, _state: TaskState) -> dict | None:
    """Rule-based-mode-only: real restaurant search by name/city text."""
    matches = search_restaurants(name=text) or search_restaurants(city=text)
    if not matches:
        return None
    restaurant = matches[0]
    return {"restaurant_id": restaurant["restaurant_id"], "restaurant_name": restaurant["name"]}


def _resolve_item(text: str, state: TaskState) -> dict | None:
    """Rule-based-mode-only: uses the restaurant already chosen (from the
    previous field) plus this turn's dish text — same disclosed
    placeholder `get_menu_item` always returns, no fixed menu.
    """
    restaurant_id = state.slots.get("restaurant_id")
    if not restaurant_id or not text.strip():
        return None
    items = get_menu_item(restaurant_id=restaurant_id, dish=text)
    if not items:
        return None
    item = items[0]
    return {"item_id": item["item_id"], "item_name": item["name"]}


_RULE_BASED_FIELDS = (
    RuleField(name="restaurant_id", prompt="Which restaurant or city?", resolver=_resolve_restaurant),
    RuleField(name="item_id", prompt="What dish would you like?", resolver=_resolve_item),
    RuleField(name="delivery_date", prompt="Delivery date? (YYYY-MM-DD)"),
    RuleField(name="delivery_time", prompt="Delivery time? (24-hour HH:MM)", retry_on_unavailable=True),
    RuleField(name="recipient_name", prompt="Recipient's full name?"),
    RuleField(name="recipient_address", prompt="Delivery address?"),
    RuleField(name="contact", prompt="Your contact email or phone?"),
)

FOOD_DOMAIN = DomainConfig(
    key="food",
    label="Food Order Booking Agent",
    required_fields=("restaurant_name", "item_name", "delivery_date", "delivery_time"),
    tool_specs=_TOOL_SPECS,
    system_prompt=_SYSTEM_PROMPT,
    apply_tool_result=_apply_tool_result,
    greeting="Hello! I can help you order food for delivery. What would you like to eat?",
    rule_based_fields=_RULE_BASED_FIELDS,
    availability_tool_name="check_delivery_slot",
)
