"""Conversation state and its LangGraph checkpoint persistence."""
from __future__ import annotations

import uuid
from typing import Any, Optional, TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import LangGraphCheckpoint


class AgentState(TypedDict, total=False):
    """State passed between LangGraph nodes for one turn."""

    # inputs
    message: str
    today: str
    user_display_name: str
    history: list[dict[str, str]]

    # persisted across turns
    domain: Optional[str]
    slots: dict[str, Any]
    pending_slot: Optional[str]
    stage: str
    draft_booking_id: Optional[int]
    target_reference: Optional[str]

    # per-turn results
    intent: Optional[str]
    mode: str
    fallback_notice: Optional[str]
    reply: str
    options: list[dict[str, str]]
    card_booking_id: Optional[int]
    booking_ids: list[int]


PERSISTED_KEYS = ("domain", "slots", "pending_slot", "stage", "draft_booking_id", "target_reference")


def empty_state() -> dict[str, Any]:
    return {
        "domain": None,
        "slots": {},
        "pending_slot": None,
        "stage": "idle",
        "draft_booking_id": None,
        "target_reference": None,
    }


def load_checkpoint(db: Session, thread_id: str) -> dict[str, Any]:
    """Return the most recent persisted state for a conversation thread."""
    row = db.execute(
        select(LangGraphCheckpoint)
        .where(LangGraphCheckpoint.thread_id == thread_id)
        .order_by(LangGraphCheckpoint.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    if row is None:
        return empty_state()
    state = empty_state()
    state.update(row.state or {})
    return state


def save_checkpoint(db: Session, thread_id: str, state: dict[str, Any], meta: dict[str, Any] | None = None) -> str:
    """Append a checkpoint row and return its id."""
    parent = db.execute(
        select(LangGraphCheckpoint.checkpoint_id)
        .where(LangGraphCheckpoint.thread_id == thread_id)
        .order_by(LangGraphCheckpoint.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    checkpoint_id = uuid.uuid4().hex
    db.add(
        LangGraphCheckpoint(
            thread_id=thread_id,
            checkpoint_id=checkpoint_id,
            parent_checkpoint_id=parent,
            state={k: state.get(k) for k in PERSISTED_KEYS},
            meta=meta or {},
        )
    )
    db.flush()
    return checkpoint_id
