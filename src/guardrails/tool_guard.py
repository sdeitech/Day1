"""Policy checks that run before side-effecting tools execute."""
from __future__ import annotations

from datetime import datetime

from django.utils import timezone

from agent.state import ConversationState, PendingBooking
from utils.errors import GuardrailViolation


def check_can_prepare(state: ConversationState, *, max_pending: int) -> None:
    if len(state.pending) >= max_pending:
        raise GuardrailViolation(
            f"There are already {len(state.pending)} bookings awaiting confirmation. Ask the "
            "user to confirm or cancel those (cancel_pending_booking) before preparing more.")


def check_confirmation_allowed(state: ConversationState, token: str) -> PendingBooking:
    """Human-in-the-loop gate for confirm_booking.

    * The token must belong to *this* conversation (no invented/foreign tokens).
    * The hold must have been presented in an earlier turn: the user has to have
      replied after seeing the summary, so the model can never prepare and
      confirm in the same turn without the user's explicit go-ahead.
    """
    pending = state.get_pending(token)
    if pending is None:
        if token in state.resolved_tokens:
            raise GuardrailViolation(
                f"This booking was already confirmed with reference "
                f"{state.resolved_tokens[token]}. Do not confirm it again.")
        raise GuardrailViolation(
            "Unknown confirmation_token. Use the exact token returned by a prepare_* tool "
            "in this conversation.")
    if pending.created_turn >= state.turn:
        raise GuardrailViolation(
            "Confirmation requires the user's explicit approval. Show the booking summary "
            "to the user, ask them to confirm, and call confirm_booking only after they "
            "agree in their next message.")
    if pending.expires_at:
        try:
            expired = datetime.fromisoformat(pending.expires_at) < timezone.now()
        except ValueError:
            expired = False
        if expired:
            raise GuardrailViolation(
                "The hold for this booking has expired. Check availability again and "
                "prepare a new booking.")
    return pending
