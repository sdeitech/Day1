"""Tools: the agent's "body". Each tool is deterministic code with strict
validation; the LLM decides *when* to call them, never *whether* the data is valid.

Tools are grouped per runtime environment. The agent only sees the tools of
the environment it runs in, so a clinic agent cannot place a flower order.
"""

from __future__ import annotations

import re
from datetime import date as Date

from .data import (
    DELIVERY_SLOT_CAPACITY,
    DELIVERY_SLOTS,
    DOCTORS,
    PRODUCTS,
    Store,
    clinic_slots_for,
)


class ToolError(Exception):
    """A validation failure that is reported back to the model as is_error."""


# Tools that change data. The harness asks the human before running them.
WRITE_TOOLS = {"book_appointment", "cancel_appointment", "place_order", "cancel_order"}

PHONE_RE = re.compile(r"^(\+91)?[6-9]\d{9}$")
NAME_RE = re.compile(r"^[A-Za-z][A-Za-z .'-]{1,59}$")


# ----------------------------------------------------------- validation ----


def _parse_date(value: str, store: Store) -> Date:
    try:
        d = Date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ToolError(f"'{value}' is not a valid date. Use YYYY-MM-DD.")
    if d < store.today:
        raise ToolError(f"{d.isoformat()} is in the past (today is {store.today.isoformat()}).")
    if d > store.max_booking_date:
        raise ToolError(f"Bookings are only open until {store.max_booking_date.isoformat()}.")
    return d


def _check_phone(phone: str) -> str:
    cleaned = phone.replace(" ", "").replace("-", "") if isinstance(phone, str) else ""
    if not PHONE_RE.match(cleaned):
        raise ToolError("Phone number must be a valid 10-digit Indian mobile number.")
    return cleaned


def _check_name(name: str) -> str:
    if not isinstance(name, str) or not NAME_RE.match(name.strip()):
        raise ToolError("Name must be 2-60 letters (spaces, dots, apostrophes and hyphens allowed).")
    return name.strip()


def _doctor(doctor_id: str) -> dict:
    for d in DOCTORS:
        if d["doctor_id"] == doctor_id:
            return d
    raise ToolError(f"Unknown doctor_id '{doctor_id}'. Call list_doctors first.")


def _product(product_id: str) -> dict:
    for p in PRODUCTS:
        if p["product_id"] == product_id:
            return p
    raise ToolError(f"Unknown product_id '{product_id}'. Call list_products first.")


# ---------------------------------------------------------- clinic tools ----


def list_doctors(store: Store, specialty: str | None = None) -> dict:
    docs = DOCTORS
    if specialty:
        docs = [d for d in DOCTORS if specialty.lower() in d["specialty"].lower()]
    return {"doctors": docs, "all_specialties": sorted({d["specialty"] for d in DOCTORS})}


def _free_clinic_slots(store: Store, doctor_id: str, d: Date) -> list[str]:
    taken = {
        a["time"] for a in store.appointments.values()
        if a["doctor_id"] == doctor_id and a["date"] == d.isoformat() and a["status"] == "booked"
    }
    return [s for s in clinic_slots_for(d) if s not in taken]


def check_availability(store: Store, doctor_id: str, date: str) -> dict:
    doc = _doctor(doctor_id)
    d = _parse_date(date, store)
    result = {"doctor": doc["name"], "date": d.isoformat(), "available_slots": _free_clinic_slots(store, doctor_id, d)}
    if not clinic_slots_for(d):
        result["note"] = "The clinic is closed on Sundays."
    return result


def book_appointment(store: Store, doctor_id: str, date: str, time: str,
                     patient_name: str, patient_phone: str, reason: str) -> dict:
    doc = _doctor(doctor_id)
    d = _parse_date(date, store)
    if time not in _free_clinic_slots(store, doctor_id, d):
        raise ToolError(f"{time} on {d.isoformat()} is not available for {doc['name']}. Call check_availability.")
    if not isinstance(reason, str) or not reason.strip():
        raise ToolError("A short reason for the visit is required.")
    booking_id = store.next_id("APT")
    store.appointments[booking_id] = {
        "booking_id": booking_id, "doctor_id": doctor_id, "doctor": doc["name"],
        "date": d.isoformat(), "time": time, "patient_name": _check_name(patient_name),
        "patient_phone": _check_phone(patient_phone), "reason": reason.strip()[:200], "status": "booked",
    }
    return store.appointments[booking_id]


def cancel_appointment(store: Store, booking_id: str) -> dict:
    appt = store.appointments.get(booking_id)
    if not appt or appt["status"] != "booked":
        raise ToolError(f"No active appointment with id '{booking_id}'.")
    appt["status"] = "cancelled"
    return appt


# --------------------------------------------------------- florist tools ----


def list_products(store: Store, category: str | None = None) -> dict:
    items = [p for p in PRODUCTS if not category or p["category"] == category.lower()]
    return {"products": [{**p, "stock": store.stock[p["product_id"]]} for p in items],
            "all_categories": sorted({p["category"] for p in PRODUCTS})}


def _slot_load(store: Store, d: Date, slot: str) -> int:
    return sum(1 for o in store.orders.values()
               if o["delivery_date"] == d.isoformat() and o["delivery_slot"] == slot and o["status"] == "placed")


def check_delivery_slots(store: Store, date: str) -> dict:
    d = _parse_date(date, store)
    free = [s for s in DELIVERY_SLOTS if _slot_load(store, d, s) < DELIVERY_SLOT_CAPACITY]
    return {"date": d.isoformat(), "available_slots": free}


