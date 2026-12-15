"""Optional Gemini LLM provider using stdlib urllib (zero external SDK dependency)."""

from __future__ import annotations

import asyncio
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from app.core.exceptions import PlanningError
from app.integrations.llm.base import LLMProvider


class GeminiLLMProvider(LLMProvider):
    """Calls Gemini generateContent for structured JSON intent & entity extraction."""

    def __init__(self, api_key: str, model: str = "gemini-2.5-flash") -> None:
        self.api_key = api_key
        self.model = model

    def _call_sync(self, prompt: str) -> dict[str, Any]:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(self.model, safe='')}:generateContent?key={urllib.parse.quote(self.api_key, safe='')}"
        )
        body = json.dumps({
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.0, "responseMimeType": "application/json"},
        }).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        raw = "".join(p.get("text", "") for p in parts).strip()
        raw = raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise PlanningError(f"Malformed LLM JSON output: {exc}") from exc
        if not isinstance(parsed, dict) or "intent" not in parsed or "entities" not in parsed:
            raise PlanningError("LLM JSON missing required 'intent' or 'entities' keys.")
        return parsed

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
        prompt = (
            "You are the Intelligence Layer of an AI Agent. Return ONLY JSON with keys 'intent' and 'entities'.\n"
            "Allowed intents: clinic_appointment_booking, clinic_cancel, clinic_reschedule, "
            "florist_ordering, florist_cancel, unsupported.\n"
            f"Today's date ({timezone_name}): {reference_date_iso}.\n"
            f"Current active intent: {current_intent}\n"
            f"Existing entities: {json.dumps(current_entities)}\n"
            f"Pending missing fields: {json.dumps(pending_missing_fields)}\n"
            f"User message: {json.dumps(message)}\n"
            "Resolve relative dates (today, tomorrow) to YYYY-MM-DD."
        )
        return await asyncio.to_thread(self._call_sync, prompt)
