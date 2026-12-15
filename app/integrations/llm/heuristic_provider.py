"""Zero-dependency deterministic NLU/entity extractor for offline operation & repeatable tests."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

from app.integrations.llm.base import LLMProvider

SPECIALIZATION_ALIASES: dict[str, str] = {
    "dermatologist": "dermatology",
    "dermatology": "dermatology",
    "skin doctor": "dermatology",
    "cardiologist": "cardiology",
    "cardiology": "cardiology",
    "heart doctor": "cardiology",
    "general physician": "general medicine",
    "general medicine": "general medicine",
    "gp": "general medicine",
}

FLOWER_ALIASES: dict[str, str] = {
    "red roses": "Red Roses",
    "red rose": "Red Roses",
    "roses": "Red Roses",
    "rose": "Red Roses",
    "white lilies": "White Lilies",
    "lilies": "White Lilies",
    "lily": "White Lilies",
    "mixed tulips": "Mixed Tulips",
    "tulips": "Mixed Tulips",
    "tulip": "Mixed Tulips",
    "purple orchids": "Purple Orchids",
    "orchids": "Purple Orchids",
    "orchid": "Purple Orchids",
}

BOUQUET_STYLES = ("classic wrap", "luxury box", "hand-tied", "glass vase")
LOCATIONS = ("indiranagar", "koramangala", "whitefield", "bangalore", "mumbai", "delhi")
WEEKDAYS = {
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
    "friday": 4, "saturday": 5, "sunday": 6,
}


def resolve_date_from_text(text: str, ref_date: date) -> str | None:
    """Resolve ISO dates or relative date expressions against ref_date."""
    iso_m = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", text)
    if iso_m:
        return iso_m.group(1)
    low = text.lower()
    if "day after tomorrow" in low:
        return (ref_date + timedelta(days=2)).isoformat()
    if "tomorrow" in low:
        return (ref_date + timedelta(days=1)).isoformat()
    if "today" in low:
        return ref_date.isoformat()
    if "yesterday" in low:
        return (ref_date - timedelta(days=1)).isoformat()
    m = re.search(r"\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", low)
    if m:
        target = WEEKDAYS[m.group(1)]
        days_ahead = (target - ref_date.weekday()) % 7
        if days_ahead == 0:
            days_ahead = 7
        return (ref_date + timedelta(days=days_ahead)).isoformat()
    return None


class HeuristicLLMProvider(LLMProvider):
    """Deterministic structured NLU provider used offline and in tests."""

    async def classify_and_extract(
        self,
        *,
        message: str,
        current_intent: str | None,
        current_entities: dict[str, Any],
        pending_missing_fields: list[str],
        reference_date_iso: str,
        timezone_name: str,
    ) -> dict[str, Any]:
        low = message.lower().strip()
        ref_date = date.fromisoformat(reference_date_iso)

        # 1. Intent classification
        intent = self._classify_intent(low, current_intent, pending_missing_fields)

        # 2. Entity extraction
        entities: dict[str, Any] = {}
        resolved_date = resolve_date_from_text(message, ref_date)

        # IDs
        apt_m = re.search(r"\b(APT-[A-Z0-9]+)\b", message, re.I)
        if apt_m:
            entities["appointment_id"] = apt_m.group(1).upper()
        ord_m = re.search(r"\b(ORD-[A-Z0-9]+)\b", message, re.I)
        if ord_m:
            entities["order_id"] = ord_m.group(1).upper()

        # Contact / phone / email
        phone_m = re.search(r"\b(\+?\d[\d\s-]{7,}\d)\b", message)
        email_m = re.search(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", message)
        contact_val = email_m.group(0) if email_m else (phone_m.group(1).strip() if phone_m else None)

        # Name extraction ("my name is X", "customer name X", "patient X")
        name_m = re.search(
            r"\b(?:customer\s+name(?:\s+is|\s*:)?|my\s+name\s+is|name\s*:|i\s+am|patient(?:\s+name)?(?:\s+is|\s*:)?)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)",
            message,
            re.I,
        )
        if name_m:
            nm = name_m.group(1).strip().title()
            if intent.startswith("clinic"):
                entities["patient_name"] = nm
            elif intent.startswith("florist"):
                entities["customer_name"] = nm

        # Clinic entities
        if intent.startswith("clinic"):
            for alias, spec in SPECIALIZATION_ALIASES.items():
                if alias in low:
                    entities["specialization"] = spec
                    break
            if resolved_date:
                if intent == "clinic_reschedule":
                    entities["new_date"] = resolved_date
                else:
                    entities["date"] = resolved_date
            for pref in ("morning", "afternoon", "evening"):
                if pref in low:
                    entities["time_preference"] = pref
                    break
            slot_m = re.search(r"\b(\d{1,2}:\d{2})\b", message)
            if slot_m:
                slot = slot_m.group(1).zfill(5)
                if intent == "clinic_reschedule":
                    entities["new_slot"] = slot
                else:
                    entities["slot"] = slot
            if "follow-up" in low or "followup" in low:
                entities["appointment_type"] = "follow-up"
            elif "telehealth" in low or "video" in low or "online" in low:
                entities["appointment_type"] = "telehealth"
            elif "in-person" in low or "clinic" in low:
                entities["appointment_type"] = "in-person"
            if contact_val:
                entities["contact"] = contact_val
            if "patient_name" in pending_missing_fields and "patient_name" not in entities and len(message.split()) <= 3 and not contact_val and not resolved_date:
                if not any(k in low for k in ("morning", "afternoon", "evening", "dermatolog", "cardiolog")):
                    entities["patient_name"] = message.strip().title()

        # Florist entities
        elif intent.startswith("florist"):
            for alias, flower in FLOWER_ALIASES.items():
                if alias in low:
                    entities["flower_type"] = flower
                    break
            for style in BOUQUET_STYLES:
                if style in low:
                    entities["bouquet_preference"] = style
                    break
            for qty_m in re.finditer(r"\b(?:quantity|qty|order|send|buy)?\s*(\d{1,3})\s*(?:bouquets?|stems?|roses?|lilies|tulips?|orchids?|items?)?\b", low):
                s_idx, e_idx = qty_m.start(1), qty_m.end(1)
                overlaps_phone = phone_m and not (e_idx <= phone_m.start() or s_idx >= phone_m.end())
                if not overlaps_phone and not re.match(r"^20\d{2}$", qty_m.group(1)):
                    entities["quantity"] = int(qty_m.group(1))
                    break
            if resolved_date:
                entities["delivery_date"] = resolved_date
            for loc in LOCATIONS:
                if loc in low:
                    entities["delivery_location"] = loc.title()
                    break
            loc_m = re.search(
                r"\b(?:deliver(?:\s+to)?|location|address(?:\s+is)?|in|to)\s+([A-Za-z][A-Za-z\s]{2,30}?)(?=\s+(?:on|for)\b|[.,]|$)",
                message,
                re.I,
            )
            if "delivery_location" not in entities and loc_m:
                cand = loc_m.group(1).strip()
                if cand.lower() not in {"today", "tomorrow", "red roses", "white lilies"}:
                    entities["delivery_location"] = cand
            if contact_val:
                entities["customer_contact"] = contact_val
            rec_m = re.search(r"\brecipient(?:\s+is|\s*:)?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)", message, re.I)
            if rec_m:
                entities["recipient_name"] = rec_m.group(1).strip().title()
            if "customer_name" in pending_missing_fields and "customer_name" not in entities and len(message.split()) <= 3 and not contact_val and not resolved_date:
                if not any(alias in low for alias in FLOWER_ALIASES) and not any(s in low for s in BOUQUET_STYLES):
                    entities["customer_name"] = message.strip().title()

        return {"intent": intent, "entities": entities}

    @staticmethod
    def _classify_intent(low: str, current_intent: str | None, pending_fields: list[str]) -> str:
        if any(k in low for k in ("cancel", "abort")) and ("appointment" in low or "apt-" in low):
            return "clinic_cancel"
        if "reschedule" in low and ("appointment" in low or "apt-" in low or current_intent == "clinic_appointment_booking"):
            return "clinic_reschedule"
        if any(k in low for k in ("cancel", "abort")) and ("order" in low or "ord-" in low):
            return "florist_cancel"
        if any(k in low for k in ("doctor", "appointment", "dermatolog", "cardiolog", "clinic", "physician", "skin", "heart")):
            return "clinic_appointment_booking"
        if any(k in low for k in ("flower", "bouquet", "rose", "roses", "lily", "lilies", "tulip", "orchid", "florist", "deliver")):
            return "florist_ordering"
        if current_intent and (pending_fields or any(k in low for k in ("change", "update", "instead", "make it", "switch", "quantity"))):
            return current_intent
        return "unsupported"