def place_order(store: Store, items: list, delivery_date: str, delivery_slot: str,
                customer_name: str, customer_phone: str, address: str, card_message: str | None = None) -> dict:
    if not isinstance(items, list) or not items:
        raise ToolError("At least one item is required.")
    lines, total, wanted = [], 0, {}
    for it in items:
        p = _product(it.get("product_id"))
        qty = it.get("quantity")
        if not isinstance(qty, int) or not 1 <= qty <= 20:
            raise ToolError(f"Quantity for {p['name']} must be a whole number between 1 and 20.")
        wanted[p["product_id"]] = wanted.get(p["product_id"], 0) + qty
        lines.append({"product_id": p["product_id"], "name": p["name"], "quantity": qty,
                      "line_total_inr": p["price_inr"] * qty})
        total += p["price_inr"] * qty
    for pid, qty in wanted.items():
        if store.stock[pid] < qty:
            raise ToolError(f"Only {store.stock[pid]} of {_product(pid)['name']} left in stock.")
    d = _parse_date(delivery_date, store)
    if delivery_slot not in DELIVERY_SLOTS:
        raise ToolError(f"Delivery slot must be one of {DELIVERY_SLOTS}.")
    if _slot_load(store, d, delivery_slot) >= DELIVERY_SLOT_CAPACITY:
        raise ToolError(f"The {delivery_slot} slot on {d.isoformat()} is full. Call check_delivery_slots.")
    if not isinstance(address, str) or len(address.strip()) < 10:
        raise ToolError("A full delivery address (at least 10 characters) is required.")
    name, phone = _check_name(customer_name), _check_phone(customer_phone)
    for pid, qty in wanted.items():
        store.stock[pid] -= qty
    order_id = store.next_id("ORD")
    store.orders[order_id] = {
        "order_id": order_id, "items": lines, "total_inr": total, "delivery_date": d.isoformat(),
        "delivery_slot": delivery_slot, "customer_name": name, "customer_phone": phone,
        "address": address.strip()[:300], "card_message": (card_message or "")[:200], "status": "placed",
    }
    return store.orders[order_id]


def cancel_order(store: Store, order_id: str) -> dict:
    order = store.orders.get(order_id)
    if not order or order["status"] != "placed":
        raise ToolError(f"No active order with id '{order_id}'.")
    for line in order["items"]:
        store.stock[line["product_id"]] += line["quantity"]
    order["status"] = "cancelled"
    return order


# ------------------------------------------------------------- schemas ----


def _schema(props: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": props,
            "required": list(props) if required is None else required, "additionalProperties": False}


_STR = {"type": "string"}
_NULLABLE_STR = {"type": ["string", "null"]}

CLINIC_TOOLS = [
    {"name": "list_doctors",
     "description": "List the clinic's doctors and specialties. Pass a specialty to filter, or null for all.",
     "input_schema": _schema({"specialty": _NULLABLE_STR})},
    {"name": "check_availability",
     "description": "Get free 30-minute appointment slots for one doctor on one date (YYYY-MM-DD).",
     "input_schema": _schema({"doctor_id": _STR, "date": _STR})},
    {"name": "book_appointment",
     "description": "Book an appointment. Only call after the patient has given every field and you have "
                    "checked availability. The human is asked to confirm before it runs.",
     "input_schema": _schema({"doctor_id": _STR, "date": _STR, "time": {"type": "string", "description": "HH:MM"},
                              "patient_name": _STR, "patient_phone": _STR, "reason": _STR})},
    {"name": "cancel_appointment",
     "description": "Cancel an existing appointment by booking id (APT-....).",
     "input_schema": _schema({"booking_id": _STR})},
]

FLORIST_TOOLS = [
    {"name": "list_products",
     "description": "List flowers/products with price (INR) and stock. Pass a category to filter, or null for all.",
     "input_schema": _schema({"category": _NULLABLE_STR})},
    {"name": "check_delivery_slots",
     "description": "Get delivery time slots that still have capacity on a date (YYYY-MM-DD).",
     "input_schema": _schema({"date": _STR})},
    {"name": "place_order",
     "description": "Place a flower order. Only call after the customer has given every field and you have "
                    "checked delivery slots. The human is asked to confirm before it runs.",
     "input_schema": _schema({
         "items": {"type": "array", "items": _schema({"product_id": _STR, "quantity": {"type": "integer"}})},
         "delivery_date": _STR, "delivery_slot": _STR, "customer_name": _STR, "customer_phone": _STR,
         "address": _STR, "card_message": _NULLABLE_STR})},
    {"name": "cancel_order",
     "description": "Cancel an existing flower order by order id (ORD-....).",
     "input_schema": _schema({"order_id": _STR})},
]

TOOLS = {"clinic": CLINIC_TOOLS, "florist": FLORIST_TOOLS}

HANDLERS = {
    "clinic": {"list_doctors": list_doctors, "check_availability": check_availability,
               "book_appointment": book_appointment, "cancel_appointment": cancel_appointment},
    "florist": {"list_products": list_products, "check_delivery_slots": check_delivery_slots,
                "place_order": place_order, "cancel_order": cancel_order},
}


def run_tool(runtime: str, store: Store, name: str, args: dict) -> dict:
    """Dispatch a tool call. Raises ToolError for anything the model should fix."""
    handler = HANDLERS[runtime].get(name)
    if handler is None:
        raise ToolError(f"Tool '{name}' is not available in the {runtime} runtime.")
    if not isinstance(args, dict):
        raise ToolError("Tool input must be an object.")
    try:
        return handler(store, **args)
    except TypeError as e:  # missing / unexpected arguments
        raise ToolError(f"Invalid arguments for {name}: {e}")
