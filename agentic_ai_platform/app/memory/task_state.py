"""Task state: what the agent is doing for the user right now, kept separate from chat history."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field, computed_field


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


class ExecutionStatus(str, Enum):
    CLARIFICATION_REQUIRED = "clarification_required"
    CONFIRMATION_REQUIRED = "confirmation_required"
    EXECUTING = "executing"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class TaskState(BaseModel):
    task_id: str = Field(default_factory=lambda: new_id("task"))
    conversation_id: str
    user_id: str
    intent: str
    category: str = ""   # info, booking, clarify
    status: ExecutionStatus = ExecutionStatus.CLARIFICATION_REQUIRED
    collected: dict[str, Any] = Field(default_factory=dict)      # field values gathered so far
    field_errors: dict[str, str] = Field(default_factory=dict)   # why a given value was rejected
    options: list[dict[str, Any]] = Field(default_factory=list)  # search results shown to the user
    selected_option: dict[str, Any] | None = None
    pending_question: str | None = None
    tool_results: list[dict[str, Any]] = Field(default_factory=list)
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)

    @computed_field
    @property
    def stage(self) -> str:
        if self.status == ExecutionStatus.CONFIRMATION_REQUIRED:
            return "awaiting_confirmation"
        if self.options and not self.selected_option:
            return "awaiting_selection"
        return "collecting"

    @computed_field
    @property
    def next_action(self) -> str:
        """What has to happen next for this task to move forward."""
        S = ExecutionStatus
        if self.status == S.CONFIRMATION_REQUIRED:
            return "user_confirmation"
        if self.status == S.EXECUTING:
            return "wait_for_provider"
        if self.status in (S.COMPLETED, S.CANCELLED):
            return "none"
        if self.status == S.FAILED:
            return "retry_or_new_request"
        if self.options and not self.selected_option:
            return "user_selects_option"
        return "user_provides_details"
