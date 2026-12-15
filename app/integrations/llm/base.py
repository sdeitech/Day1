"""Provider-independent LLM interface."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class LLMProvider(ABC):
    """Abstract contract for pluggable LLM reasoning providers."""

    @abstractmethod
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
        """Return structured JSON: {'intent': str, 'entities': dict}."""
