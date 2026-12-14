"""Intent detection: one LLM call with structured output that says what the user wants, which
details they gave, and whether they picked an option."""
from __future__ import annotations

import json
from typing import Literal

from pydantic import BaseModel, Field

from app.llm.base_provider import LLMProvider
from app.memory.context_manager import ContextManager
from app.memory.task_state import TaskState

from .planner import TaskCatalog


class ExtractedEntity(BaseModel):
    name: str = Field(description="Field name from the catalog, e.g. 'city', 'date', 'party_size'.")
    value: str = Field(description="Normalised value. Dates as YYYY-MM-DD, times as HH:MM (24h).")


class IntentResult(BaseModel):
    intent: str = Field(description="One intent name from the catalog.")
    confidence: float = Field(description="0.0 to 1.0")
    continues_active_task: bool = Field(description="True if the message answers or refines the active task.")
    entities: list[ExtractedEntity]
    selected_option_id: str | None = Field(description="option_id the user picked from presented options, else null.")
    user_decision: Literal["confirm", "cancel", "none"] = Field(
        description="'cancel' to abandon the active task, 'confirm' to approve it, else 'none'.")


SYSTEM_PROMPT = """You are the intent-understanding part of an assistant that answers questions, looks up live data and makes bookings.
Classify the user's latest message into exactly one intent from the catalog and extract field values.

Rules:
- Use only intent and field names from the catalog. If nothing fits, use "general_question".
- If the user wants to book/reserve/schedule something but doesn't say what, use "booking_unspecified".
- Extract only values the user stated or clearly implied. Never invent values.
- Resolve relative dates ("tomorrow", "next Friday") to YYYY-MM-DD using the current date in the context.
- Times become 24h HH:MM ("7pm" -> "19:00"). "Evening" with no time -> don't extract a time.
- Currency names become ISO codes ("rupees" -> INR, "dollars" -> USD unless another dollar is clear).
- If there is an active task and the message answers its questions, picks an option, or changes a detail,
  set continues_active_task=true and use the active task's intent.
- Exception: if the active task is "booking_unspecified" and the user now says what to book, return that
  booking intent (e.g. "restaurant_booking") with continues_active_task=true, and extract every field they gave.
- If options were presented and the user picks one (by number, name or description), set selected_option_id.
- user_decision: "cancel" only if the user clearly wants to stop the active task; "confirm" only if they
  clearly approve the pending action; otherwise "none".

Intent catalog:
{catalog}"""


class IntentDetector:
    def __init__(self, catalog: TaskCatalog, context: ContextManager):
        self.catalog = catalog
        self.context = context
        self.system = SYSTEM_PROMPT.format(catalog=json.dumps(catalog.for_prompt(), indent=1))

    def detect(self, llm: LLMProvider, message: str, history: list[dict], task: TaskState | None) -> IntentResult:
        ctx = {
            "current_datetime": self.context.now().strftime("%Y-%m-%d %H:%M (%A)"),
            "timezone": self.context.tz,
            "recent_conversation": history[-8:],
            "active_task": self.context.task_summary(task, self.catalog.get(task.intent) if task else None),
        }
        prompt = f"Context:\n{json.dumps(ctx, default=str, indent=1)}\n\nLatest user message:\n{message}"
        result = llm.generate_structured(self.system, [{"role": "user", "content": prompt}], IntentResult)
        if self.catalog.get(result.intent) is None:
            result.intent = "general_question"
        return result
