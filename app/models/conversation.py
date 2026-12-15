"""Short-term conversation memory models."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any


@dataclass
class TurnMessage:
    """Single conversation turn."""

    role: str  # "user" | "assistant"
    content: str
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict[str, str]:
        return {"role": self.role, "content": self.content, "timestamp": self.timestamp}


@dataclass
class ConversationState:
    """Short-term memory for a single session."""

    session_id: str
    user_id: str
    active_intent: str | None = None
    entities: dict[str, Any] = field(default_factory=dict)
    pending_missing_fields: list[str] = field(default_factory=list)
    active_execution_id: str | None = None
    turns: list[TurnMessage] = field(default_factory=list)

    def add_turn(self, role: str, content: str) -> None:
        self.turns.append(TurnMessage(role=role, content=content))

    def to_dict(self) -> dict[str, Any]:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "active_intent": self.active_intent,
            "entities": dict(self.entities),
            "pending_missing_fields": list(self.pending_missing_fields),
            "active_execution_id": self.active_execution_id,
            "turns": [t.to_dict() for t in self.turns],
        }
