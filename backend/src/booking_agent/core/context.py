"""Generic task/context state — the Context Manager layer.

Every domain (clinic, hotel, florist, food, ...) declares which slot
names are required; this object itself does not know anything about a
specific domain's vocabulary. This is the single source of truth the
agent consults for missing information and execution readiness —
never the LLM's free-text conversation history, which can drift,
hallucinate, or be manipulated via prompt injection.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class TaskState:
    required_fields: tuple[str, ...] = ()
    intent: str | None = None
    slots: dict[str, str] = field(default_factory=dict)
    availability_status: str | None = None  # "available" | "unavailable" | None
    execution_status: str | None = None  # "confirmed" | "failed" | None
    execution_reference: str | None = None
    approval_status: str | None = None  # "awaiting" | "approved" | "rejected" | None

    def missing_fields(self) -> list[str]:
        return [name for name in self.required_fields if not self.slots.get(name)]

    def is_ready_for_check(self) -> bool:
        return not self.missing_fields()

    def is_ready_to_execute(self) -> bool:
        return self.is_ready_for_check() and self.availability_status == "available"

    def set_slots(self, **values: str | None) -> bool:
        """Set slot values, skipping None. Returns True if any value changed."""
        changed = False
        for key, value in values.items():
            if value is None:
                continue
            if self.slots.get(key) != value:
                changed = True
            self.slots[key] = value
        return changed

    def reset_execution_outcome(self) -> None:
        """Clear a stale execution outcome when the user changes a relevant slot."""
        self.availability_status = None
        self.execution_status = None
        self.execution_reference = None
        self.approval_status = None

    def __str__(self) -> str:  # concise, embedded directly into the LLM system prompt
        return (
            f"slots={self.slots}, missing={self.missing_fields()}, "
            f"availability_status={self.availability_status}, "
            f"execution_status={self.execution_status}, "
            f"execution_reference={self.execution_reference}, "
            f"approval_status={self.approval_status}"
        )
