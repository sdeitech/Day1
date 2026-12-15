"""In-memory execution and conversation repository."""

from __future__ import annotations

from app.models.conversation import ConversationState
from app.models.execution import ExecutionRecord


class InMemoryExecutionStore:
    """Stores active and historical executions and short-term conversations."""

    def __init__(self) -> None:
        self.executions: dict[str, ExecutionRecord] = {}
        self.conversations: dict[str, ConversationState] = {}

    def save_execution(self, record: ExecutionRecord) -> None:
        self.executions[record.execution_id] = record

    def get_execution(self, execution_id: str) -> ExecutionRecord | None:
        return self.executions.get(execution_id)

    def get_or_create_conversation(self, session_id: str, user_id: str) -> ConversationState:
        if session_id not in self.conversations:
            self.conversations[session_id] = ConversationState(session_id=session_id, user_id=user_id)
        return self.conversations[session_id]
