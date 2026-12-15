"""Centralized Tool Registry ensuring only registered tools can be invoked."""

from __future__ import annotations

from typing import Any

from app.core.exceptions import ToolNotFoundError
from app.tools.base import BaseTool


class ToolRegistry:
    """Holds all approved, schema-typed tools."""

    def __init__(self) -> None:
        self._tools: dict[str, BaseTool] = {}

    def register(self, tool: BaseTool) -> None:
        self._tools[tool.metadata.name] = tool

    def get(self, name: str) -> BaseTool:
        if name not in self._tools:
            raise ToolNotFoundError(f"Unregistered tool '{name}' is blocked.")
        return self._tools[name]

    def has(self, name: str) -> bool:
        return name in self._tools

    def list_tools(self) -> list[dict[str, Any]]:
        return [t.metadata.to_dict() for t in self._tools.values()]
