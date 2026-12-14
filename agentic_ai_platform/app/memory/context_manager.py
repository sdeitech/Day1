"""Builds the context the LLM sees: recent chat turns and a summary of the active task."""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from .conversation_memory import Conversation
from .task_state import TaskState


class ContextManager:
    def __init__(self, timezone: str, history_window: int = 12):
        self.tz = timezone
        self.history_window = history_window

    def now(self) -> datetime:
        return datetime.now(ZoneInfo(self.tz))

    def history(self, conv: Conversation) -> list[dict]:
        """Recent messages as LLM chat turns, always starting with a user turn."""
        msgs = [{"role": m.role, "content": m.content} for m in conv.messages[-self.history_window:]]
        while msgs and msgs[0]["role"] != "user":
            msgs.pop(0)
        return msgs

    def task_summary(self, task: TaskState | None, domain) -> dict | None:
        if task is None:
            return None
        return {
            "intent": task.intent,
            "stage": task.stage,
            "collected": task.collected,
            "pending_question": task.pending_question,
            "missing_fields": [f.name for f in domain.fields if f.required and f.name not in task.collected] if domain else [],
            "presented_options": [
                {"option_id": o["option_id"], "summary": domain.format_option(o) if domain and domain.format_option else str(o)}
                for o in task.options
            ],
        }
