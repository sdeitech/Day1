"""Intent classification using the configured LLMProvider."""

from __future__ import annotations

from typing import Any

from app.integrations.llm.base import LLMProvider

SUPPORTED_INTENTS = {
    "clinic_appointment_booking",
    "clinic_cancel",
    "clinic_reschedule",
    "florist_ordering",
    "florist_cancel",
    "unsupported",
}


class IntentClassifier:
    """Delegates NLU classification & entity extraction to a pluggable LLMProvider."""

    def __init__(self, llm: LLMProvider) -> None:
        self.llm = llm

    async def classify(
        self,
        *,
        message: str,
        current_intent: str | None,
        current_entities: dict[str, Any],
        pending_missing_fields: list[str],
        reference_date_iso: str,
        timezone_name: str,
    ) -> dict[str, Any]:
        result = await self.llm.classify_and_extract(
            message=message,
            current_intent=current_intent,
            current_entities=current_entities,
            pending_missing_fields=pending_missing_fields,
            reference_date_iso=reference_date_iso,
            timezone_name=timezone_name,
        )
        intent = result.get("intent", "unsupported")
        if intent not in SUPPORTED_INTENTS:
            intent = "unsupported"
        entities = result.get("entities") or {}
        if not isinstance(entities, dict):
            entities = {}
        return {"intent": intent, "entities": entities}
