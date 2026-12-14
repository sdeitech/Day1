"""Tool registry. Every external capability is a Tool with a name, description, typed input schema,
auth requirement and permissions. The agent can only use tools registered here."""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from typing import Any, ClassVar

from pydantic import BaseModel, Field

from app.memory.task_state import utcnow


class ToolContext(BaseModel):
    user_id: str
    conversation_id: str
    task_id: str
    confirmed: bool = False               # the user explicitly approved this action
    idempotency_key: str | None = None    # makes a repeated booking request return the same booking


class ToolResult(BaseModel):
    success: bool
    tool: str
    data: dict[str, Any] = Field(default_factory=dict)
    error: str | None = None
    retrieved_at: datetime = Field(default_factory=utcnow)


class Tool(ABC):
    name: ClassVar[str]
    description: ClassVar[str]
    input_model: ClassVar[type[BaseModel]]
    category: ClassVar[str] = "general"
    side_effect: ClassVar[bool] = False             # True = changes something in the real world
    requires_confirmation: ClassVar[bool] = False
    auth: ClassVar[str] = "none"                    # credentials the tool needs
    output_description: ClassVar[str] = ""          # what a successful run returns

    @property
    def permissions(self) -> str:
        return "requires explicit user confirmation" if self.requires_confirmation else "read-only, runs automatically"

    @property
    def error_strategy(self) -> str:
        if self.side_effect:
            return ("never retried automatically; the task ID is the idempotency key, so a repeat returns the "
                    "original result; success is reported only after the provider confirms it")
        return "timeouts and 429/5xx responses are retried with backoff; other errors return a failed result"

    @abstractmethod
    def run(self, params: BaseModel, ctx: ToolContext) -> dict[str, Any]:
        """Do the work. Raise IntegrationError if the provider fails."""

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "category": self.category,
            "input_schema": self.input_model.model_json_schema(),
            "output": self.output_description,
            "execution": "via ToolExecutor only (validated input, audit logged)",
            "error_handling": self.error_strategy,
            "permissions": self.permissions,
            "side_effect": self.side_effect,
            "requires_confirmation": self.requires_confirmation,
            "auth": self.auth,
        }


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        if tool.name in self._tools:
            raise ValueError(f"Tool '{tool.name}' already registered")
        if tool.side_effect and not tool.requires_confirmation:
            raise ValueError(f"Tool '{tool.name}' changes the real world, so it must require confirmation")
        self._tools[tool.name] = tool

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name)

    def names(self) -> list[str]:
        return sorted(self._tools)

    def describe_all(self) -> list[dict]:
        return [self._tools[n].describe() for n in self.names()]
