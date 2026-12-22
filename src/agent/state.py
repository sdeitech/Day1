"""Conversation state that persists between user turns.

``messages`` is the exact Claude Messages-API history (including thinking and
tool_use / tool_result blocks). It is append-only: earlier entries are never
edited, which keeps prompt caching effective and keeps replayed thinking
blocks valid.
"""
from __future__ import annotations

import secrets
from dataclasses import asdict, dataclass, field
from typing import Any

BOOKING_KINDS = ("clinic_appointment", "florist_order", "class_booking")


@dataclass
class PendingBooking:
    token: str
    kind: str
    provider_reference: str
    summary: dict
    created_turn: int
    expires_at: str | None


@dataclass
class ConversationState:
    session_id: str
    messages: list[dict] = field(default_factory=list)
    turn: int = 0
    task: dict = field(default_factory=lambda: {
        "intent": "unknown", "collected_fields": [], "missing_fields": [], "next_step": ""})
    pending: dict[str, dict] = field(default_factory=dict)       # token -> PendingBooking
    completed: list[dict] = field(default_factory=list)          # verified confirmed bookings
    resolved_tokens: dict[str, str] = field(default_factory=dict)  # token -> final reference

    # ---- pending booking management --------------------------------------------------
    def add_pending(self, *, kind: str, provider_reference: str, summary: dict,
                    expires_at: str | None) -> PendingBooking:
        token = "cfm_" + secrets.token_urlsafe(9)
        pending = PendingBooking(token=token, kind=kind, provider_reference=provider_reference,
                                 summary=summary, created_turn=self.turn, expires_at=expires_at)
        self.pending[token] = asdict(pending)
        return pending

    def get_pending(self, token: str) -> PendingBooking | None:
        raw = self.pending.get(token)
        return PendingBooking(**raw) if raw else None

    def drop_pending(self, token: str) -> None:
        self.pending.pop(token, None)

    def mark_completed(self, token: str, booking: dict, *, verified: bool) -> None:
        self.drop_pending(token)
        self.resolved_tokens[token] = booking["reference"]
        self.completed.append({"reference": booking["reference"], "kind": booking["type"],
                               "verified": verified, "booking": booking})

    def known_references(self) -> set[str]:
        refs = {b["reference"] for b in self.completed}
        refs.update(p["provider_reference"] for p in self.pending.values())
        return refs

    # ---- (de)serialization ----------------------------------------------------------------
    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, session_id: str, data: dict | None) -> "ConversationState":
        data = dict(data or {})
        data.pop("session_id", None)
        known = {f for f in cls.__dataclass_fields__}  # tolerate older/extra keys
        return cls(session_id=session_id, **{k: v for k, v in data.items() if k in known})
