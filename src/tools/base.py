"""Core tool abstractions."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

from pydantic import BaseModel

from agent.state import ConversationState


@dataclass
class ToolContext:
    """Everything a tool handler may touch during one user turn."""

    state: ConversationState
    max_pending_bookings: int = 3
    events: list[dict] = field(default_factory=list)  # guardrail / verification events

    def record(self, kind: str, **detail: Any) -> None:
        self.events.append({"type": kind, **detail})


@dataclass
class ToolOutcome:
    content: dict
    is_error: bool = False


Handler = Callable[[ToolContext, BaseModel], dict]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict
    input_model: type[BaseModel]
    handler: Handler
    # Safe to retry automatically on transient provider errors (reads and idempotent writes).
    idempotent: bool = True

    def to_api(self, *, strict: bool) -> dict:
        tool = {"name": self.name, "description": self.description,
                "input_schema": self.input_schema}
        if strict:
            tool["strict"] = True
        return tool


def obj(properties: dict, required: list[str]) -> dict:
    """JSON schema object helper (additionalProperties false, as strict mode needs)."""
    return {"type": "object", "properties": properties, "required": required,
            "additionalProperties": False}
