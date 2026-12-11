"""Tool catalogue: JSON schemas the model sees, the handler that runs each tool, and its risk level.

Adding a tool = add one ToolSpec here. The same list feeds the Claude API agent loop and the MCP server.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from ..services import Services

Handler = Callable[[Services, str, dict[str, Any]], Any]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Handler
    domain: str                       # "clinic" | "flowers" | "common"
    requires_approval: bool = False   # human-in-the-loop gate before execution
    summarize: Callable[[dict[str, Any]], str] | None = None  # text shown on the approval prompt

    def to_api(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "input_schema": self.input_schema}


def _obj(properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


DATE = {"type": "string", "description": "Date as YYYY-MM-DD."}
PATIENT = _obj({
    "name": {"type": "string"},
    "phone": {"type": "string"},
    "age": {"type": "integer"},
    "gender": {"type": "string"},
    "email": {"type": "string"},
}, ["name", "phone"])


def _fmt_kv(d: dict[str, Any]) -> str:
    return ", ".join(f"{k}={v}" for k, v in d.items() if v not in (None, "", [], {}))


TOOLS: list[ToolSpec] = [
    # ------------------------------------------------------------------ clinic
    ToolSpec(
        name="search_clinics",
        domain="clinic",
        description=(
            "Find clinics and hospitals near a location, optionally filtered by specialization and whether "
            "they are open on a given date. Returns distance, rating, hours and specializations, nearest first. "
            "Get coordinates from get_user_location unless the user gave a different place."
        ),
        input_schema=_obj({
            "lat": {"type": "number"}, "lng": {"type": "number"},
            "radius_km": {"type": "number", "description": "Search radius, default 10."},
            "specialization": {"type": "string", "description": "e.g. dermatology, cardiology, pediatrics, dentistry."},
            "open_on": DATE,
        }, ["lat", "lng"]),
        handler=lambda s, u, a: s.clinic.search_clinics(a["lat"], a["lng"], a.get("radius_km", 10.0),
                                                       a.get("specialization"), a.get("open_on")),
    ),
    ToolSpec(
        name="search_doctors",
        domain="clinic",
        description=(
            "Search doctors by specialization, clinic, name or spoken language. Each result includes clinic, "
            "fee, rating, experience and the doctor's next available slot, which makes it the best first call "
            "for comparing options. Pass lat/lng to get distance and sort by proximity."
        ),
        input_schema=_obj({
            "specialization": {"type": "string"},
            "clinic_id": {"type": "string"},
            "name": {"type": "string"},
            "language": {"type": "string"},
            "lat": {"type": "number"}, "lng": {"type": "number"},
            "radius_km": {"type": "number", "description": "Only applies with lat/lng. Default 15."},
        }),
        handler=lambda s, u, a: s.clinic.search_doctors(a.get("specialization"), a.get("clinic_id"), a.get("lat"),
                                                       a.get("lng"), a.get("radius_km", 15.0), a.get("name"),
                                                       a.get("language")),
    ),
    ToolSpec(
        name="get_doctor_availability",
        domain="clinic",
        description=(
            "Day-by-day overview of a doctor's free slots (count, first and last free time) for up to 14 days. "
            "Use it to find which days work before fetching exact slots."
        ),
        input_schema=_obj({
            "doctor_id": {"type": "string"},
            "start_date": DATE,
            "days": {"type": "integer", "description": "1-14, default 7."},
        }, ["doctor_id"]),
        handler=lambda s, u, a: s.clinic.get_doctor_availability(a["doctor_id"], a.get("start_date"), a.get("days", 7)),
    ),
    ToolSpec(
        name="get_available_slots",
        domain="clinic",
        description=(
            "Exact bookable 30-minute slots for one doctor on one date, optionally filtered to morning (<12), "
            "afternoon (12-17) or evening (17+). Returns slot_id values needed by book_appointment and "
            "reschedule_appointment. Slots go stale; re-fetch if a booking says the slot is unavailable."
        ),
        input_schema=_obj({
            "doctor_id": {"type": "string"},
            "date": DATE,
            "time_of_day": {"type": "string", "enum": ["morning", "afternoon", "evening"]},
        }, ["doctor_id", "date"]),
        handler=lambda s, u, a: s.clinic.get_available_slots(a["doctor_id"], a["date"], a.get("time_of_day")),
    ),
    ToolSpec(
        name="book_appointment",
        domain="clinic",
        requires_approval=True,
        description=(
            "Book an appointment slot for a patient. Requires the patient's name and phone; ask for them if "
            "unknown (check saved preferences first). The user is shown an approval prompt before this runs. "
            "Returns appointment_id, confirmation code and visit instructions."
        ),
        input_schema=_obj({
            "doctor_id": {"type": "string"},
            "slot_id": {"type": "string"},
            "patient": PATIENT,
            "reason": {"type": "string", "description": "Short reason for visit, if the user gave one."},
        }, ["doctor_id", "slot_id", "patient"]),
        handler=lambda s, u, a: s.clinic.book_appointment(u, a["doctor_id"], a["slot_id"], a["patient"], a.get("reason")),
        summarize=lambda a: (f"Book slot {a.get('slot_id')} with doctor {a.get('doctor_id')} for "
                             f"{(a.get('patient') or {}).get('name')} ({(a.get('patient') or {}).get('phone')})"
                             + (f" - reason: {a['reason']}" if a.get("reason") else "")),
    ),
    ToolSpec(
        name="reschedule_appointment",
        domain="clinic",
        requires_approval=True,
        description="Move an existing booked appointment to a new slot_id (from get_available_slots). Needs approval.",
        input_schema=_obj({"appointment_id": {"type": "string"}, "new_slot_id": {"type": "string"}},
                          ["appointment_id", "new_slot_id"]),
        handler=lambda s, u, a: s.clinic.reschedule_appointment(u, a["appointment_id"], a["new_slot_id"]),
        summarize=lambda a: f"Reschedule {a.get('appointment_id')} to slot {a.get('new_slot_id')}",
    ),
    ToolSpec(
        name="cancel_appointment",
        domain="clinic",
        requires_approval=True,
        description=(
            "Cancel a booked appointment. Cancelling within 4 hours of the start may incur a fee, which the "
            "result reports. Needs approval."
        ),
        input_schema=_obj({"appointment_id": {"type": "string"}, "reason": {"type": "string"}}, ["appointment_id"]),
        handler=lambda s, u, a: s.clinic.cancel_appointment(u, a["appointment_id"], a.get("reason")),
        summarize=lambda a: f"Cancel appointment {a.get('appointment_id')}",
    ),
    ToolSpec(
        name="get_appointment_details",
        domain="clinic",
        description=(
            "Look up one appointment by id, or list the user's appointments filtered by status "
            "(upcoming, past, cancelled, all). Use it when the user refers to 'my appointment' without an id."
        ),
        input_schema=_obj({
            "appointment_id": {"type": "string"},
            "status": {"type": "string", "enum": ["upcoming", "past", "cancelled", "all"]},
        }),
        handler=lambda s, u, a: s.clinic.get_appointment_details(u, a.get("appointment_id"), a.get("status")),
    ),
    # ------------------------------------------------------------------ flowers (Flourish)
    ToolSpec(
        name="search_flowers",
        domain="flowers",
        description=(
            "Search the Flourish catalogue for bouquets and arrangements. Filter by occasion (birthday, "
            "anniversary, wedding, congratulations, get well, sympathy, thank you, friendship, new baby...), "
            "price range in INR, colors, flower type, or free text. Results are ranked for the occasion."
        ),
        input_schema=_obj({
            "query": {"type": "string"},
            "occasion": {"type": "string"},
            "min_price": {"type": "number"}, "max_price": {"type": "number"},
            "colors": {"type": "array", "items": {"type": "string"}},
            "flower_type": {"type": "string", "description": "rose, lily, orchid, tulip, gerbera, sunflower, ..."},
            "delivery_city": {"type": "string"},
            "limit": {"type": "integer", "description": "1-15, default 6."},
        }),
        handler=lambda s, u, a: s.flourish.search_flowers(a.get("query"), a.get("occasion"), a.get("min_price"),
                                                         a.get("max_price"), a.get("colors"), a.get("flower_type"),
                                                         a.get("delivery_city"), a.get("limit", 6)),
    ),
    ToolSpec(
        name="get_flower_details",
        domain="flowers",
        description="Full details for one product: size options and prices, add-ons, stock, delivery cities, slots and fees.",
        input_schema=_obj({"product_id": {"type": "string"}}, ["product_id"]),
        handler=lambda s, u, a: s.flourish.get_flower_details(a["product_id"]),
    ),
    ToolSpec(
        name="check_flower_availability",
        domain="flowers",
        description=(
            "Check stock for a quantity and the delivery slots open on a date in a city. Suggests in-stock "
            "alternatives when the product is unavailable. Call before add_to_cart when a date is known."
        ),
        input_schema=_obj({
            "product_id": {"type": "string"},
            "quantity": {"type": "integer"},
            "delivery_date": DATE,
            "delivery_city": {"type": "string"},
        }, ["product_id"]),
        handler=lambda s, u, a: s.flourish.check_flower_availability(a["product_id"], a.get("quantity", 1),
                                                                    a.get("delivery_date"), a.get("delivery_city")),
    ),
    ToolSpec(
        name="add_to_cart",
        domain="flowers",
        description="Add a product to the user's Flourish cart with size (default standard), quantity and optional add-ons.",
        input_schema=_obj({
            "product_id": {"type": "string"},
            "quantity": {"type": "integer"},
            "size": {"type": "string", "description": "standard, deluxe, premium or large, as offered."},
            "add_ons": {"type": "array", "items": {"type": "string", "enum": ["chocolates", "teddy", "card", "cake", "vase"]}},
        }, ["product_id"]),
        handler=lambda s, u, a: s.flourish.add_to_cart(u, a["product_id"], a.get("quantity", 1), a.get("size"),
                                                      a.get("add_ons")),
    ),
    ToolSpec(
        name="get_cart_details",
        domain="flowers",
        description="Show the cart: lines (with line_id), quantities, add-ons and subtotal.",
        input_schema=_obj({}),
        handler=lambda s, u, a: s.flourish.get_cart_details(u),
    ),
    ToolSpec(
        name="remove_from_cart",
        domain="flowers",
        description="Remove one cart line by line_id (from get_cart_details).",
        input_schema=_obj({"line_id": {"type": "string"}}, ["line_id"]),
        handler=lambda s, u, a: s.flourish.remove_from_cart(u, a["line_id"]),
    ),
    ToolSpec(
        name="checkout_order",
        domain="flowers",
        requires_approval=True,
        description=(
            "Place the order for everything in the cart. Needs recipient name and phone, delivery address, "
            "city, date and slot (morning, afternoon, evening, midnight), and a payment method already saved "
            "on the user's Flourish account (saved_card, saved_upi) or cash_on_delivery. Never ask the user "
            "for card numbers. The user sees the cart total and must approve before the order is placed."
        ),
        input_schema=_obj({
            "recipient": _obj({"name": {"type": "string"}, "phone": {"type": "string"}}, ["name", "phone"]),
            "delivery": _obj({
                "address": {"type": "string"},
                "city": {"type": "string"},
                "pincode": {"type": "string"},
                "date": DATE,
                "slot": {"type": "string", "enum": ["morning", "afternoon", "evening", "midnight"]},
                "instructions": {"type": "string"},
            }, ["address", "city", "date", "slot"]),
            "gift_message": {"type": "string"},
            "payment_method": {"type": "string", "enum": ["saved_card", "saved_upi", "cash_on_delivery"]},
        }, ["recipient", "delivery", "payment_method"]),
        handler=lambda s, u, a: s.flourish.checkout_order(u, a["recipient"], a["delivery"], a.get("gift_message"),
                                                         a["payment_method"]),
        summarize=lambda a: (f"Place Flourish order to {(a.get('recipient') or {}).get('name')} at "
                             f"{(a.get('delivery') or {}).get('address')}, {(a.get('delivery') or {}).get('city')} on "
                             f"{(a.get('delivery') or {}).get('date')} ({(a.get('delivery') or {}).get('slot')}), "
                             f"paying by {a.get('payment_method')}"
                             + (f" - card message: \"{a['gift_message']}\"" if a.get("gift_message") else "")),
    ),
    ToolSpec(
        name="track_flower_order",
        domain="flowers",
        description="Get the delivery status and timeline of a Flourish order by order_id.",
        input_schema=_obj({"order_id": {"type": "string"}}, ["order_id"]),
        handler=lambda s, u, a: s.flourish.track_flower_order(u, a["order_id"]),
    ),
    # ------------------------------------------------------------------ common
    ToolSpec(
        name="get_user_location",
        domain="common",
        description="The user's current/home location (address, city, lat, lng). Use before searching nearby clinics.",
        input_schema=_obj({}),
        handler=lambda s, u, a: s.common.get_user_location(u),
    ),
    ToolSpec(
        name="get_current_datetime",
        domain="common",
        description=(
            "Current date, time and weekday in the user's timezone. Call it before resolving relative dates "
            "such as 'tomorrow', 'this Friday' or 'next week'."
        ),
        input_schema=_obj({"timezone": {"type": "string", "description": "IANA name; defaults to the user's."}}),
        handler=lambda s, u, a: s.common.get_current_datetime(a.get("timezone")),
    ),
    ToolSpec(
        name="send_notification",
        domain="common",
        requires_approval=True,
        description=(
            "Send or schedule a notification to the user (sms, email, push, whatsapp), e.g. a booking "
            "confirmation or an appointment reminder. Set send_at (ISO-8601 with offset) to schedule; a good "
            "reminder time is 24 hours and/or 2 hours before the appointment. Needs approval."
        ),
        input_schema=_obj({
            "channel": {"type": "string", "enum": ["sms", "email", "push", "whatsapp"]},
            "message": {"type": "string"},
            "subject": {"type": "string"},
            "send_at": {"type": "string", "description": "ISO-8601 datetime; omit to send now."},
            "related_id": {"type": "string", "description": "appointment_id or order_id this is about."},
        }, ["channel", "message"]),
        handler=lambda s, u, a: s.common.send_notification(u, a["channel"], a["message"], a.get("subject"),
                                                          a.get("send_at"), a.get("related_id")),
        summarize=lambda a: (f"{'Schedule' if a.get('send_at') else 'Send'} {a.get('channel')} to you"
                             + (f" at {a['send_at']}" if a.get("send_at") else "") + f": \"{a.get('message')}\""),
    ),
    ToolSpec(
        name="save_user_preferences",
        domain="common",
        description=(
            "Remember facts the user wants kept across sessions, as key/value pairs, e.g. patient_name, "
            "patient_phone, preferred_doctor_language, preferred_time_of_day, favourite_flowers, "
            "default_payment_method, saved_addresses, home_location ({lat,lng,address,city}). "
            "Set a key to null to forget it. Only save what the user shared or asked you to remember."
        ),
        input_schema=_obj({"preferences": {"type": "object"}}, ["preferences"]),
        handler=lambda s, u, a: s.common.save_user_preferences(u, a["preferences"]),
    ),
]

TOOLS_BY_NAME: dict[str, ToolSpec] = {t.name: t for t in TOOLS}


def describe_action(spec: ToolSpec, args: dict[str, Any]) -> str:
    return spec.summarize(args) if spec.summarize else f"{spec.name}({_fmt_kv(args)})"
