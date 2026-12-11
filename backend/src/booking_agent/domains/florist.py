"""Florist Order Booking Agent domain.

Florist search is real (OpenStreetMap/Nominatim, no key). There is no
free API that exposes a real florist's actual product catalog, so
`get_bouquets` returns one generic, disclosed bouquet placeholder for
whatever occasion the user actually asked for — never a fabricated
product name or price. Delivery-slot availability is generated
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

_DELIVERY_HOURS = ["09:00", "11:00", "13:00", "15:00", "17:00"]
_SLOTS: dict[str, list[str]] = {}
_ORDERS: dict[str, dict] = {}


def search_florists(city: str | None = None, name: str | None = None) -> list[dict]:
    """Real florist search via OpenStreetMap (no API key)."""
    query = " ".join(part for part in [name, "florist", city] if part)
    places = _search_backend(query)
    return [
        {"florist_id": place["place_id"], "name": place["name"], "city": city or place["display_name"]}
        for place in places
    ]


def resolve_florist_id(florist_name: str) -> str | None:
    matches = search_florists(name=florist_name)
    return matches[0]["florist_id"] if matches else None


def get_bouquets(florist_id: str, occasion: str) -> list[dict]:
    """No free API exposes a real florist's actual catalog, so this
    returns one generic, disclosed bouquet placeholder for exactly the
    occasion the user asked for — never a fabricated product name or
    price. `occasion` is required; there is no default list.
    """
    if not florist_id or not occasion:
        return []
    slug = occasion.strip().lower().replace(" ", "-")
    return [
        {
            "bouquet_id": f"{florist_id}:{slug}",
            "name": f"{occasion.strip().title()} Bouquet",
            "florist_id": florist_id,
            "occasion": occasion.strip(),
        }
    ]


def _seed_slots(key: str) -> list[str]:
    if key not in _SLOTS:
        _SLOTS[key] = list(_DELIVERY_HOURS)
    return _SLOTS[key]


def check_delivery_slot(florist_id: str, delivery_date: str, delivery_time: str) -> dict:
    validate_date(delivery_date)
    validate_time(delivery_time)
    open_slots = _seed_slots(f"{florist_id}|{delivery_date}")
    if delivery_time in open_slots:
        return {"status": "available", "requested_time": delivery_time, "alternatives": []}
    return {"status": "unavailable", "requested_time": delivery_time, "alternatives": open_slots}


def place_order(
    florist_id: str,
    bouquet_id: str,
    delivery_date: str,
    delivery_time: str,
    recipient_name: str,
    recipient_address: str,
    sender_contact: str,
) -> dict:
    if not recipient_name or not recipient_address or not sender_contact:
        raise ValidationError("recipient_name, recipient_address, and sender_contact are required to place an order")

    dedupe_key = (florist_id, bouquet_id, delivery_date, delivery_time, recipient_address, sender_contact)
    for record in _ORDERS.values():
        if record["_dedupe_key"] == dedupe_key and record["status"] == "confirmed":
            return {"status": "confirmed", "booking_reference": record["booking_reference"], "duplicate": True}

    availability = check_delivery_slot(florist_id, delivery_date, delivery_time)
    if availability["status"] != "available":
        return {"status": "failed", "reason": "slot_unavailable", "alternatives": availability["alternatives"]}

    _seed_slots(f"{florist_id}|{delivery_date}").remove(delivery_time)
    reference = f"ORD-{uuid.uuid4().hex[:8].upper()}"
    _ORDERS[reference] = {
        "booking_reference": reference,
        "status": "confirmed",
        "florist_id": florist_id,
        "bouquet_id": bouquet_id,
        "delivery_date": delivery_date,
        "delivery_time": delivery_time,
        "recipient_name": recipient_name,
        "recipient_address": recipient_address,
        "sender_contact": sender_contact,
        "_dedupe_key": dedupe_key,
    }
    return {"status": "confirmed", "booking_reference": reference, "duplicate": False}


def get_order_details(booking_reference: str) -> dict:
    record = _ORDERS.get(booking_reference)
    if not record:
        return {"status": "not_found", "booking_reference": booking_reference}
    return {k: v for k, v in record.items() if not k.startswith("_")}


_TOOL_SPECS = {
    "search_florists": ToolDefinition(
        name="search_florists",
        description="Search real florists by city or name (OpenStreetMap).",
        input_schema={"type": "object", "properties": {"city": {"type": "string"}, "name": {"type": "string"}}},
        handler=search_florists,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    ),
    "get_bouquets": ToolDefinition(
        name="get_bouquets",
        description=(
            "Get a bouquet placeholder for a specific occasion from a florist. No real catalog "
            "data exists for arbitrary florists; this is a disclosed simulation, never a "
            "fabricated product name or price."
        ),
        input_schema={
            "type": "object",
            "properties": {"florist_id": {"type": "string"}, "occasion": {"type": "string"}},
            "required": ["florist_id", "occasion"],
        },
        handler=get_bouquets,
    ),
    "check_delivery_slot": ToolDefinition(
        name="check_delivery_slot",
        description="Check whether a delivery date/time slot is open; returns alternatives if not.",
        input_schema={
            "type": "object",
            "properties": {
                "florist_id": {"type": "string"},
                "delivery_date": {"type": "string", "description": "YYYY-MM-DD"},
                "delivery_time": {"type": "string", "description": "24-hour HH:MM"},
            },
            "required": ["florist_id", "delivery_date", "delivery_time"],
        },
        handler=check_delivery_slot,
    ),
    "place_order": ToolDefinition(
        name="place_order",
        description="Place a bouquet delivery order. Only call after the user has explicitly confirmed.",
        input_schema={
            "type": "object",
            "properties": {
                "florist_id": {"type": "string"},
                "bouquet_id": {"type": "string"},
                "delivery_date": {"type": "string"},
                "delivery_time": {"type": "string"},
                "recipient_name": {"type": "string"},
                "recipient_address": {"type": "string"},
                "sender_contact": {"type": "string"},
            },
            "required": [
                "florist_id",
                "bouquet_id",
                "delivery_date",
                "delivery_time",
                "recipient_name",
                "recipient_address",
                "sender_contact",
            ],
        },
        handler=place_order,
        requires_approval=True,
        side_effect="irreversible",
    ),
    "get_order_details": ToolDefinition(
        name="get_order_details",
        description="Retrieve and verify a placed order by its reference number.",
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

_SYSTEM_PROMPT = """You are an interactive florist order booking agent.

