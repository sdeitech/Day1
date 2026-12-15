"""Tool definitions and execution handlers for City Health Clinic and Bloom Flower Shop."""

from __future__ import annotations

import json
from typing import Any

from app.guardrails import (
    has_user_confirmed,
    resolve_date_input,
    validate_address,
    validate_bookable_date,
    validate_person_name,
    validate_phone,
)
from app.store import BookingStore

CLINIC_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_doctors_and_slots",
            "description": (
                "Look up available doctors and open appointment time slots at City Health Clinic. "
                "Can filter by medical specialty (e.g., Pediatrician, General Physician, Cardiologist, "
                "Dermatologist, Dentist), doctor name, or date."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "specialty": {
                        "type": ["string", "null"],
                        "description": "Doctor specialty such as Pediatrician, Dermatologist, Dentist, Cardiologist, General Physician.",
                    },
                    "doctor_name": {
                        "type": ["string", "null"],
                        "description": "Optional doctor's name or partial name.",
                    },
                    "date": {
                        "type": ["string", "null"],
                        "description": "Optional date such as 'today', 'tomorrow', or YYYY-MM-DD.",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "book_clinic_appointment",
            "description": (
                "Finalize and book a City Health Clinic appointment. ONLY call this after you have "
                "summarized all appointment details and the customer has explicitly confirmed."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "doctor_name": {
                        "type": "string",
                        "description": "Full name of the doctor (e.g. Dr. Maya Patel).",
                    },
                    "date": {
                        "type": "string",
                        "description": "Appointment date ('today', 'tomorrow', or YYYY-MM-DD).",
                    },
                    "time_slot": {
                        "type": "string",
                        "description": "Exact time slot string (e.g. '10:30 AM').",
                    },
                    "patient_name": {
                        "type": "string",
                        "description": "Full name of the patient.",
                    },
                    "patient_phone": {
                        "type": "string",
                        "description": "Patient's contact phone number.",
                    },
                    "reason": {
                        "type": ["string", "null"],
                        "description": "Brief reason for visit (optional).",
                    },
                },
                "required": ["doctor_name", "date", "time_slot", "patient_name", "patient_phone"],
            },
        },
    },
]

FLOWER_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "check_flower_catalog",
            "description": (
                "Look up Bloom Flower Shop bouquets, prices, occasions, and current stock availability."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": ["string", "null"],
                        "description": "Optional flower name or keyword (e.g. rose, sunflower, tulip, lily, orchid).",
                    },
                    "occasion": {
                        "type": ["string", "null"],
                        "description": "Optional occasion (e.g. birthday, anniversary, sympathy, thank you).",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "place_flower_order",
            "description": (
                "Finalize and place a flower delivery order with Bloom Flower Shop. ONLY call this after "
                "you have summarized the complete order details (bouquet, quantity, total price, recipient, "
                "address, delivery date/window) and the customer has explicitly confirmed."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "item_name": {
                        "type": "string",
                        "description": "Exact bouquet or arrangement name from the catalog.",
                    },
                    "quantity": {
                        "type": "integer",
                        "description": "Number of bouquets/items to order (1 to 20).",
                    },
                    "recipient_name": {
                        "type": "string",
                        "description": "Full name of the delivery recipient.",
                    },
                    "delivery_address": {
                        "type": "string",
                        "description": "Complete street delivery address.",
                    },
                    "delivery_date": {
                        "type": "string",
                        "description": "Delivery date ('today', 'tomorrow', or YYYY-MM-DD).",
                    },
                    "delivery_window": {
                        "type": ["string", "null"],
                        "description": "Preferred delivery window: Morning (9 AM - 12 PM), Afternoon (1 PM - 5 PM), or Evening (5 PM - 8 PM).",
                    },
                    "card_message": {
                        "type": ["string", "null"],
                        "description": "Optional gift card note.",
                    },
                },
                "required": [
                    "item_name",
                    "quantity",
                    "recipient_name",
                    "delivery_address",
                    "delivery_date",
                ],
            },
        },
    },
]


def get_tools_for_service(service: str) -> list[dict[str, Any]]:
    if service == "clinic":
        return CLINIC_TOOL_SCHEMAS
    if service == "flowers":
        return FLOWER_TOOL_SCHEMAS
    raise ValueError(f"Unsupported service: {service}")


