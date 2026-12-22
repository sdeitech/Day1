"""Glue between HTTP and the agent: session loading, locking and persistence."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import timedelta

from django.db.models import Q
from django.utils import timezone

from agent.state import ConversationState

from .models import ChatSession

LEASE_SECONDS = 180


class SessionBusy(Exception):
    pass


@contextmanager
def session_lease(session: ChatSession):
    """Atomically acquire a per-session lease so two turns never run concurrently."""
    now = timezone.now()
    acquired = ChatSession.objects.filter(pk=session.pk).filter(
        Q(busy_until__isnull=True) | Q(busy_until__lt=now)
    ).update(busy_until=now + timedelta(seconds=LEASE_SECONDS))
    if not acquired:
        raise SessionBusy()
    try:
        yield
    finally:
        ChatSession.objects.filter(pk=session.pk).update(busy_until=None)


def public_state(state: ConversationState) -> dict:
    """What the UI may see (no confirmation tokens, no raw model history)."""
    return {
        "task_state": state.task,
        "pending_confirmations": [
            {"id": p["provider_reference"], "kind": p["kind"], "summary": p["summary"],
             "expires_at": p["expires_at"]} for p in state.pending.values()],
        "bookings": [{"reference": b["reference"], "kind": b["kind"], "verified": b["verified"],
                      "booking": b["booking"]} for b in state.completed],
        "turn": state.turn,
    }