Collect, in natural conversation: florist, bouquet/occasion, delivery
date, and delivery time. Use search_florists to find a real florist
(OpenStreetMap data) and get_bouquets to get an occasion placeholder —
there is no real catalog data available, so never invent a bouquet
name or price; only use exactly what get_bouquets returns. Never state
availability or an order confirmation unless a tool result confirms
it; delivery slots and the order itself are a disclosed simulation,
since no public API exposes a real florist's actual scheduling system.
Before calling place_order, summarize florist/bouquet/delivery date/
time and ask for explicit yes/no confirmation; only call it after the
user says yes. If a slot is unavailable, offer the alternatives a tool
returns. Ask for recipient name, recipient address, and sender contact
before ordering. Be concise.
"""


def _apply_tool_result(tool_name: str, tool_input: dict, result: dict, state: TaskState) -> None:
    if tool_name == "search_florists" and result.get("results"):
        first = result["results"][0]
        if state.set_slots(florist_name=first["name"], florist_id=first["florist_id"]):
            state.reset_execution_outcome()
    elif tool_name == "get_bouquets" and result.get("results"):
        first = result["results"][0]
        state.set_slots(bouquet_name=first["name"], bouquet_id=first["bouquet_id"])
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


def _resolve_florist(text: str, _state: TaskState) -> dict | None:
    """Rule-based-mode-only: real florist search by name/city text."""
    matches = search_florists(name=text) or search_florists(city=text)
    if not matches:
        return None
    florist = matches[0]
    return {"florist_id": florist["florist_id"], "florist_name": florist["name"]}


def _resolve_bouquet(text: str, state: TaskState) -> dict | None:
    """Rule-based-mode-only: uses the florist already chosen (from the
    previous field) plus this turn's occasion text — same disclosed
    placeholder `get_bouquets` always returns, no fixed catalog.
    """
    florist_id = state.slots.get("florist_id")
    if not florist_id or not text.strip():
        return None
    bouquets = get_bouquets(florist_id=florist_id, occasion=text)
    if not bouquets:
        return None
    bouquet = bouquets[0]
    return {"bouquet_id": bouquet["bouquet_id"], "bouquet_name": bouquet["name"]}


_RULE_BASED_FIELDS = (
    RuleField(name="florist_id", prompt="Which florist or city?", resolver=_resolve_florist),
    RuleField(
        name="bouquet_id", prompt="What occasion? (e.g. birthday, sympathy, romance)", resolver=_resolve_bouquet
    ),
    RuleField(name="delivery_date", prompt="Delivery date? (YYYY-MM-DD)"),
    RuleField(name="delivery_time", prompt="Delivery time? (24-hour HH:MM)", retry_on_unavailable=True),
    RuleField(name="recipient_name", prompt="Recipient's full name?"),
    RuleField(name="recipient_address", prompt="Recipient's delivery address?"),
    RuleField(name="sender_contact", prompt="Your (sender's) contact email or phone?"),
)

FLORIST_DOMAIN = DomainConfig(
    key="florist",
    label="Florist Order Booking Agent",
    required_fields=("florist_name", "bouquet_name", "delivery_date", "delivery_time"),
    tool_specs=_TOOL_SPECS,
    system_prompt=_SYSTEM_PROMPT,
    apply_tool_result=_apply_tool_result,
    greeting="Hello! I can help you order and schedule flower delivery. What would you like to do?",
    rule_based_fields=_RULE_BASED_FIELDS,
    availability_tool_name="check_delivery_slot",
)
