"""Short-term conversation memory and optional disabled-by-default long-term memory."""

from __future__ import annotations

from typing import Any

from app.models.conversation import ConversationState
from app.repositories.mock.execution_repo import InMemoryExecutionStore


class ConversationMemory:
    """Manages per-session short-term conversation context."""

    def __init__(self, store: InMemoryExecutionStore, *, long_term_enabled: bool = False) -> None:
        self.store = store
        self.long_term_enabled = long_term_enabled
        self._long_term: dict[str, dict[str, Any]] = {}

    def get_state(self, session_id: str, user_id: str) -> ConversationState:
        return self.store.get_or_create_conversation(session_id, user_id)

    def reset_intent(self, session_id: str, user_id: str) -> None:
        state = self.get_state(session_id, user_id)
        state.active_intent = None
        state.entities = {}
        state.pending_missing_fields = []
        state.active_execution_id = None

    def save_long_term_preference(self, user_id: str, key: str, value: Any) -> bool:
        """Only stores non-medical preferences when explicitly enabled."""
        if not self.long_term_enabled:
            return False
        if key.lower() in {"diagnosis", "medical_history", "specialization", "symptoms"}:
            return False
        self._long_term.setdefault(user_id, {})[key] = value
        return True

    def delete_user_memory(self, user_id: str) -> None:
        self._long_term.pop(user_id, None)
