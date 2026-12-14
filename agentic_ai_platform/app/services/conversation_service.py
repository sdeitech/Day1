"""Conversation service: create a conversation, or read its history and current task."""
from __future__ import annotations

from app.memory.conversation_memory import ConversationMemory


class ConversationService:
    def __init__(self, memory: ConversationMemory):
        self.memory = memory

    def create(self, user_id: str) -> str:
        return self.memory.create(user_id).conversation_id

    def get(self, conversation_id: str, user_id: str) -> dict:
        conv = self.memory.get(conversation_id, user_id)
        task = self.memory.active_task(conv)
        return {
            "conversation": conv.model_dump(mode="json"),
            "active_task": task.model_dump(mode="json", exclude={"tool_results"}) if task else None,
        }
