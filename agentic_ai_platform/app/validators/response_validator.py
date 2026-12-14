"""Validates everything that goes out: the API response format, and booking results from
providers before the agent reports them as facts."""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from app.memory.task_state import ExecutionStatus


class AgentResponse(BaseModel):
    success: bool
    conversation_id: str
    task_id: str | None = None
    intent: str | None = None
    requires_clarification: bool = False
    requires_confirmation: bool = False
    tool_used: str | None = None
    execution_status: ExecutionStatus
    response: str
    missing_fields: list[str] = Field(default_factory=list)
    options: list[dict[str, Any]] = Field(default_factory=list)
    data: dict[str, Any] = Field(default_factory=dict)
    sources: list[dict[str, Any]] = Field(default_factory=list)


def is_verified_booking(data: dict) -> bool:
    """Never claim a booking succeeded unless the provider confirmed and we read it back."""
    return bool(data.get("verified") and data.get("confirmation_id") and data.get("status") == "confirmed")

