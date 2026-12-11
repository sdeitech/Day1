"""Provider-agnostic interfaces for the speech + language pipeline.

Swap providers by implementing these protocols and registering them in `factory.py`.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str  # JSON string
    # Provider-specific data that must be echoed back in later turns (e.g. Gemini thought signatures).
    extra: dict[str, Any] | None = None


@dataclass
class LLMResponse:
    content: str | None
    tool_calls: list[ToolCall] = field(default_factory=list)


class LLMProvider(Protocol):
    async def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse: ...


class STTProvider(Protocol):
    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str: ...


class TTSProvider(Protocol):
    audio_format: str  # e.g. "mp3"

    async def synthesize(self, text: str) -> bytes: ...
