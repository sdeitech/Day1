"""Shared building blocks for a booking context (clinic, flower shop, ...)."""

from dataclasses import dataclass, field
from typing import Any, Callable


class ToolError(Exception):
    """Raised by a tool handler when the input is invalid; sent back to Claude as an error."""


@dataclass
class Tool:
    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Callable[..., Any]
    # Tools that change data (book, cancel) ask the user to confirm first.
    needs_confirmation: bool = False

    def to_api(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "input_schema": self.input_schema,
        }


@dataclass
class BookingContext:
    key: str
    title: str
    greeting: str
    system_prompt: str
    tools: list[Tool] = field(default_factory=list)

    def tool(self, name: str) -> Tool | None:
        return next((t for t in self.tools if t.name == name), None)


def require(value: Any, label: str) -> Any:
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ToolError(f"'{label}' is required.")
    return value.strip() if isinstance(value, str) else value