class ToolExecutor:
    """Executes domain tools with strict validation and confirmation guardrails."""

    def __init__(self, store: BookingStore) -> None:
        self.store = store

    def execute(
        self,
        *,
        service: str,
        tool_name: str,
        arguments: dict[str, Any],
        session_id: str,
        history: list[dict[str, str]],
        latest_user_message: str,
    ) -> tuple[str, dict[str, Any] | None]:
        """Run a tool and return (json_for_llm, optional_confirmation_card)."""
        try:
            if service == "clinic" and tool_name == "search_doctors_and_slots":
                raw_date = str(arguments.get("date", "") or "")
                resolved_date = resolve_date_input(raw_date) if raw_date.strip() else ""
                doctors = self.store.search_doctors(
                    specialty=str(arguments.get("specialty", "") or ""),
                    doctor_name=str(arguments.get("doctor_name", "") or ""),
                    slot_date=resolved_date,
                )
                if not doctors:
                    return (
                        json.dumps({"found": False, "doctors": [], "message": "No matching doctors found."}),
                        None,
                    )
                # Strip internal doctor_id before returning to model to keep replies clean
                sanitized = [
                    {
                        "name": d["name"],
                        "specialty": d["specialty"],
                        "location": d["location"],
                        "fee": f"${d['fee_usd']}",
                        "available_slots_by_date": d["available_slots_by_date"],
                    }
                    for d in doctors
                ]
                return json.dumps({"found": True, "doctors": sanitized}), None

            if service == "clinic" and tool_name == "book_clinic_appointment":
                if not has_user_confirmed(history, latest_user_message):
                    return (
                        json.dumps(
                            {
                                "booked": False,
                                "needs_confirmation": True,
                                "instruction": (
                                    "Confirmation required: summarize the doctor, date, time, patient name, "
                                    "phone, and fee in plain English and ask the customer to confirm before booking."
                                ),
                            }
                        ),
                        None,
                    )

                doc_name = str(arguments.get("doctor_name", "") or "").strip()
                matches = self.store.search_doctors(doctor_name=doc_name)
                if not matches:
                    raise ValueError(f"Could not find a doctor matching '{doc_name}'.")
                if len(matches) > 1:
                    names = ", ".join(m["name"] for m in matches)
                    raise ValueError(f"Multiple doctors match '{doc_name}': {names}. Please specify one.")

                valid_date = validate_bookable_date(str(arguments.get("date", "") or ""))
                patient_name = validate_person_name(
                    str(arguments.get("patient_name", "") or ""), "patient name"
                )
                patient_phone = validate_phone(str(arguments.get("patient_phone", "") or ""))
                time_slot = str(arguments.get("time_slot", "") or "").strip()
                reason = str(arguments.get("reason", "") or "").strip()

                card = self.store.book_appointment(
                    session_id=session_id,
                    doctor_id=matches[0]["doctor_id"],
                    slot_date=valid_date,
                    time_slot=time_slot,
                    patient_name=patient_name,
                    patient_phone=patient_phone,
                    reason=reason,
                )
                return (
                    json.dumps(
                        {
                            "booked": True,
                            "reference_code": card["reference_code"],
                            "doctor": card["doctor_name"],
                            "date": card["date"],
                            "time": card["time"],
                            "patient_name": card["patient_name"],
                        }
                    ),
                    card,
                )

            if service == "flowers" and tool_name == "check_flower_catalog":
                items = self.store.search_flowers(
                    query=str(arguments.get("query", "") or ""),
                    occasion=str(arguments.get("occasion", "") or ""),
                )
                sanitized = [
                    {
                        "name": i["name"],
                        "description": i["description"],
                        "price": f"${i['price_usd']:.2f}",
                        "in_stock": i["stock"],
                        "occasions": i["occasions"],
                    }
                    for i in items
                ]
                return json.dumps({"found": bool(sanitized), "items": sanitized}), None

            if service == "flowers" and tool_name == "place_flower_order":
                if not has_user_confirmed(history, latest_user_message):
                    return (
                        json.dumps(
                            {
                                "ordered": False,
                                "needs_confirmation": True,
                                "instruction": (
                                    "Confirmation required: summarize the bouquet, quantity, total price, "
                                    "recipient, delivery address, and delivery date/window in plain English "
                                    "and ask the customer to confirm before placing the order."
                                ),
                            }
                        ),
                        None,
                    )

                item_name = str(arguments.get("item_name", "") or "").strip()
                matches = self.store.search_flowers(query=item_name)
                if not matches:
                    raise ValueError(f"Could not find a flower arrangement matching '{item_name}'.")
                # Prefer exact case-insensitive match if multiple
                exact = [m for m in matches if m["name"].lower() == item_name.lower()]
                chosen = exact[0] if exact else matches[0]
                if not exact and len(matches) > 1:
                    names = ", ".join(m["name"] for m in matches)
                    raise ValueError(f"Multiple bouquets match '{item_name}': {names}. Please specify one.")

                try:
                    qty = int(arguments.get("quantity", 0))
                except (TypeError, ValueError):
                    raise ValueError("Please provide a valid whole number quantity.")
                if qty < 1 or qty > 20:
                    raise ValueError("You can order between 1 and 20 bouquets per order.")

                recipient = validate_person_name(
                    str(arguments.get("recipient_name", "") or ""), "recipient name"
                )
                address = validate_address(str(arguments.get("delivery_address", "") or ""))
                delivery_date = validate_bookable_date(str(arguments.get("delivery_date", "") or ""))
                delivery_window = (
                    str(arguments.get("delivery_window", "") or "").strip()
                    or "Afternoon (1 PM - 5 PM)"
                )
                card_message = str(arguments.get("card_message", "") or "").strip()

                card = self.store.place_flower_order(
                    session_id=session_id,
                    item_id=chosen["item_id"],
                    quantity=qty,
                    recipient_name=recipient,
                    delivery_address=address,
                    delivery_date=delivery_date,
                    delivery_window=delivery_window,
                    card_message=card_message,
                )
                return (
                    json.dumps(
                        {
                            "ordered": True,
                            "reference_code": card["reference_code"],
                            "item_name": card["item_name"],
                            "quantity": card["quantity"],
                            "total_price": card["total_price"],
                            "delivery_date": card["delivery_date"],
                        }
                    ),
                    card,
                )

            return json.dumps({"error": "That action is not available in this service mode."}), None
        except ValueError as exc:
            return json.dumps({"error": str(exc)}), None
        except Exception:
            return json.dumps({"error": "Unable to complete that request right now."}), None
