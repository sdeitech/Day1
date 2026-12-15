"""Context extraction, multi-turn merging, and missing-information detection."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.models.conversation import ConversationState

REQUIRED_FIELDS_BY_INTENT: dict[str, list[str]] = {
    "clinic_appointment_booking": ["patient_name", "specialization", "date", "time_preference", "contact"],
    "clinic_cancel": ["appointment_id"],
    "clinic_reschedule": ["appointment_id", "new_date", "new_slot"],
    "florist_ordering": ["flower_type", "bouquet_preference", "quantity", "delivery_date", "delivery_location", "customer_name", "customer_contact"],
    "florist_cancel": ["order_id"],
}

FIELD_PROMPTS: dict[str, str] = {
    "patient_name": "patient's full name",
    "specialization": "doctor specialization (e.g. dermatology, cardiology, general medicine)",
    "date": "preferred appointment date",
    "time_preference": "preferred time (morning, afternoon, or evening)",
    "contact": "contact phone number or email",
    "appointment_id": "appointment ID (e.g. APT-XXXXXXXX)",
    "new_date": "new preferred date",
    "new_slot": "new preferred time slot (e.g. 14:00)",
    "flower_type": "flower type (e.g. Red Roses, White Lilies, Mixed Tulips)",
    "bouquet_preference": "bouquet style (classic wrap, hand-tied, luxury box, or glass vase)",
    "quantity": "quantity",
    "delivery_date": "delivery date",
    "delivery_location": "delivery location/address",
    "customer_name": "customer's full name",
    "customer_contact": "customer contact phone or email",
    "order_id": "order ID (e.g. ORD-XXXXXXXX)",
}


class ContextManager:
    """Maintains and merges conversational entities and detects missing required fields."""

    def __init__(self, timezone_name: str = "Asia/Kolkata") -> None:
        self.timezone_name = timezone_name

    def current_date_iso(self) -> str:
        return datetime.now(ZoneInfo(self.timezone_name)).date().isoformat()

    @staticmethod
    def merge_entities(state: ConversationState, intent: str, extracted: dict[str, Any]) -> dict[str, Any]:
        if state.active_intent and state.active_intent != intent:
            # New domain/intent resets previous workflow entities unless switching from booking to reschedule/cancel.
            if not (state.active_intent.startswith("clinic") and intent.startswith("clinic")):
                state.entities = {}
        state.active_intent = intent
        for k, v in extracted.items():
            if v is not None and v != "":
                state.entities[k] = v
        return dict(state.entities)

    @staticmethod
    def detect_missing_fields(intent: str, entities: dict[str, Any]) -> list[str]:
        required = REQUIRED_FIELDS_BY_INTENT.get(intent, [])
        missing = [f for f in required if entities.get(f) in (None, "")]
        # If user specified an exact slot (e.g. "14:00"), time_preference is satisfied.
        if "time_preference" in missing and entities.get("slot"):
            missing.remove("time_preference")
        return missing

    @staticmethod
    def format_missing_question(missing_fields: list[str]) -> str:
        labels = [FIELD_PROMPTS.get(f, f.replace("_", " ")) for f in missing_fields]
        if len(labels) == 1:
            return f"Could you please provide your {labels[0]}?"
        return "To continue, could you please provide: " + ", ".join(labels[:-1]) + f", and {labels[-1]}?"
