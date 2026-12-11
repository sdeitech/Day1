"""Typed state and intent models.

Graph state is kept as plain JSON-compatible data (TypedDict) so checkpoints are portable.
It stores references (booking ids); booking status is always re-read from PostgreSQL.
"""
from __future__ import annotations

from typing import Any, Literal, TypedDict

from pydantic import BaseModel, Field

from app.domains.common.contracts import Action


class ParsedIntent(BaseModel):
    domain: str | None = None                 # registry id, or None if not clear
    unsupported_domain: str | None = None     # e.g. "restaurant"
    action: Action | None = None
    fields: dict[str, str] = Field(default_factory=dict)
    booking_reference: str | None = None
    confidence: float = 1.0


class IntentParseResult(BaseModel):
    intents: list[ParsedIntent] = Field(default_factory=list)
    is_booking_related: bool = True
    out_of_scope: Literal["none", "medical_advice", "other"] = "none"
    parser: Literal["claude", "offline"] = "offline"


TaskStage = Literal["COLLECTING", "DISCOVER", "MANAGE", "OPTIONS", "CONFIRMING", "DONE", "UNSUPPORTED"]


class Task(TypedDict, total=False):
    task_id: str
    domain: str | None
    action: str
    stage: TaskStage
    raw_fields: dict[str, str]
    inputs: dict[str, Any]
    missing: list[str]
    errors: dict[str, str]
    pending_field: str | None
    booking_id: str | None
    target_booking_id: str | None
    booking_reference: str | None
    group_id: str | None


class GraphState(TypedDict, total=False):
    tenant_id: str
    user_id: str
    conversation_id: str
    timezone: str
    event: dict[str, Any]          # input of the current turn
    tasks: list[Task]
    outbound: list[dict[str, Any]]  # messages produced in this turn
    llm_calls: int
    parser_used: str
