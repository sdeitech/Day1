"""Common LLM interface. The agent only talks to this, so providers are interchangeable."""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    """Any provider failure: network, rate limit, missing credentials, unusable output."""


class LLMRefusalError(LLMError):
    """The model declined the request."""


class LLMProvider(ABC):
    name = "base"

    @abstractmethod
    def generate_text(self, system: str, messages: list[dict], max_tokens: int = 4096) -> str:
        """messages: [{"role": "user" | "assistant", "content": str}, ...]"""

    @abstractmethod
    def generate_structured(self, system: str, messages: list[dict], schema: type[T]) -> T:
        """Return a validated instance of `schema`."""

